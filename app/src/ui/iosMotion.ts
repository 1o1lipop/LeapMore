import { Capacitor } from '@capacitor/core';

/**
 * iOS-native motion helpers for Web Animations API calls.
 * Other platforms keep their existing timing, matching the iOS-only scope
 * of the rest of the swipe-back / motion changes.
 */
export const isIosMotion = () => Capacitor.getPlatform() === 'ios';

/** Decelerating curve used by iOS sheets, navigation pushes and dismissing controls. */
export const IOS_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
/** Slightly springy curve for small controls, popovers and switches. */
export const IOS_SPRING = 'cubic-bezier(0.34, 1.3, 0.64, 1)';
/** Apple's standard ease-in-out for symmetric fades and chart reveals. */
export const IOS_EASE_IN_OUT = 'cubic-bezier(0.42, 0, 0.58, 1)';

export const motionEasing = (fallback: string, ios = IOS_EASE) => isIosMotion() ? ios : fallback;
export const motionDuration = (fallback: number, ios: number) => isIosMotion() ? ios : fallback;
