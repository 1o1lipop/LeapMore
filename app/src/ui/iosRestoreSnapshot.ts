import { Capacitor } from '@capacitor/core';
import { useEffect, useRef } from 'react';
import { captureIosNativeSnapshot, hideIosRestoreCover, iosTabBarReady, setIosRestoreCover } from './useIosGlassNavigation';
import { homeModelMoving } from './homeMotion';

const LEGACY_KEYS = ['leapmore.restoreSnapshot', 'leapmore.restoreSnapshot.dark', 'leapmore.restoreSnapshot.light'];
const MAX_BYTES = 1_000_000;
const MIN_GAP = 800;
let legacyCleared = false;

let lastSaved = 0;
let saving = false;
let captureTicket = 0;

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
  const ticket = ++captureTicket;
  try {
    const raw = await captureIosNativeSnapshot();
    if (!raw || ticket !== captureTicket || (!force && document.hidden)) return;
    const image = await fitSnapshot(raw);
    // A newer capture started while this one was decoding; never let a late
    // frame overwrite the cover with an older route, theme or scroll state.
    if (!image || ticket !== captureTicket) return;
    // Hand the image to the native window; it lives in memory only, so a
    // killed process always launches on the default vehicle page.
    void setIosRestoreCover(image, dark);
    lastSaved = Date.now();
    if (!legacyCleared) {
      legacyCleared = true;
      try { for (const k of LEGACY_KEYS) localStorage.removeItem(k); } catch {}
    }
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
    let retry: number | undefined;
    const save = (force = false) => {
      // Capturing while the home wheels roll costs a visible pause in the 3D
      // animation; wait until the car is parked, then store the fresh frame.
      if (homeModelMoving()) {
        window.clearTimeout(retry);
        retry = window.setTimeout(() => save(force), 2500);
        return;
      }
      void saveRestoreSnapshot(latest.current.route, latest.current.dark, force);
    };
    // Start after the first screen has settled so capture never slows launch.
    const timer = setTimeout(() => save(true), 1200);
    const interval = setInterval(() => save(), 8000);
    // Returning from background with the page still in memory: the WebView has
    // its own DOM, so the cover only needs two frames. If the WebView was
    // purged and reloaded, App.tsx's first-frame observer owns the dismissal;
    // hiding here on visibilitychange would expose the "正在载入…" fallback.
    // Background captures belong to the native willResignActive hook, which
    // runs while WebView layers are intact; capturing after hidden/pagehide
    // could overwrite the cover with a stale or purged frame.
    const reveal = () => {
      const root = document.querySelector('#root');
      if (!root || document.querySelector('p.loading, .boot-loading, .app-loading')) return;
      if (!root.querySelector('.climate-deck, .page, .home, .charge-deck, .vehicle-surfaces, .energy-surface')) return;
      requestAnimationFrame(() => requestAnimationFrame(() => void hideIosRestoreCover()));
    };
    const visibility = () => { if (!document.hidden) reveal(); };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      clearTimeout(timer);
      clearTimeout(retry);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [ready, route, dark]);
}
