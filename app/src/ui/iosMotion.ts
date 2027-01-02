import { Capacitor } from '@capacitor/core';

// Keep the same timing for a gesture's CSS and Web Animations counterparts.
// A full page accelerates first. Smaller movements react immediately.
const pageCurve = 'cubic-bezier(.25,0,.45,1)';
const settle = 'cubic-bezier(.22,.65,.32,1)';
const spring = 'cubic-bezier(.34,1.25,.64,1)';
const timing = (duration: number, easing = settle) => ({ duration, easing });
const ios = {
  page: timing(320, pageCurve),
  tab: timing(210, pageCurve),
  sheet: timing(300, 'cubic-bezier(.28,.68,.22,1)'),
  release: timing(210),
  feedback: timing(150),
  fade: timing(220),
  popover: timing(220, spring),
  toggle: timing(280, spring),
  expand: timing(230),
  reorder: timing(320, spring),
  chart: timing(360),
  reading: timing(380, 'ease-in-out'),
};

export function installIosMotion() {
  if (Capacitor.getPlatform() !== 'ios') return;
  const style = document.documentElement.style;
  style.setProperty('--ease-out', settle);
  style.setProperty('--ease-drawer', ios.sheet.easing);
  for (const [name, { duration, easing }] of Object.entries(ios)) {
    style.setProperty('--motion-' + name, duration + 'ms ' + easing);
  }
}

export function motionTiming(kind: keyof typeof ios, duration: number, easing = 'cubic-bezier(.23,1,.32,1)') {
  return Capacitor.getPlatform() === 'ios' ? ios[kind] : timing(duration, easing);
}

// Match the velocity at lift-off without overshooting the page edge. A paused
// finger starts gently, a flick continues at speed, a reversal brakes first.
export function iosSwipeTiming(distance: number, width: number, speed: number) {
  const fraction = Math.min(1, distance / Math.max(1, width));
  const duration = Math.round(Math.max(160, 150 + 180 * fraction - Math.min(40, Math.max(0, speed) * 28)));
  const slope = Math.max(0, Math.min(3, speed * duration / Math.max(distance, 1)));
  return timing(duration, `cubic-bezier(.28,${(.28 * slope).toFixed(3)},.38,1)`);
}

// Compatibility helpers used by UI modules added after the upstream baseline.
export const isIosMotion = () => Capacitor.getPlatform() === 'ios';
export const IOS_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
export const IOS_SPRING = 'cubic-bezier(0.34, 1.3, 0.64, 1)';
export const IOS_EASE_IN_OUT = 'cubic-bezier(0.42, 0, 0.58, 1)';
export const motionEasing = (fallback: string, ios = IOS_EASE) => isIosMotion() ? ios : fallback;
export const motionDuration = (fallback: number, ios: number) => isIosMotion() ? ios : fallback;
