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
  hideRestoreCover(): Promise<void>;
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

// The compositor snapshot only contains the UIKit tab bar once `update` has
// been applied. Idle previews wait for this so they never cache a bare page.
let tabBarOwner: symbol | undefined;
let tabBarVisible = false;
const tabBarWanted = () => !!document.querySelector('.app-screen.with-nav:not([data-nav-concealed])');
export function iosTabBarReady() {
  return !tabBarWanted() || tabBarVisible;
}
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
    const hide = () => {
      setTabBar(false);
      if (!shown) return;
      shown = false;
      previous = '';
      void bridge.update({ visible: false }).catch(() => {});
    };
    function update() {
      if (!active || !listener || !masks) return;
      const { selected, dark, concealed } = current.current;
      const blocked = !!document.querySelector('dialog.anchored-dialog[open]');
      // Keep the system tab bar visible while the app is merely backgrounded:
      // iOS snapshots the app switcher card at that moment, and hiding the bar
      // would make the card lose its bottom navigation.
      if (concealed || pageHidden || document.querySelector('dialog[open]:not(.anchored-dialog)') ||
        (!blocked && document.querySelector('._dialog_overlay'))) {
        hide();
        return;
      }
      const accent = getComputedStyle(node!).getPropertyValue('--nav-active').trim();
      const tint = /^#[a-f\d]{6}$/i.test(accent) ? Number.parseInt(accent.slice(1), 16) : undefined;
      const key = JSON.stringify([selected, dark, tint, blocked]);
      if (previous === key) return;
      previous = key;
      shown = true;
      setTabBar(false);
      void bridge.update({ visible: true, systemTabBar: true, selected, dark, tint, blocked,
        iconMasks: iconsSent ? undefined : masks }).then(() => {
        if (active && previous === key) setTabBar(true);
        iconsSent = true;
      }).catch(error => {
        if (active && previous === key) { previous = ''; setTabBar(false); }
        console.warn('无法显示系统标签栏', error);
      });
    }
    const pageHide = () => { pageHidden = true; hide(); };
    const pageShow = () => { pageHidden = false; update(); };
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-accent', 'data-theme'] });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    window.addEventListener('pagehide', pageHide);
    window.addEventListener('pageshow', pageShow);
    document.addEventListener('visibilitychange', update);
    sync.current = update;
    void bridge.addListener('systemTabSelected', ({ index }) => {
      if (active && shown && !document.querySelector('dialog[open]') && Number.isInteger(index) && index >= 0 && index < 4) {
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
      sync.current = undefined;
      observer.disconnect();
      window.removeEventListener('pagehide', pageHide);
      window.removeEventListener('pageshow', pageShow);
      document.removeEventListener('visibilitychange', update);
      void listener?.remove().catch(() => {});
      hide();
      if (tabBarOwner === owner) {
        tabBarOwner = undefined;
        tabBarVisible = false;
      }
    };
  }, [source]);
}
