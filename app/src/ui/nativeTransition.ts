import { Capacitor, registerPlugin } from '@capacitor/core';
import { probeEvent } from './perfProbe';

type LeapTransitionBridge = {
  capture(): Promise<{ ok?: boolean }>;
  slide(options: { direction: 'enter' | 'back'; duration: number }): Promise<{ ok?: boolean }>;
  finish(): Promise<void>;
  cancel(): Promise<void>;
};

const bridge = registerPlugin<LeapTransitionBridge>('LeapTransition');

export type NativeBackPhase = 'began' | 'committed' | 'cancelled';

export const nativeTransitionAvailable = () => Capacitor.getPlatform() === 'ios';
export const nativeCapture = () => bridge.capture();
export const nativeSlide = (direction: 'enter' | 'back', duration: number) =>
  bridge.slide({ direction, duration });
export const nativeFinish = () => bridge.finish().catch(() => {});
export const nativeCancel = () => bridge.cancel().catch(() => {});

export function onNativeBack(handler: (phase: NativeBackPhase) => void) {
  const listener = (event: Event) => {
    const phase = (event as CustomEvent<{ phase?: NativeBackPhase }>).detail?.phase;
    if (phase === 'began' || phase === 'committed' || phase === 'cancelled') handler(phase);
  };
  window.addEventListener('leapmore:nativeback', listener);
  return () => window.removeEventListener('leapmore:nativeback', listener);
}

export function listenNativeDiag() {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<Record<string, unknown>>).detail;
    probeEvent('native-diag', detail ?? {});
  };
  window.addEventListener('leapmore:native-diag', listener);
  return () => window.removeEventListener('leapmore:native-diag', listener);
}
