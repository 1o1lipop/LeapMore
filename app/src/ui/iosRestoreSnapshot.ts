import { Capacitor } from '@capacitor/core';
import { useEffect, useRef } from 'react';
import { captureIosNativeSnapshot, iosTabBarReady } from './useIosGlassNavigation';

const KEY = 'leapmore.restoreSnapshot';
const MAX_BYTES = 700_000;
const MIN_GAP = 1200;

type SavedSnapshot = { image: string; route: string; dark: boolean; at: number };

let lastSaved = 0;
let saving = false;

/** Store the last composed iOS screen so a WebView reload can paint it on the first frame. */
export async function saveRestoreSnapshot(route: string, dark: boolean, force = false): Promise<void> {
  if (Capacitor.getPlatform() !== 'ios' || document.documentElement.classList.contains('widget-control-window')) return;
  if (!force && Date.now() - lastSaved < MIN_GAP) return;
  if (saving || document.hidden || document.querySelector('dialog[open]') || !iosTabBarReady()) return;
  saving = true;
  try {
    const image = await captureIosNativeSnapshot();
    if (!image || image.length > MAX_BYTES || document.hidden) return;
    const payload: SavedSnapshot = { image, route, dark, at: Date.now() };
    localStorage.setItem(KEY, JSON.stringify(payload));
    lastSaved = payload.at;
  } catch {
    // A failed snapshot is harmless: the next visible frame can try again.
  } finally {
    saving = false;
  }
}

/**
 * Keep one fresh composed snapshot on iOS so a suspended-and-reloaded WebView
 * can show the exact previous screen instead of the native white/black flash.
 */
export function useIosRestoreSnapshot(route: string, ready: boolean, dark: boolean) {
  const latest = useRef({ route, dark });
  latest.current = { route, dark };
  useEffect(() => {
    if (!ready) return;
    // Refresh while visible so a backgrounded scene always has a recent, fully
    // composed snapshot even if the system kills the process without warning.
    const timer = setTimeout(() => void saveRestoreSnapshot(latest.current.route, latest.current.dark), 300);
    const interval = setInterval(() => void saveRestoreSnapshot(latest.current.route, latest.current.dark), 6000);
    const pageHide = () => void saveRestoreSnapshot(latest.current.route, latest.current.dark, true);
    window.addEventListener('pagehide', pageHide);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener('pagehide', pageHide);
    };
  }, [ready, route, dark]);
}
