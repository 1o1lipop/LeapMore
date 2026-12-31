import { Capacitor } from '@capacitor/core';
import { useEffect, useRef } from 'react';
import { captureIosNativeSnapshot, hideIosRestoreCover, iosTabBarReady, setIosRestoreCover } from './useIosGlassNavigation';

const LEGACY_KEY = 'leapmore.restoreSnapshot';
const MAX_BYTES = 1_000_000;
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
    const smaller = canvas.toDataURL('image/jpeg', 0.7);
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
    // Hand the image to the native window first: the disk mirror works even
    // when localStorage is full (quota errors used to skip this call too).
    void setIosRestoreCover(image, dark);
    try {
      localStorage.setItem(keyFor(dark), JSON.stringify(payload));
    } catch {
      // Quota exceeded: drop older theme snapshots and retry once.
      try {
        localStorage.removeItem(keyFor(!dark));
        localStorage.removeItem(LEGACY_KEY);
        localStorage.setItem(keyFor(dark), JSON.stringify(payload));
      } catch {}
    }
    lastSaved = payload.at;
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
        setTimeout(() => void hideIosRestoreCover(), 600);
      }));
    };
    const visibility = () => {
      if (document.hidden) {
        save(true);
        return;
      }
      reveal();
    };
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
