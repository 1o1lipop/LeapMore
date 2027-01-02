import { registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { probeEvent } from './perfProbe';

const name = 'LeapGlassNavigation';
const bridge = registerPlugin<{
  update(options: { visible: false } | {
    visible: true; dark: boolean; iconMasks?: string[]; selected: number;
    systemTabBar: true; blocked: boolean; tint?: number;
  }): Promise<{ system?: boolean }>;
  preview(): Promise<{ image?: string; height?: number }>;
  addListener(event: 'systemTabSelected', listener: (data: { index: number }) => void): Promise<PluginListenerHandle>;
}>(name);

// Sheets and swipe-back helpers call this to resync the native bar immediately;
// the upstream baseline has no deferred bar-update queue.
export function syncIosTabBarNow() {}

const iconMasks = new Map<string, Promise<string>>();
// No page pixels here, only UIKit's four items. Cache one still per tab so
// rapid tab switching never re-runs native drawHierarchy readback.
const barCache = new Map<string, HTMLImageElement>();
let activeKey = '';
let retireFrame = 0;
let previewInFlight = false;
let lastPreviewAt = 0;

export function copyIosBar() {
  const image = activeKey ? barCache.get(activeKey) : undefined;
  return image ? image.cloneNode() as HTMLImageElement : undefined;
}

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
    let active = true, pageHidden = false, shown = false, iconsSent = false;
    let listener: PluginListenerHandle | undefined;
    let masks: string[] | undefined;
    let previous = '';
    let previewTimer = 0;
    function clearPreview() {
      window.clearTimeout(previewTimer);
      activeKey = '';
    }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    function queuePreview() {
      clearPreview();
      if (!shown || reduced.matches) return;
      const key = activeKey = JSON.stringify([previous, innerWidth, innerHeight, devicePixelRatio]);
      if (barCache.has(key) || previewInFlight) return;
      // Every native preview() calls drawHierarchy(afterScreenUpdates: true)
      // on the main thread. During rapid tab taps those readbacks pile up and
      // stall WKWebView's compositor for ~80ms at a time. Keep at least 1.2s
      // between readbacks and cache each tab's still for reuse.
      if (performance.now() - lastPreviewAt < 1200) return;
      // Render once the system selection animation is at rest, never on tap.
      previewTimer = window.setTimeout(async () => {
        if (!active) return;
        previewInFlight = true;
        const at = performance.now();
        try {
          const { image, height } = await bridge.preview();
          lastPreviewAt = performance.now();
          probeEvent('bar-preview', { ms: Math.round(lastPreviewAt - at), key });
          if (!image || !height) return;
          const bar = new Image();
          bar.className = 'ios-bar-preview';
          bar.alt = '';
          bar.style.height = height + 'px';
          bar.src = 'data:image/png;base64,' + image;
          await bar.decode();
          if (active && !reduced.matches) {
            if (barCache.size >= 8) barCache.delete(barCache.keys().next().value!);
            barCache.set(key, bar);
          }
        } catch { /* The system bar remains usable on an older native bridge. */ }
        finally { previewInFlight = false; }
      }, 380);
    }
    const hide = (unmount = false) => {
      const handoff = unmount && !!activeKey && barCache.has(activeKey) && !document.hidden;
      clearPreview();
      if (!shown) return;
      shown = false;
      previous = '';
      // The first WebKit paint may lag the native view on a cold push.
      // Keep UIKit visible until the replacement is on screen.
      const retire = () => {
        if (handoff && !document.hidden && document.querySelector('.page-staging .ios-bar-preview')) {
          retireFrame = requestAnimationFrame(retire);
        } else {
          void bridge.update({ visible: false }).catch(() => {});
        }
      };
      if (handoff) retireFrame = requestAnimationFrame(retire);
      else retire();
    };
    function update() {
      if (!active || !listener || !masks) return;
      const { selected, dark, concealed } = current.current;
      const blocked = !!document.querySelector('dialog.anchored-dialog[open]');
      // A Back slide keeps the same selected tab, so the native tab bar stays
      // put just like UITabBarController. Hiding it for .page-leaving forced a
      // synchronous UIKit layer toggle at the exact frame the outgoing snapshot
      // was removed, which showed up as a full-screen black flash on return.
      if (concealed || pageHidden || document.hidden || document.querySelector('dialog[open]:not(.anchored-dialog)') ||
        (!blocked && document.querySelector('._dialog_overlay'))) {
        hide();
        return;
      }
      const accent = getComputedStyle(node!).getPropertyValue('--nav-active').trim();
      const tint = /^#[a-f\d]{6}$/i.test(accent) ? Number.parseInt(accent.slice(1), 16) : undefined;
      const key = JSON.stringify([selected, dark, tint, blocked]);
      if (previous === key) return;
      cancelAnimationFrame(retireFrame);
      clearPreview();
      previous = key;
      shown = true;
      void bridge.update({ visible: true, systemTabBar: true, selected, dark, tint, blocked,
        iconMasks: iconsSent ? undefined : masks }).then(() => {
        iconsSent = true;
        if (active && shown && key === previous) queuePreview();
      }).catch(error => {
        if (active && key === previous) { previous = ''; clearPreview(); }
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
    window.addEventListener('resize', queuePreview);
    reduced.addEventListener('change', queuePreview);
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
      window.removeEventListener('resize', queuePreview);
      reduced.removeEventListener('change', queuePreview);
      document.removeEventListener('visibilitychange', update);
      void listener?.remove().catch(() => {});
      hide(true);
    };
  }, [source]);
}
