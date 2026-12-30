// iOS WKWebView has no Vibration API and the bundled native binary exposes no
// haptics plugin. Where navigator.vibrate exists (Android / supporting browsers)
// long-press and gear changes emit a short pulse; on iOS the same moments play a
// restrained tactile-style visual pulse so the trigger stays unmistakable.
export type HapticKind = 'press' | 'tick' | 'commit';

const patterns: Record<HapticKind, number | number[]> = {
  press: 14,
  tick: 7,
  commit: [10, 24, 12],
};

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function hapticVibrate(kind: HapticKind) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(patterns[kind]);
    }
  } catch { /* unsupported platform */ }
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
