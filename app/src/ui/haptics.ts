// Android / supporting browsers use the Vibration API. On iOS WKWebView we call
// the bundled native Taptic bridge (UIImpactFeedbackGenerator) via an existing
// LeapSettings plugin entry, plus a restrained visual pulse on the same moments.
import { Capacitor, registerPlugin } from '@capacitor/core';

export type HapticKind = 'press' | 'tick' | 'commit';

const patterns: Record<HapticKind, number | number[]> = {
  press: 14,
  tick: 7,
  commit: [10, 24, 12],
};

const iosBridge = registerPlugin<{ checkBluetooth(options: { __haptic: string }): Promise<unknown> }>('LeapSettings');
let lastNative = 0;
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function hapticVibrate(kind: HapticKind) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { navigator.vibrate(patterns[kind]); } catch { /* unsupported platform */ }
    return;
  }
  if (Capacitor.getPlatform() === 'ios') {
    const now = Date.now();
    if (kind === 'tick' && now - lastNative < 24) return;
    lastNative = now;
    // The patched native entry recognises __haptic, fires one light Taptic impact
    // and resolves immediately without touching Bluetooth or permissions.
    void iosBridge.checkBluetooth({ __haptic: kind }).catch(() => {});
  }
}

export function hapticPulse(el: HTMLElement | null | undefined, kind: HapticKind = 'press') {
  hapticVibrate(kind);
  if (!el || reduced()) return;
  try {
    el.getAnimations().filter(a => a.id === 'haptic-pulse').forEach(a => a.cancel());
    // Preserve any existing transform (e.g. the steering switch's translate(-50%,-50%)).
    const base = getComputedStyle(el).transform;
    const prefix = base && base !== 'none' ? base + ' ' : '';
    const scale = kind === 'tick' ? 1.04 : kind === 'commit' ? 1.02 : .9;
    el.animate([
      { transform: prefix + 'scale(1)', offset: 0 },
      { transform: prefix + `scale(${scale})`, offset: kind === 'tick' ? .4 : .32 },
      { transform: prefix + 'scale(1)', offset: 1 },
    ], { duration: kind === 'tick' ? 120 : 200, easing: 'cubic-bezier(.22,1,.36,1)', id: 'haptic-pulse' });
    if (kind === 'press') {
      const wave = document.createElement('i');
      wave.className = 'haptic-wave';
      wave.setAttribute('aria-hidden', 'true');
      el.appendChild(wave);
      const anim = wave.animate([
        { transform: 'scale(.82)', opacity: .55 },
        { transform: 'scale(1.22)', opacity: 0 },
      ], { duration: 230, easing: 'cubic-bezier(.22,1,.36,1)' });
      anim.onfinish = () => wave.remove();
      anim.oncancel = () => wave.remove();
    }
  } catch { /* animation unavailable */ }
}
