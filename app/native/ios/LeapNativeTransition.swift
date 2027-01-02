import Capacitor
import UIKit

// Single-WKWebView native transition. UIKit composites a screen snapshot and
// animates it with CoreAnimation while WebKit stays completely still during the
// slide. No second WKWebView is ever created (v63-v65 dual WebView crashes and
// opaque-origin black screens were caused by a second WebView).
@objc(LeapTransitionPlugin)
final class LeapTransitionPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "LeapTransitionPlugin"
    let jsName = "LeapTransition"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "capture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "slide", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise)
    ]

    @objc func capture(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["ok": LeapNativeTransition.shared.capture()])
        }
    }

    @objc func slide(_ call: CAPPluginCall) {
        let direction = call.getString("direction") ?? "back"
        let duration = call.getDouble("duration") ?? 0.32
        DispatchQueue.main.async {
            call.resolve(["ok": LeapNativeTransition.shared.slide(direction: direction, duration: duration)])
        }
    }

    @objc func cancel(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            LeapNativeTransition.shared.clear()
            call.resolve()
        }
    }
}

final class LeapNativeTransition {
    static let shared = LeapNativeTransition()
    private var container: UIView?
    private var snapshot: UIView?
    private var animating = false

    private var hostView: UIView? {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first { $0.isKeyWindow }?.rootViewController?.view
    }

    // Capture the composited screen and cover only the page area. The bottom
    // native glass tab bar stays visible and stationary; its translucent layer
    // sits below the clip, so it never slides or doubles during the transition.
    func capture() -> Bool {
        guard !animating, let host = hostView, host.bounds.width > 0, host.bounds.height > 0 else { return false }
        clear()
        guard let shot = UIScreen.main.snapshotView(afterScreenUpdates: true) else { return false }
        let bounds = host.bounds
        let barHeight = max(0, host.safeAreaInsets.bottom + 49)
        let clip = UIView(frame: CGRect(x: 0, y: 0, width: bounds.width, height: max(0, bounds.height - barHeight)))
        clip.backgroundColor = .clear
        clip.clipsToBounds = true
        clip.isUserInteractionEnabled = false
        shot.frame = bounds
        clip.addSubview(shot)
        host.addSubview(clip)
        container = clip
        snapshot = shot
        return true
    }

    func slide(direction: String, duration: Double) -> Bool {
        guard let shot = snapshot, let clip = container, !animating else { return false }
        let width = clip.bounds.width
        let target: CGFloat = direction == "enter" ? -width : width
        animating = true
        UIView.animate(withDuration: max(0.12, min(0.5, duration)), delay: 0,
                       options: [.curveEaseInOut],
                       animations: { shot.transform = CGAffineTransform(translationX: target, y: 0) },
                       completion: { [weak self] _ in
                           self?.animating = false
                           self?.clear()
                       })
        return true
    }

    func moveDrag(_ distance: CGFloat) {
        guard !animating else { return }
        snapshot?.transform = CGAffineTransform(translationX: distance, y: 0)
    }

    func endDrag(commit: Bool, velocity: CGFloat, onDone: @escaping () -> Void) {
        guard let shot = snapshot, let clip = container else { onDone(); return }
        let width = clip.bounds.width
        let current = shot.transform.tx
        let target: CGFloat = commit ? width : 0
        let remaining = abs(target - current)
        let duration = commit ? max(0.14, min(0.30, remaining / max(400, abs(velocity)) + 0.08)) : 0.18
        animating = true
        UIView.animate(withDuration: duration, delay: 0, options: [.curveEaseOut],
                       animations: { shot.transform = CGAffineTransform(translationX: target, y: 0) },
                       completion: { [weak self] _ in
                           self?.animating = false
                           onDone()
                           // Hold the last frame briefly while WebKit commits the route.
                           DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
                               self?.clear()
                           }
                       })
    }

    func clear() {
        container?.removeFromSuperview()
        container = nil
        snapshot = nil
    }
}
