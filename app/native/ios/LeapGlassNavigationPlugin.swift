import Capacitor
import UIKit
import WebKit

@objc(LeapGlassNavigationPlugin)
final class LeapGlassNavigationPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "LeapGlassNavigationPlugin"
    let jsName = "LeapGlassNavigation"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "snapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setRestoreCover", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hideRestoreCover", returnType: CAPPluginReturnPromise)
    ]
    private var systemTabBar: SystemGlassTabBar?

    override func load() {
        super.load()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(appWillResignActive),
                           name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(appDidEnterBackground),
                           name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(appDidBecomeActive),
                           name: UIApplication.didBecomeActiveNotification, object: nil)
        // Cold start: cover the window with the home background (matching the
        // current theme) instead of exposing an empty black/white WebView.
        // A static background never shows a stale page and never jumps after
        // launch. Repeat briefly until the window exists.
        DispatchQueue.main.async { RestoreCover.shared.restoreLaunchCover() }
        for delay in [0.05, 0.15, 0.35, 0.7] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                RestoreCover.shared.restoreLaunchCover()
            }
        }
        // iOS may show a circular text-loupe magnifier while scrolling or
        // tapping a list on older systems. Disable those recognizers on the
        // WebView, without touching scrolling or accessibility zoom settings.
        for delay in [0.1, 0.5] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                guard let webView = self?.bridge?.webView else { return }
                for recognizer in webView.gestureRecognizers ?? [] {
                    let name = String(describing: type(of: recognizer)).lowercased()
                    if name.contains("loupe") || name.contains("magnif") {
                        recognizer.isEnabled = false
                    }
                }
            }
        }
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    // Right before the app leaves the foreground, refresh the in-memory cover
    // with the page that is actually on screen. The window is NOT covered yet:
    // iOS captures the app switcher card at this point and must see the real
    // current page, not an older snapshot.
    @objc private func appWillResignActive() {
        RestoreCover.shared.beginRefresh()
        DispatchQueue.main.async { [weak self] in
            self?.captureComposed { image in
                guard let image else { return }
                RestoreCover.shared.update(image: image)
            }
        }
    }

    // Only once the app is actually in the background does the cover go up,
    // hiding a purged WebView from the return transition.
    @objc private func appDidEnterBackground() {
        DispatchQueue.main.async { [weak self] in
            RestoreCover.shared.didEnterBackground(in: self?.bridge?.viewController?.view.window)
        }
    }

    @objc private func appDidBecomeActive() {
        DispatchQueue.main.async {
            RestoreCover.shared.didBecomeActive()
        }
    }

    // The last composed screen kept by the web layer. While the WebView is
    // suspended iOS may discard its composited layers; this native image covers
    // the transition until the page reports that the first frame is painted.
    @objc func setRestoreCover(_ call: CAPPluginCall) {
        guard let data = call.getString("image"), let image = RestoreCover.decode(data) else {
            call.resolve()
            return
        }
        DispatchQueue.main.async {
            RestoreCover.shared.update(image: image)
            call.resolve()
        }
    }

    @objc func hideRestoreCover(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if call.getBool("launchOnly", false) {
                RestoreCover.shared.dismissLaunchCover()
            } else {
                RestoreCover.shared.hide()
            }
            call.resolve()
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self else {
                call.resolve(["system": false])
                return
            }
            guard call.getBool("visible") == true else {
                self.systemTabBar?.overlay.isHidden = true
                call.resolve()
                return
            }
            guard let webView = self.bridge?.webView, let parent = self.bridge?.viewController,
                  let selected = call.getInt("selected"), (0..<4).contains(selected) else {
                self.systemTabBar?.overlay.isHidden = true
                call.reject("无法同步系统标签栏")
                return
            }
            let tabBar: SystemGlassTabBar
            if let existing = self.systemTabBar {
                tabBar = existing
            } else {
                let icons = self.decodedIcons(from: call) ?? ["car.fill", "map.fill", "chart.bar.fill", "person.fill"]
                    .map { UIImage(systemName: $0) ?? UIImage() }
                tabBar = SystemGlassTabBar(parent: parent, webView: webView, icons: icons) { [weak self] index in
                    self?.notifyListeners("systemTabSelected", data: ["index": index])
                }
                self.systemTabBar = tabBar
            }
            let blocked = call.getBool("blocked") == true
            tabBar.overlay.isUserInteractionEnabled = !blocked
            tabBar.overlay.accessibilityElementsHidden = blocked
            tabBar.update(selected: selected, dark: call.getBool("dark") == true, tint: call.getInt("tint"))
            call.resolve(["system": true])
        }
    }

    // Captures the composed screen (WebView including WebGL car model + native tab bar)
    // on the main thread. The result is nil when the WebView has no drawable size.
    private func captureComposed(completion: @escaping (UIImage?) -> Void) {
        guard let webView = self.bridge?.webView, webView.bounds.width > 0, webView.bounds.height > 0 else {
            completion(nil)
            return
        }
        let config = WKSnapshotConfiguration()
        config.rect = webView.bounds
        // snapshotWidth is measured in points (default scale is the screen's),
        // so passing pixel width here would generate an oversized image.
        config.snapshotWidth = NSNumber(value: webView.bounds.width)
        webView.takeSnapshot(with: config) { [weak self] image, _ in
            guard let image else {
                completion(nil)
                return
            }
            // Hop back to the main actor before touching UIKit / @MainActor state.
            DispatchQueue.main.async { [weak self] in
                guard let self, let webView = self.bridge?.webView else {
                    completion(nil)
                    return
                }
                let bounds = webView.bounds
                let composed = UIGraphicsImageRenderer(size: bounds.size).image { _ in
                    image.draw(in: bounds)
                    if let overlay = self.systemTabBar?.overlay, !overlay.isHidden {
                        overlay.drawHierarchy(in: overlay.bounds, afterScreenUpdates: false)
                    }
                }
                completion(composed)
            }
        }
    }

    // Captures the composed screen so iOS swipe-back previews can show real
    // pixels instead of an empty DOM clone.
    @objc func snapshot(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self else {
                call.reject("无法获取 WebView 快照")
                return
            }
            self.captureComposed { composed in
                guard let composed, let data = composed.jpegData(compressionQuality: 0.8) else {
                    call.reject("无法生成快照")
                    return
                }
                call.resolve(["image": "data:image/jpeg;base64," + data.base64EncodedString()])
            }
        }
    }

    private func decodedIcons(from call: CAPPluginCall) -> [UIImage]? {
        guard let masks = call.getArray("iconMasks", String.self), masks.count == 4 else { return nil }
        let icons = masks.compactMap { mask -> UIImage? in
            guard let data = Data(base64Encoded: mask), let image = UIImage(data: data, scale: 4) else { return nil }
            return image.withRenderingMode(.alwaysTemplate)
        }
        return icons.count == masks.count ? icons : nil
    }
}

@MainActor
private final class SystemGlassTabBar: NSObject, UITabBarControllerDelegate {
    let overlay = TabBarOverlay()
    private let controller = UITabBarController()
    private let onSelect: (Int) -> Void

    init(parent: UIViewController, webView: WKWebView, icons: [UIImage], onSelect: @escaping (Int) -> Void) {
        self.onSelect = onSelect
        super.init()
        // Keep the native tab bar at the bottom on iPadOS 18 and newer.
        if #available(iOS 18.0, *), webView.traitCollection.userInterfaceIdiom == .pad {
            controller.traitOverrides.horizontalSizeClass = .compact
        }
        controller.viewControllers = zip(["车辆", "记录", "统计", "我的"], icons).map { title, icon in
            let page = UIViewController()
            page.view.backgroundColor = .clear
            page.tabBarItem = UITabBarItem(title: title, image: icon, selectedImage: icon)
            return page
        }
        controller.delegate = self
        parent.addChild(controller)
        overlay.frame = webView.frame
        overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlay.tabBar = controller.tabBar
        controller.view.backgroundColor = .clear
        controller.view.frame = overlay.bounds
        controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlay.addSubview(controller.view)
        // Never embed a UIKit view inside WKWebView. Doing so couples WebKit's
        // tiled backing store to an overlapping UIKit layer, which shows up as
        // vertical half-screen tearing while scrolling and stale left-edge
        // tiles after push/pop transitions. Place the tab bar alongside the
        // WebView in the host view so WKWebView keeps its own compositor tree.
        parent.view.addSubview(overlay)
        parent.view.bringSubviewToFront(overlay)
        controller.didMove(toParent: parent)
    }

    func update(selected: Int, dark: Bool, tint: Int?) {
        controller.tabBar.tintColor = tint.map { rgb in
            UIColor(red: CGFloat(rgb >> 16 & 255) / 255, green: CGFloat(rgb >> 8 & 255) / 255,
                    blue: CGFloat(rgb & 255) / 255, alpha: 1)
        }
        controller.overrideUserInterfaceStyle = dark ? .dark : .light
        if controller.selectedIndex != selected {
            controller.selectedIndex = selected
        }
        overlay.isHidden = false
    }

    func tabBarController(_ tabBarController: UITabBarController, didSelect viewController: UIViewController) {
        onSelect(tabBarController.selectedIndex)
    }
}

private final class TabBarOverlay: UIView {
    weak var tabBar: UITabBar?

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let tabBar, !tabBar.isHidden, tabBar.point(inside: tabBar.convert(point, from: self), with: event) else {
            return nil
        }
        return super.hitTest(point, with: event)
    }
}

/// Full-window static image shown while the app switches between background
/// and foreground. iOS may purge a suspended WKWebView's composited layers,
/// so the window would otherwise reveal the bare theme background until the
/// page repaints. The image is kept in memory only: a cold start always opens
/// the default vehicle page, so a previous screen must never cover the launch.
/// All members are only touched from the main thread.
private final class RestoreCover {
    static let shared = RestoreCover()

    private var image: UIImage?
    private var cover: UIImageView?
    private var backgroundedAt: Date?
    private var launchCover = false
    private var generation = 0
    private var safetyHide: DispatchWorkItem?
    private var awaitingFreshFrame = false
    private var backgroundShow: DispatchWorkItem?

    static func decode(_ dataURL: String) -> UIImage? {
        guard let comma = dataURL.firstIndex(of: ",") else { return nil }
        let encoded = String(dataURL[dataURL.index(after: comma)...])
        guard let data = Data(base64Encoded: encoded, options: .ignoreUnknownCharacters) else { return nil }
        return UIImage(data: data)
    }

    /// A fresh composed capture is in flight while the window is still live.
    /// Entering the background waits briefly for it instead of covering the
    /// app switcher card with a snapshot from the last periodic refresh.
    func beginRefresh() {
        awaitingFreshFrame = true
    }

    func update(image: UIImage) {
        self.image = image
        let wasAwaiting = awaitingFreshFrame
        awaitingFreshFrame = false
        if wasAwaiting {
            backgroundShow?.cancel()
            backgroundShow = nil
            if backgroundedAt != nil {
                if !launchCover { cover?.image = image }
                show(in: nil)
                return
            }
        }
        // A cold-start static background must stay static until it is
        // dismissed; it never shows a stale page.
        if !launchCover { cover?.image = image }
    }

    /// Cold start: show a static home background matching the system theme.
    /// It only covers the gap before the first web frame; `hideRestoreCover`
    /// fades it out as soon as the page is settled (2.5s safety net).
    func restoreLaunchCover() {
        guard cover == nil, image == nil else { return }
        guard let window = Self.keyWindow() else { return }
        let name = window.traitCollection.userInterfaceStyle == .dark ? "restore-bg-dark" : "restore-bg-light"
        guard let url = Bundle.main.url(forResource: name, withExtension: "jpg"),
              let bg = UIImage(contentsOfFile: url.path) else { return }
        image = bg
        launchCover = true
        show(in: window)
        scheduleSafetyHide()
    }

    func didEnterBackground(in window: UIWindow?) {
        backgroundedAt = Date()
        if awaitingFreshFrame {
            // Give the willResignActive WebView snapshot a short window to
            // land, then take a synchronous window capture before covering.
            let work = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.awaitingFreshFrame = false
                self.backgroundShow = nil
                if let window = window ?? Self.keyWindow(), let shot = Self.capture(window) {
                    self.image = shot
                }
                self.show(in: window)
            }
            backgroundShow?.cancel()
            backgroundShow = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.18, execute: work)
            return
        }
        // Never cover the window with a periodic snapshot that may be seconds
        // old while the live window is still drawable.
        if let window = window ?? Self.keyWindow(), let shot = Self.capture(window) {
            image = shot
        }
        show(in: window)
    }

    func didBecomeActive() {
        awaitingFreshFrame = false
        backgroundShow?.cancel()
        backgroundShow = nil
        guard cover != nil else { return }
        if backgroundedAt != nil || launchCover {
            // Really went to background (or the cold-start background is still
            // up): the web layer hides the cover as soon
            // as the page is back on screen. A short timeout is the safety net.
            scheduleSafetyHide()
            return
        }
        // Only resigned active (Control Center, notification shade, a system
        // banner...): the page never left memory, so uncover immediately.
        hide()
    }

    /// Cold start only bridges the first empty WebView frame; a background
    /// restore must stay up until the reloaded page has painted real content,
    /// so give that path a longer safety net if the web signal is delayed.
    func dismissLaunchCover() {
        guard launchCover else { return }
        hide()
    }

    private func scheduleSafetyHide() {
        let work = DispatchWorkItem { [weak self] in self?.hide() }
        safetyHide?.cancel()
        safetyHide = work
        DispatchQueue.main.asyncAfter(deadline: .now() + (backgroundedAt == nil ? 2.5 : 5.0), execute: work)
    }

    func hide() {
        backgroundedAt = nil
        launchCover = false
        awaitingFreshFrame = false
        backgroundShow?.cancel()
        backgroundShow = nil
        guard let current = cover else { return }
        safetyHide?.cancel()
        generation += 1
        let token = generation
        DispatchQueue.main.async { [weak self, weak current] in
            guard let self, self.generation == token, let current else { return }
            UIView.animate(withDuration: 0.2, animations: {
                current.alpha = 0
            }, completion: { _ in
                current.removeFromSuperview()
                if self.cover === current { self.cover = nil }
            })
        }
    }

    private func show(in preferred: UIWindow?) {
        guard let image else { return }
        guard let window = preferred ?? Self.keyWindow() else { return }
        safetyHide?.cancel()
        generation += 1
        if let cover, cover.superview != nil {
            cover.frame = window.bounds
            cover.alpha = 1
            cover.isHidden = false
            return
        }
        let view = UIImageView(image: image)
        view.frame = window.bounds
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.contentMode = .scaleAspectFill
        view.clipsToBounds = true
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        window.addSubview(view)
        cover = view
    }

    /// Last-resort capture for the case where the web layer could not hand
    /// over an image yet; runs while the window is still on screen.
    private static func capture(_ window: UIWindow) -> UIImage? {
        let bounds = window.bounds
        guard bounds.width > 1, bounds.height > 1 else { return nil }
        let shot = UIGraphicsImageRenderer(bounds: bounds).image { _ in
            window.drawHierarchy(in: bounds, afterScreenUpdates: false)
        }
        guard let cg = shot.cgImage, cg.width > 4, cg.height > 4 else { return nil }
        var pixel = [UInt8](repeating: 0, count: 4)
        let hasContent = pixel.withUnsafeMutableBytes { raw -> Bool in
            guard let base = raw.baseAddress,
                  let context = CGContext(data: base, width: 1, height: 1, bitsPerComponent: 8,
                                          bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.draw(cg, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            return raw.load(fromByteOffset: 3, as: UInt8.self) > 8
        }
        return hasContent ? shot : nil
    }

    private static func keyWindow() -> UIWindow? {
        for scene in UIApplication.shared.connectedScenes {
            guard let windowScene = scene as? UIWindowScene else { continue }
            if let key = windowScene.windows.first(where: { $0.isKeyWindow }) { return key }
            if let first = windowScene.windows.first { return first }
        }
        return nil
    }
}
