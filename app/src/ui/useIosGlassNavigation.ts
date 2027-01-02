import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

const name = 'LeapGlassNavigation';
const bridge = registerPlugin<{
  update(options: { visible: false } | {
    visible: true; dark: boolean; iconMasks?: string[]; selected: number;
    systemTabBar: true; blocked: boolean; tint?: number;
  }): Promise<{ system?: boolean }>;
  snapshot(): Promise<{ image?: string }>;
  setRestoreCover(options: { image: string; dark?: boolean }): Promise<void>;
  hideRestoreCover(options?: { launchOnly?: boolean }): Promise<void>;
  addListener(event: 'systemTabSelected', listener: (data: { index: number }) => void): Promise<PluginListenerHandle>;
}>(name);

// The compositor snapshot includes WebGL canvases and the UIKit tab bar,
// neither of which survives a DOM clone used for swipe-back previews.
export function captureIosNativeSnapshot(): Promise<string | undefined> {
  if (Capacitor.getPlatform() !== 'ios') return Promise.resolve(undefined);
  return bridge.snapshot().then(result => result.image).catch(() => undefined);
}

// Hand the composed screen to the native window. iOS can drop a suspended
// WebView's composited layers, so the native cover hides the black gap while
// the page resumes (or reloads) in the background.
export function setIosRestoreCover(image: string, dark: boolean): Promise<void> {
  if (Capacitor.getPlatform() !== 'ios') return Promise.resolve();
  return bridge.setRestoreCover({ image, dark }).catch(() => undefined);
}

export function hideIosRestoreCover(): Promise<void> {
  if (Capacitor.getPlatform() !== 'ios') return Promise.resolve();
  return bridge.hideRestoreCover().catch(() => undefined);
}

// Cold start: only remove the static launch background. A background-restore
// snapshot must remain visible until the actual route has painted (App.tsx's
// first-frame observer calls hideIosRestoreCover then), so dismissing every
// cover on React mount would expose a reloading / "正在载入…" white screen.
export function dismissLaunchCoverIos(): Promise<void> {
  if (Capacitor.getPlatform() !== 'ios') return Promise.resolve();
  return bridge.hideRestoreCover({ launchOnly: true }).catch(() => undefined);
}

// The compositor snapshot only contains the UIKit tab bar once `update` has
// been applied. Idle previews wait for this so they never cache a bare page.
let tabBarOwner: symbol | undefined;
let tabBarVisible = false;
// Drops the native bar synchronously from the transition's own layout commit,
// before React effects or animation frames can lag a frame behind the slide.
let immediateHide: (() => void) | undefined;
export function hideIosTabBarNow() {
  immediateHide?.();
}
// Dismiss a modal synchronously from its own gesture handler instead of waiting
// for React to unmount the dialog: the native tab bar then returns in the same
// frame the scrim is removed, with no blank gap after the sheet leaves screen.
let immediateSync: (() => void) | undefined;
export function syncIosTabBarNow() {
  immediateSync?.();
}
// A committed swipe-back shows the native tab bar in the same task as the
// release gesture, before the router unmounts the child page. Until the route
// reaches a main tab, ordinary update() calls must not hide it again.
let immediateShow: ((selected: number) => void) | undefined;
export function showIosTabBarNow(selected: number) {
  immediateShow?.(selected);
}
const tabBarWanted = () => !!document.querySelector('.app-screen.with-nav:not([data-nav-concealed])');
export function iosTabBarReady() {
  return !tabBarWanted() || tabBarVisible;
}
// The cache key distinguishes pages that own the system tab bar from detail
// pages that never show it, not the transient visibility during a transition.
export function iosTabBarSnapshotState() {
  return tabBarWanted() ? 'bar' : 'hidden';
}

const iconMasks = new Map<string, Promise<string>>();

function iconMask(svg: SVGSVGElement) {
  const key = svg.outerHTML;
  const cached = iconMasks.get(key);
  if (cached) return cached;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('color', '#000');
  const mask = new Promise<string>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 96;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas unavailable');
        context.drawImage(image, 0, 0, 96, 96);
        resolve(canvas.toDataURL('image/png').split(',')[1]);
      } catch (error) { reject(error); }
    };
    image.onerror = () => reject(new Error('Navigation icon could not be rendered'));
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone));
  });
  iconMasks.set(key, mask);
  return mask;
}

// UIKit owns the only visible tab bar on every supported iOS version. The
// hidden SVGs just supply LeapMore's original icons to UITabBarController.
export function useIosGlassNavigation(source: RefObject<HTMLDivElement>, selected: number, dark: boolean,
  concealed: boolean, change: (index: number) => void) {
  const current = useRef({ selected, dark, concealed, change });
  const sync = useRef<() => void>();
  useLayoutEffect(() => {
    current.current = { selected, dark, concealed, change };
    sync.current?.();
  }, [selected, dark, concealed, change]);

  useLayoutEffect(() => {
    const node = source.current;
    if (!node) return;
    const owner = Symbol('iosTabBar');
    tabBarOwner = owner;
    tabBarVisible = false;
    const setTabBar = (visible: boolean) => {
      if (tabBarOwner === owner) tabBarVisible = visible;
    };
    let active = true, pageHidden = false, shown = false, iconsSent = false;
    let listener: PluginListenerHandle | undefined;
    let masks: string[] | undefined;
    let previous = '';
    let updateSeq = 0;
    let forced = false;
    let restoreTimer = 0;
    const cancelRestore = () => {
      if (restoreTimer) { window.clearTimeout(restoreTimer); restoreTimer = 0; }
    };
    const hide = () => {
      cancelRestore();
      forced = false;
      setTabBar(false);
      if (!shown) return;
      shown = false;
      previous = '';
      updateSeq++;
      void bridge.update({ visible: false }).catch(() => {});
    };
    const send = (selected: number, dark: boolean, tint: number | undefined,
      blocked: boolean, force: boolean) => {
      const key = JSON.stringify([selected, dark, tint, blocked]);
      if (!force && previous === key) return;
      previous = key;
      shown = true;
      setTabBar(false);
      const seq = ++updateSeq;
      void bridge.update({ visible: true, systemTabBar: true, selected, dark, tint, blocked,
        iconMasks: iconsSent ? undefined : masks }).then(() => {
        if (active && previous === key && seq === updateSeq) { setTabBar(true); cancelRestore(); }
        iconsSent = true;
      }).catch(error => {
        if (active && previous === key && seq === updateSeq) { previous = ''; setTabBar(false); }
        console.warn('无法显示系统标签栏', error);
      });
    };
    // The native plugin dispatches every update on UIKit's main queue. When a
    // sheet dismisses during a compositor slide, a queued hide/restore pair can
    // land late or out of order, leaving the bar missing for 0.2–0.3s after the
    // panel is already gone. Re-assert "visible" a few times across that window
    // (idempotent on the native side) so the last message always wins; any new
    // hide cancels the retries immediately.
    const scheduleRestore = () => {
      cancelRestore();
      let left = 5;
      const retry = () => {
        restoreTimer = 0;
        if (!active || left-- <= 0) return;
        const { concealed, dark, selected } = current.current;
        if (concealed || pageHidden || forced) return;
        const blocked = !!document.querySelector('dialog.anchored-dialog[open]');
        const modal = !!document.querySelector('dialog[open]:not(.anchored-dialog)') ||
          (!blocked && !!document.querySelector('._dialog_overlay'));
        if (modal) return;
        const accent = getComputedStyle(node!).getPropertyValue('--nav-active').trim();
        const tint = /^#[a-f\d]{6}$/i.test(accent) ? Number.parseInt(accent.slice(1), 16) : undefined;
        send(selected, dark, tint, blocked, true);
        restoreTimer = window.setTimeout(retry, 55);
      };
      restoreTimer = window.setTimeout(retry, 45);
    };
    const showNow = (selected: number) => {
      if (!active || !listener || !masks) return;
      const { dark } = current.current;
      const accent = getComputedStyle(node!).getPropertyValue('--nav-active').trim();
      const tint = /^#[a-f\d]{6}$/i.test(accent) ? Number.parseInt(accent.slice(1), 16) : undefined;
      forced = true;
      send(selected, dark, tint, false, true);
    };
    immediateHide = hide;
    immediateShow = showNow;
    function update(force = false) {
      if (!active || !listener || !masks) return;
      const { selected, dark, concealed } = current.current;
      // Cleared once React commits the main-tab route; until then keep the
      // bar shown even though the outgoing child still has concealed=true.
      if (forced && !concealed) forced = false;
      if (forced) return;
      const blocked = !!document.querySelector('dialog.anchored-dialog[open]');
      const modal = !!document.querySelector('dialog[open]:not(.anchored-dialog)') || (!blocked && !!document.querySelector('._dialog_overlay'));
      // Keep the system tab bar visible while the app is merely backgrounded:
      // iOS snapshots the app switcher card at that moment, and hiding the bar
      // would make the card lose its bottom navigation.
      if (concealed || pageHidden || modal) {
        // The native plugin only toggles `overlay.isHidden`; it cannot slide
        // with the page. The cloned page underneath already paints the real
        // tab bar pixels from a pre-warmed bitmap, so drop the overlay in the
        // same frame the slide starts instead of letting it float over the
        // incoming detail page.
        hide();
        return;
      }
      const accent = getComputedStyle(node!).getPropertyValue('--nav-active').trim();
      const tint = /^#[a-f\d]{6}$/i.test(accent) ? Number.parseInt(accent.slice(1), 16) : undefined;
      send(selected, dark, tint, blocked, force || !shown);
      if (!tabBarVisible) scheduleRestore();
    }
    immediateSync = () => update(true);
    const pageHide = () => { pageHidden = true; hide(); };
    const pageShow = () => { pageHidden = false; update(); };
    const observer = new MutationObserver(() => update());
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-accent', 'data-theme'] });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    window.addEventListener('pagehide', pageHide);
    window.addEventListener('pageshow', pageShow);
    const visibilityChange = () => update();
    document.addEventListener('visibilitychange', visibilityChange);
    sync.current = () => update();
    void bridge.addListener('systemTabSelected', ({ index }) => {
      if (active && shown && !current.current.concealed && !document.querySelector('dialog[open]') && Number.isInteger(index) && index >= 0 && index < 4) {
        current.current.change(index);
      }
    }).then(handle => {
      if (!active) return handle.remove();
      listener = handle;
      update();
    }).catch(error => console.warn('无法连接系统标签栏', error));
    void Promise.all(Array.from(node.querySelectorAll('svg'), iconMask)).catch(() => []).then(result => {
      masks = result;
      update();
    });
    return () => {
      active = false;
      cancelRestore();
      if (immediateHide === hide) immediateHide = undefined;
      if (immediateSync === update) immediateSync = undefined;
      if (immediateShow === showNow) immediateShow = undefined;
      sync.current = undefined;
      observer.disconnect();
      window.removeEventListener('pagehide', pageHide);
      window.removeEventListener('pageshow', pageShow);
      document.removeEventListener('visibilitychange', visibilityChange);
      void listener?.remove().catch(() => {});
      hide();
      if (tabBarOwner === owner) {
        tabBarOwner = undefined;
        tabBarVisible = false;
      }
    };
  }, [source]);
}
