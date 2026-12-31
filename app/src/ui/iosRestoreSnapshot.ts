import { Capacitor } from '@capacitor/core';
import { useEffect, useRef } from 'react';
import { captureIosNativeSnapshot, hideIosRestoreCover, iosTabBarReady, setIosRestoreCover } from './useIosGlassNavigation';

const LEGACY_KEY = 'leapmore.restoreSnapshot';
const MAX_BYTES = 1_600_000;
const MIN_GAP = 800;

type SavedSnapshot = { image: string; route: string; dark: boolean; at: number };

let lastSaved = 0;
let saving = false;

const keyFor = (dark: boolean) => `leapmore.restoreSnapshot.${dark ? 'dark' : 'light'}`;

/** Downscale a very large native snapshot instead of dropping it entirely. */
async function fitSnapshot(image: string): Promise<string | undefined> {
  if (image.length <= MAX_BYTES) return image;
  try {
    const source = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = image;
    });
    const scale = Math.min(1, Math.sqrt((MAX_BYTES * 0.68) / image.length));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
    canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);
    const smaller = canvas.toDataURL('image/jpeg', 0.72);
    return smaller.length <= MAX_BYTES ? smaller : undefined;
  } catch {
    return undefined;
  }
}

/** Store the last composed iOS screen so a WebView reload can paint it on the first frame. */
export async function saveRestoreSnapshot(route: string, dark: boolean, force = false): Promise<void> {
  if (Capacitor.getPlatform() !== 'ios' || document.documentElement.classList.contains('widget-control-window')) return;
  if (!force && Date.now() - lastSaved < MIN_GAP) return;
  if (saving || (!force && document.hidden) || document.querySelector('dialog[open]') || (!force && !iosTabBarReady())) return;
  saving = true;
  try {
    const raw = await captureIosNativeSnapshot();
    if (!raw || (!force && document.hidden)) return;
    const image = await fitSnapshot(raw);
    if (!image) return;
    const payload: SavedSnapshot = { image, route, dark, at: Date.now() };
    const json = JSON.stringify(payload);
    localStorage.setItem(keyFor(dark), json);
    localStorage.setItem(LEGACY_KEY, json);
    lastSaved = payload.at;
    // Mirror the same image to the native window so the gap while a suspended
    // WebView repaints (before any HTML can parse) is covered as well.
    void setIosRestoreCover(image);
  } catch {
    // A failed snapshot is harmless: the next visible frame can try again.
  } finally {
    saving = false;
  }
}

/**
 * Keep one fresh composed snapshot per theme on iOS so a suspended-and-reloaded
 * WebView can show the exact previous screen instead of the bare white/black flash.
 */
export function useIosRestoreSnapshot(route: string, ready: boolean, dark: boolean) {
  const latest = useRef({ route, dark });
  latest.current = { route, dark };
  useEffect(() => {
    if (!ready) return;
    const save = (force = false) => void saveRestoreSnapshot(latest.current.route, latest.current.dark, force);
    const timer = setTimeout(() => save(true), 250);
    const interval = setInterval(() => save(), 3000);
    const pageHide = () => save(true);
    // Returning from background with the page still in memory: the WebView has
    // its own DOM, so the native cover only needs two frames to be safe.
    const reveal = () => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        setTimeout(() => void hideIosRestoreCover(), 120);
      }));
    };
    const visibility = () => {
      if (document.hidden) {
        save(true);
        return;
      }
      reveal();
    };
    // Reloaded pages are hidden by App.tsx once the first real frame is stable.
    // Without an HTML cover (expired snapshot) release the native one now.
    if (!(window as unknown as { __dismissRestoreCover?: () => void }).__dismissRestoreCover) reveal();
    window.addEventListener('pagehide', pageHide);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener('pagehide', pageHide);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [ready, route, dark]);
}
