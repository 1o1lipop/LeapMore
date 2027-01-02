import Capacitor
import UIKit

// Single-WKWebView native transition. UIKit composites a screen snapshot and
// animates it with CoreAnimation while WebKit stays completely still during the
// slide. No second WKWebView is ever created (v63-v65 dual WebView crashes and
// opaque-origin black screens were caused by a second WebView).
//
// iOS hierarchy semantics:
//   enter: capture the NEW page and slide its bitmap in from +width to 0 while
//          the outgoing page stays still underneath.
//   back:  capture the CURRENT page and slide its bitmap out from 0 to +width
//          while the parent page stays still underneath.
// In both cases the real WKWebView never moves: only one UIKit bitmap layer is
// animated on the native main thread.
@objc(LeapTransitionPlugin)
final class LeapTransitionPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "LeapTransitionPlugin"
    let jsName = "LeapTransition"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "capture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "slide", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise)
    ]

    @objc func capture(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["ok": LeapNativeTransition.shared.capture()])
        }
    }

    // Resolves only when the UIKit animation completes, so the web route commit
    // and snapshot teardown never race ahead of the visible slide.
    @objc func slide(_ call: CAPPluginCall) {
        let direction = call.getString("direction") ?? "back"
        let duration = call.getDouble("duration") ?? 0.32
        DispatchQueue.main.async {
            LeapNativeTransition.shared.slide(direction: direction, duration: duration) { ok in
                call.resolve(["ok": ok])
            }
        }
    }

    @objc func finish(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            LeapNativeTransition.shared.finish()
            call.resolve()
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
    private var waitingForFinish = false
    private var finishTimer: Timer?
    private(set) var lastError = "none"

    private var hostView: UIView? {
        let windows = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
        if let bridge = windows.first(where: { $0.isKeyWindow })?.rootViewController as? CAPBridgeViewController {
            return bridge.view
        }
        if let cap = windows.compactMap({ $0.rootViewController as? CAPBridgeViewController }).first {
            return cap.view
        }
        return windows.first { $0.isKeyWindow }?.rootViewController?.view
    }

    func capture() -> Bool {
        guard !animating else { lastError = "busy"; return false }
        guard let host = hostView else { lastError = "no-host"; return false }
        guard host.bounds.width > 0, host.bounds.height > 0 else { lastError = "zero-bounds"; return false }
        clear()
        let shot = UIScreen.main.snapshotView(afterScreenUpdates: true)
        let bounds = host.bounds
        let barHeight = max(0, host.safeAreaInsets.bottom + 49)
        let clip = UIView(frame: CGRect(x: 0, y: 0, width: bounds.width, height: max(0, bounds.height - barHeight)))
        clip.backgroundColor = .clear
        clip.clipsToBounds = true
        clip.isUserInteractionEnabled = false
        // Hidden until slide()/moveDrag() sets the initial transform, so the
        // capture-to-slide bridge never flashes a full-screen bitmap at x=0.
        clip.isHidden = true
        shot.frame = bounds
        clip.addSubview(shot)
        host.addSubview(clip)
        container = clip
        snapshot = shot
        lastError = "none"
        return true
    }

    func slide(direction: String, duration: Double, completion: @escaping (Bool) -> Void) {
        guard let shot = snapshot, let clip = container, !animating else {
            clear()
            completion(false)
            return
        }
        let width = clip.bounds.width
        let entering = direction == "enter"
        let from: CGFloat = entering ? width : 0
        let to: CGFloat = entering ? 0 : width
        shot.transform = CGAffineTransform(translationX: from, y: 0)
        clip.isHidden = false
        animating = true
        UIView.animate(withDuration: max(0.12, min(0.5, duration)), delay: 0,
                       options: [.curveEaseInOut, .beginFromCurrentState],
                       animations: { shot.transform = CGAffineTransform(translationX: to, y: 0) },
                       completion: { [weak self] _ in
                           self?.animating = false
                           self?.clear()
                           completion(true)
                       })
    }

    func moveDrag(_ distance: CGFloat) {
        guard !animating, let shot = snapshot, let clip = container else { return }
        clip.isHidden = false
        shot.transform = CGAffineTransform(translationX: max(0, distance), y: 0)
    }

    func endDrag(commit: Bool, velocity: CGFloat, onDone: @escaping () -> Void) {
        guard let shot = snapshot, let clip = container else { onDone(); return }
        let width = clip.bounds.width
        let current = shot.transform.tx
        let target: CGFloat = commit ? width : 0
        let remaining = abs(target - current)
        let duration = commit ? max(0.16, min(0.32, remaining / max(450, abs(velocity)) + 0.09)) : 0.20
        clip.isHidden = false
        animating = true
        UIView.animate(withDuration: duration, delay: 0,
                       options: [.curveEaseOut, .beginFromCurrentState],
                       animations: { shot.transform = CGAffineTransform(translationX: target, y: 0) },
                       completion: { [weak self] _ in
                           guard let self = self else { return }
                           self.animating = false
                           onDone()
                           if commit {
                               // The bitmap has already left the screen. Hold it until the
                               // web route commits and paints the parent (or until timeout).
                               self.waitingForFinish = true
                               self.finishTimer?.invalidate()
                               self.finishTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: false) { _ in
                                   self.finish()
                               }
                           } else {
                               self.clear()
                           }
                       })
    }

    func finish() {
        guard waitingForFinish else { return }
        waitingForFinish = false
        finishTimer?.invalidate()
        finishTimer = nil
        clear()
    }

    func clear() {
        finishTimer?.invalidate()
        finishTimer = nil
        waitingForFinish = false
        container?.removeFromSuperview()
        container = nil
        snapshot = nil
    }
}
