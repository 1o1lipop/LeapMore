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
        // Cold start: put the last persisted screen on the window before its
        // first frame. The web layer releases it once the page is stable.
        DispatchQueue.main.async {
            RestoreCover.shared.restoreLaunchCover()
        }
        for delay in [0.05, 0.15, 0.35, 0.7] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                RestoreCover.shared.restoreLaunchCover()
            }
        }
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    // Cover the window as soon as the app starts leaving the foreground, so the
    // snapshot iOS takes for the app switcher (and the return transition) is the
    // last composed screen instead of a purged, black WebView surface.
    @objc private func appWillResignActive() {
        DispatchQueue.main.async { [weak self] in
            RestoreCover.shared.willResignActive(in: self?.bridge?.viewController?.view.window)
        }
    }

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
        let dark = call.getBool("dark") ?? false
        DispatchQueue.main.async {
            RestoreCover.shared.update(image: image, dark: dark)
            call.resolve()
        }
    }

    @objc func hideRestoreCover(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            RestoreCover.shared.hide()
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
    // so iOS swipe-back previews can show real pixels instead of an empty DOM clone.
    @objc func snapshot(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let webView = self.bridge?.webView, webView.bounds.width > 0, webView.bounds.height > 0 else {
                call.reject("无法获取 WebView 快照")
                return
            }
            let config = WKSnapshotConfiguration()
            config.rect = webView.bounds
            // snapshotWidth is measured in points (default scale is the screen's),
            // so passing pixel width here would generate an oversized image.
            config.snapshotWidth = NSNumber(value: webView.bounds.width)
            webView.takeSnapshot(with: config) { image, error in
                guard let image else {
                    call.reject(error?.localizedDescription ?? "无法生成快照")
                    return
                }
                // Hop back to the main actor before touching UIKit / @MainActor state.
                DispatchQueue.main.async { [weak self] in
                    guard let self, let webView = self.bridge?.webView else {
                        call.reject("无法获取 WebView 快照")
                        return
                    }
                    let bounds = webView.bounds
                    let composed = UIGraphicsImageRenderer(size: bounds.size).image { _ in
                        image.draw(in: bounds)
                        if let overlay = self.systemTabBar?.overlay, !overlay.isHidden {
                            overlay.drawHierarchy(in: overlay.bounds, afterScreenUpdates: false)
                        }
                    }
                    guard let data = composed.jpegData(compressionQuality: 0.8) else {
                        call.reject("无法编码快照")
                        return
                    }
                    call.resolve(["image": "data:image/jpeg;base64," + data.base64EncodedString()])
                }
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
/// and foreground, and while a cold start rebuilds its web content. iOS may
/// purge a suspended WKWebView's composited layers, so the window would
/// otherwise reveal the bare theme background until the page repaints. The
/// latest image is also persisted so a freshly launched process can cover its
/// first frame; the web layer calls `hideRestoreCover` once the page is
/// settled and a short timeout is the safety net.
/// All members are only touched from the main thread.
private final class RestoreCover {
    static let shared = RestoreCover()

    private var image: UIImage?
    private var cover: UIImageView?
    private var backgroundedAt: Date?
    private var launchCover = false
    private var generation = 0
    private var safetyHide: DispatchWorkItem?

    private static let folder: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let folder = base.appendingPathComponent("LeapRestore", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }()

    private static let darkKey = "leapmore.restoreCoverDark"

    private static func fileURL(dark: Bool) -> URL {
        folder.appendingPathComponent(dark ? "cover-dark.jpg" : "cover-light.jpg")
    }

    static func decode(_ dataURL: String) -> UIImage? {
        guard let comma = dataURL.firstIndex(of: ",") else { return nil }
        let encoded = String(dataURL[dataURL.index(after: comma)...])
        guard let data = Data(base64Encoded: encoded, options: .ignoreUnknownCharacters) else { return nil }
        return UIImage(data: data)
    }

    func update(image: UIImage, dark: Bool) {
        self.image = image
        // A fresher frame arrived while the cover is up (for example the
        // pagehide snapshot): refresh it in place so the pending return shows
        // the latest state.
        cover?.image = image
        persist(image, dark: dark)
    }

    private func persist(_ image: UIImage, dark: Bool) {
        guard let data = image.jpegData(compressionQuality: 0.85) else { return }
        UserDefaults.standard.set(dark, forKey: Self.darkKey)
        let url = Self.fileURL(dark: dark)
        DispatchQueue.global(qos: .utility).async {
            try? data.write(to: url, options: .atomic)
        }
    }

    private static func loadFromDisk(windowDark: Bool) -> UIImage? {
        let stored = UserDefaults.standard.object(forKey: darkKey) as? Bool
        let primary = stored ?? windowDark
        if let image = UIImage(contentsOfFile: fileURL(dark: primary).path) { return image }
        return UIImage(contentsOfFile: fileURL(dark: !primary).path)
    }

    /// Cold start: show the last composed screen as soon as the window exists,
    /// so the launch transition never exposes an empty WebView.
    func restoreLaunchCover() {
        guard cover == nil else { return }
        guard let window = Self.keyWindow() else { return }
        if image == nil {
            image = Self.loadFromDisk(windowDark: window.traitCollection.userInterfaceStyle == .dark)
        }
        guard image != nil else { return }
        launchCover = true
        show(in: window)
        scheduleSafetyHide()
    }

    // Fired right before the app leaves the foreground (Home, app switcher,
    // lock, incoming call). Covering here also protects the snapshot iOS
    // captures for the app switcher card and the open transition.
    func willResignActive(in window: UIWindow?) {
        guard let window = window ?? Self.keyWindow() else { return }
        if image == nil, let shot = Self.capture(window) {
            image = shot
            persist(shot, dark: window.traitCollection.userInterfaceStyle == .dark)
        }
        show(in: window)
    }

    func didEnterBackground(in window: UIWindow?) {
        backgroundedAt = Date()
        show(in: window)
    }

    func didBecomeActive() {
        guard cover != nil else { return }
        if backgroundedAt != nil || launchCover {
            // Really went to background (or the launch cover is still up):
            // the web layer hides the cover once the page has painted again.
            scheduleSafetyHide()
            return
        }
        // Only resigned active (Control Center, notification shade, a system
        // banner...): the page never left memory, so uncover immediately.
        hide()
    }

    private func scheduleSafetyHide() {
        let work = DispatchWorkItem { [weak self] in self?.hide() }
        safetyHide?.cancel()
        safetyHide = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 5.0, execute: work)
    }

    func hide() {
        backgroundedAt = nil
        launchCover = false
        guard let current = cover else { return }
        safetyHide?.cancel()
        generation += 1
        let token = generation
        DispatchQueue.main.async { [weak self, weak current] in
            guard let self, self.generation == token, let current else { return }
            UIView.animate(withDuration: 0.26, animations: {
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
