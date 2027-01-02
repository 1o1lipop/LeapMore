// Android / supporting browsers use the Vibration API. On iOS WKWebView we call
// the bundled native Taptic bridge (UIImpactFeedbackGenerator) via an existing
// LeapSettings plugin entry, plus a restrained visual pulse on the same moments.
import { Capacitor, registerPlugin } from '@capacitor/core';

export type HapticKind = 'press' | 'tick' | 'commit';
export type HapticStrength = 'off' | 'light' | 'medium' | 'strong';

export const hapticStrengths: readonly HapticStrength[] = ['off', 'light', 'medium', 'strong'];
export const hapticStrengthLabels: Record<HapticStrength, string> = { off: '关闭', light: '轻', medium: '中', strong: '强' };
export const defaultHapticStrength: HapticStrength = 'medium';
const strengthLevels: Record<HapticStrength, number> = { off: 0, light: 1, medium: 2, strong: 3 };
const strengthScales: Record<HapticStrength, number> = { off: 0, light: .6, medium: 1, strong: 1.5 };
const strengthKey = 'leapmore.hapticStrength';

const patterns: Record<HapticKind, number | number[]> = {
  press: 14,
  tick: 7,
  commit: [10, 24, 12],
};

function readStrength(): HapticStrength {
  try {
    const saved = JSON.parse(localStorage.getItem(strengthKey) ?? 'null');
    if (hapticStrengths.includes(saved)) return saved;
  } catch { /* storage unavailable */ }
  return defaultHapticStrength;
}

export function readHapticStrength(): HapticStrength {
  return readStrength();
}

export function setHapticStrength(value: HapticStrength) {
  try { localStorage.setItem(strengthKey, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

function scalePattern(pattern: number | number[], scale: number) {
  const scaleOne = (ms: number) => Math.max(3, Math.round(ms * scale));
  return Array.isArray(pattern) ? pattern.map(scaleOne) : scaleOne(pattern);
}

const iosBridge = registerPlugin<{ checkBluetooth(options: { __haptic: string; __hapticLevel?: number }): Promise<unknown> }>('LeapSettings');
let lastNative = 0;
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function hapticVibrate(kind: HapticKind) {
  const strength = readStrength();
  if (strength === 'off') return;
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { navigator.vibrate(scalePattern(patterns[kind], strengthScales[strength])); } catch { /* unsupported platform */ }
    return;
  }
  if (Capacitor.getPlatform() === 'ios') {
    const now = Date.now();
    if (kind === 'tick' && now - lastNative < 24) return;
    lastNative = now;
    // The patched native entry recognises __haptic + __hapticLevel, fires one
    // Taptic impact at the chosen strength and resolves immediately without
    // touching Bluetooth or permissions.
    void iosBridge.checkBluetooth({ __haptic: kind, __hapticLevel: strengthLevels[strength] }).catch(() => {});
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
