import Capacitor
import UIKit
import WebKit

@objc(LeapGlassNavigationPlugin)
final class LeapGlassNavigationPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "LeapGlassNavigationPlugin"
    let jsName = "LeapGlassNavigation"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "preview", returnType: CAPPluginReturnPromise)
    ]
    private var systemTabBar: SystemGlassTabBar?

    override func load() {
        super.load()
        // WebKit installs its double-tap loupe/zoom recognizers on internal
        // subviews of the WKWebView, not on the web view itself. Walk the whole
        // view tree so no empty magnifier capsule can appear on double-tap,
        // while single taps, scrolling and pinch zoom stay untouched.
        for delay in [0.1, 0.5, 1.5] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                guard let webView = self?.bridge?.webView else { return }
                webView.scrollView.minimumZoomScale = 1
                webView.scrollView.maximumZoomScale = 1
                Self.disableDoubleTapLoupe(in: webView)
            }
        }
    }

    private static func disableDoubleTapLoupe(in root: UIView) {
        for recognizer in root.gestureRecognizers ?? [] {
            let name = String(describing: type(of: recognizer)).lowercased()
            let taps = (recognizer as? UITapGestureRecognizer)?.numberOfTapsRequired ?? 0
            let doubleTap = taps >= 2
            if doubleTap || name.contains("loupe") || name.contains("magnif") {
                recognizer.isEnabled = false
            }
        }
        for subview in root.subviews {
            disableDoubleTapLoupe(in: subview)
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

    // Only the UIKit bar is missing from the DOM. Do not capture the web view.
    @objc func preview(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let overlay = self?.systemTabBar?.overlay, !overlay.isHidden,
                  let bar = overlay.tabBar, !bar.isHidden, !overlay.bounds.isEmpty else {
                call.resolve()
                return
            }
            let top = max(0, bar.convert(bar.bounds, to: overlay).minY - 12)
            let size = CGSize(width: overlay.bounds.width, height: overlay.bounds.height - top)
            guard size.height > 0, size.height < 180 else { call.resolve(); return }
            let format = UIGraphicsImageRendererFormat()
            format.scale = min(2, overlay.traitCollection.displayScale)
            var rendered = false
            let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
                context.cgContext.translateBy(x: 0, y: -top)
                bar.traitCollection.performAsCurrent {
                    rendered = overlay.drawHierarchy(in: overlay.bounds, afterScreenUpdates: true)
                }
            }
            guard rendered, let data = image.pngData() else { call.resolve(); return }
            call.resolve(["image": data.base64EncodedString(), "height": size.height])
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
        overlay.frame = webView.bounds
        overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlay.tabBar = controller.tabBar
        controller.view.backgroundColor = .clear
        controller.view.frame = overlay.bounds
        controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlay.addSubview(controller.view)
        webView.addSubview(overlay)
        controller.didMove(toParent: parent)
    }

    func update(selected: Int, dark: Bool, tint: Int?) {
        controller.tabBar.tintColor = tint.map { rgb in
            UIColor(red: CGFloat(rgb >> 16 & 255) / 255, green: CGFloat(rgb >> 8 & 255) / 255,
                    blue: CGFloat(rgb & 255) / 255, alpha: 1)
        }
        overlay.overrideUserInterfaceStyle = dark ? .dark : .light
        controller.overrideUserInterfaceStyle = overlay.overrideUserInterfaceStyle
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
