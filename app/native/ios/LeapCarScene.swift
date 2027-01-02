import Capacitor
import Foundation
import UIKit
import WebKit

/// A dedicated, permanently mounted WKWebView for the 3D car viewer.
///
/// WKWebView composites an iframe with WebGL as its own native layer. Any DOM
/// transition above that iframe can make WebKit discard or rebuild the layer,
/// which showed up on device as a blank hero for ~0.3s while the drive
/// animation was rolling. Hosting the viewer in a separate native WKWebView
/// underneath the UI WebView keeps its GPU layer alive for the entire session:
/// the UI WebView is transparent over the car slot, while every routed page is
/// opaque and covers the car view during a native-style slide transition.
@objc(LeapCarScenePlugin)
final class LeapCarScenePlugin: CAPPlugin, CAPBridgedPlugin, WKScriptMessageHandler {
    let identifier = "LeapCarScenePlugin"
    let jsName = "LeapCarScene"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "attach", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setFrame", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVisible", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBackground", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "postMessage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "detach", returnType: CAPPluginReturnPromise)
    ]

    private var carView: WKWebView?
    private var lastURL: String?
    private var lastFrame: CGRect?
    private var registeredScheme: String?

    deinit {
        let view = carView
        DispatchQueue.main.async {
            view?.configuration.userContentController.removeScriptMessageHandler(forName: "leapCarNative")
        }
    }

    /// WKWebViewConfiguration / WKWebView (and UIKit view hierarchy changes)
    /// must run on the main thread. Capacitor invokes plugin methods on its
    /// "bridge" serial queue; initialising WKWebView there makes iOS 16 WebKit
    /// trap inside WKWebpagePreferences.init -> captivePortalModeObservers.
    private func ensureView() -> WKWebView? {
        if Thread.isMainThread { return ensureViewOnMain() }
        return DispatchQueue.main.sync { ensureViewOnMain() }
    }

    private func ensureViewOnMain() -> WKWebView? {
        if let existing = carView { return existing }
        guard let parent = bridge?.viewController, let uiWebView = bridge?.webView else { return nil }
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "leapCarNative")
        // The viewer loads an ES module and model assets from local files.
        // Under file:// WebKit treats the origin as opaque and blocks module
        // scripts / fetches, leaving view.html stuck on its dark pending
        // background. Reuse Capacitor's asset handler so this native WKWebView
        // serves the viewer over the same capacitor:// origin as the UI layer.
        if let capacitorBridge = bridge as? CapacitorBridge,
           let scheme = capacitorBridge.config.localURL.scheme {
            config.setURLSchemeHandler(capacitorBridge.webViewAssetHandler, forURLScheme: scheme)
            registeredScheme = scheme
        }
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.scrollView.isScrollEnabled = false
        view.isUserInteractionEnabled = false
        view.autoresizingMask = []
        view.translatesAutoresizingMaskIntoConstraints = false
        // Place the car beneath the UI WebView. Transparent regions of the UI
        // WebView (the hero car slot) expose it; opaque routed pages cover it.
        parent.view.insertSubview(view, belowSubview: uiWebView)
        carView = view
        return view
    }

    @objc func attach(_ call: CAPPluginCall) {
        guard let urlString = call.getString("url") else {
            call.resolve(["attached": false])
            return
        }
        // Capacitor.convertFileSrc turns a local file URL into
        // capacitor://localhost/_capacitor_file_<absolute path>. A separate
        // WKWebView has no Capacitor URL scheme handler, so load the real file.
        let pathOnly = String(urlString.split(separator: "?", maxSplits: 1).first ?? Substring(urlString))
        let fileURL: URL?
        if let explicit = call.getString("fileURL"), let url = URL(string: explicit), url.isFileURL {
            fileURL = url
        } else if pathOnly.hasPrefix("capacitor://"), let marker = pathOnly.range(of: "/_capacitor_file_") {
            fileURL = URL(fileURLWithPath: String(pathOnly[marker.upperBound...]))
        } else if let url = URL(string: pathOnly), url.isFileURL {
            fileURL = url
        } else {
            fileURL = nil
        }
        guard let file = fileURL else {
            call.resolve(["attached": false])
            return
        }
        let access = file.deletingLastPathComponent().deletingLastPathComponent()
        DispatchQueue.main.async {
            guard let view = self.ensureView() else {
                call.resolve(["attached": false])
                return
            }
            if self.lastURL != urlString {
                self.lastURL = urlString
                if let scheme = self.registeredScheme,
                   let url = URL(string: urlString), url.scheme == scheme {
                    view.load(URLRequest(url: url))
                } else {
                    view.loadFileURL(file, allowingReadAccessTo: access)
                }
            }
            if let frame = self.lastFrame { view.frame = frame }
            call.resolve(["attached": true])
        }
    }

    @objc func setFrame(_ call: CAPPluginCall) {
        let x = call.getDouble("x") ?? 0
        let y = call.getDouble("y") ?? 0
        let width = call.getDouble("width") ?? 0
        let height = call.getDouble("height") ?? 0
        let frame = CGRect(x: x, y: y, width: max(0, width), height: max(0, height))
        DispatchQueue.main.async {
            // Identical geometry must not trigger a WKWebView resize/re-allocation.
            if self.lastFrame == frame { call.resolve(); return }
            self.lastFrame = frame
            self.carView?.frame = frame
            call.resolve()
        }
    }

    @objc func setVisible(_ call: CAPPluginCall) {
        let visible = call.getBool("visible") ?? true
        DispatchQueue.main.async {
            self.carView?.isHidden = !visible
            call.resolve()
        }
    }

    @objc func setBackground(_ call: CAPPluginCall) {
        let color = call.getString("color") ?? ""
        DispatchQueue.main.async {
            self.carView?.backgroundColor = Self.parseColor(color) ?? .clear
            call.resolve()
        }
    }

    @objc func postMessage(_ call: CAPPluginCall) {
        guard let base64 = call.getString("data64"),
              !base64.isEmpty,
              let script = Self.dispatchScript(base64) else {
            call.resolve()
            return
        }
        DispatchQueue.main.async {
            _ = self.carView?.evaluateJavaScript(script)
            call.resolve()
        }
    }

    @objc func detach(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.carView?.isHidden = true
            call.resolve()
        }
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard message.name == "leapCarNative" else { return }
        let body = message.body
        let json: String
        if let text = body as? String {
            json = text
        } else if JSONSerialization.isValidJSONObject(body),
                  let data = try? JSONSerialization.data(withJSONObject: body, options: []),
                  let text = String(data: data, encoding: .utf8) {
            json = text
        } else {
            return
        }
        bridge?.triggerWindowJSEvent(eventName: "leapmore:car-message", data: "{\"data\":\(json)}")
    }

    /// Wrap a base64-encoded UTF-8 JSON payload in a MessageEvent so the viewer
    /// receives exactly the same object it would from window.parent.postMessage.
    private static func dispatchScript(_ base64: String) -> String? {
        guard base64.range(of: "^[A-Za-z0-9+/=]+$", options: .regularExpression) != nil else { return nil }
        return "window.dispatchEvent(new MessageEvent('message',{data:JSON.parse(new TextDecoder().decode(Uint8Array.from(atob('\(base64)'),c=>c.charCodeAt(0))))}));"
    }

    private static func parseColor(_ value: String) -> UIColor? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("#") else { return nil }
        let hex = String(trimmed.dropFirst())
        let digits: String
        switch hex.count {
        case 3: digits = hex.map { "\($0)\($0)" }.joined()
        case 6, 8: digits = hex
        default: return nil
        }
        guard let number = UInt64(digits, radix: 16) else { return nil }
        let r = CGFloat((number >> (digits.count == 8 ? 24 : 16)) & 0xff) / 255
        let g = CGFloat((number >> (digits.count == 8 ? 16 : 8)) & 0xff) / 255
        let b = CGFloat((number >> (digits.count == 8 ? 8 : 0)) & 0xff) / 255
        let a = digits.count == 8 ? CGFloat(number & 0xff) / 255 : 1
        return UIColor(red: r, green: g, blue: b, alpha: a)
    }
}
