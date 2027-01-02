import { Capacitor } from '@capacitor/core';
import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { pageNavigationEvent } from './pageNavigation';
import { applyNativeSnapshot, capturePage } from './pageSnapshot';
import { analyseSnapshotImage, applyModelInset, applyModelPatch, goodCarPatch, modelLayoutStamp, pageLayoutStamp, rememberGoodCar, removeModelPatch, visibleModelRect } from './iosSnapshotModel';
import type { Rect } from './iosSnapshotModel';
import { captureIosNativeSnapshot, hideIosTabBarNow, iosTabBarReady, iosTabBarSnapshotState, showIosTabBarNow } from './useIosGlassNavigation';
import { homeModelMoving } from './homeMotion';
import './pageTransition.css';

const protectedControls = 'input, select, textarea, dialog, [role="slider"], [contenteditable], [data-no-swipe-back], .amap-view, .sample-timeline, .energy-plot, .model-orbit, .paint-picker, .wrap-editor, .trip-metrics-handle';
const excluded = `a, button:not(.location-favorites button), label, [role="button"], ${protectedControls}`;
const modalOpen = () => !!document.querySelector('dialog[open]');

export function visibleBackLink(root: ParentNode = document) {
  if (document.hidden || modalOpen()) return;
  const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[data-page-back]')).filter(link =>
    !link.closest('[hidden], [inert], [aria-hidden="true"]') && link.getClientRects().length > 0
    && getComputedStyle(link).visibility === 'visible');
  return links.length === 1 ? links[0] : undefined;
}

type Snapshot = ReturnType<typeof capturePage> & {
  from: string; to: string; scope: string; back: boolean;
  image?: string; carPatch?: { tile: string; rect: Rect }; onImage?: (image: string) => void;
};
type TouchOrigin = { id: number; x: number; y: number };
type Drag = {
  touch?: TouchOrigin; dx: number; width: number; active: boolean; link: HTMLAnchorElement; href: string;
  peak: number; movedAt: number; speed: number;
};
const translate = (x: number) => `translateX(${x}px)`;
const stackLimit = 4;
const mainTabs = new Set(['#/home', '#/records', '#/energy', '#/mine']);
const mainTabOrder = ['#/home', '#/records', '#/energy', '#/mine'];
// A cached native bitmap covers the whole cloned page, including the UIKit tab
// bar. It must be reused for every push/pop even when a little old: the system
// bar hides as soon as the route leaves home, so the bitmap is the only thing
// that keeps the bar visible under the incoming page during the slide.
//
// First paint of a fresh blob URL lagged two or three frames in WKWebView,
// which left the bottom bare for a blink right after the native bar hid. Paint
// the bitmap once at idle in a hidden layer below the app so its raster is
// warm before any transition asks for it.
let warmLayer: HTMLDivElement | undefined;
let warmUrl = '';
function warmSnapshot(url: string) {
  if (typeof document === 'undefined' || warmUrl === url) return;
  if (!warmLayer || !warmLayer.isConnected) {
    warmLayer = document.createElement('div');
    warmLayer.setAttribute('aria-hidden', 'true');
    // Keep the warm layer above the app content: a layer painted behind an
    // opaque page is skipped by WebKit and never rasterizes the bitmap, so the
    // transition would still pay the first-paint cost at tap time. At 0.4%
    // opacity it is invisible while forcing an actual decode + raster.
    warmLayer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;opacity:.004;pointer-events:none;' +
      'background-position:0 0;background-repeat:no-repeat;background-size:100% 100%;';
    document.body.append(warmLayer);
  }
  warmUrl = url;
  warmLayer.style.backgroundImage = `url("${url}")`;
}
function unwarmSnapshot(url: string) {
  if (warmUrl !== url) return;
  warmUrl = '';
  if (warmLayer) warmLayer.style.backgroundImage = '';
}
const transientSnapshot = '.swipe-back-snapshot, .page-leaving, .page-transition-dim, .tab-swipe-snapshot';
function hasVisibleModel(page: ParentNode) {
  for (const node of page.querySelectorAll<HTMLElement>('.home-model, .c3d-stage')) {
    if (!node.closest('[hidden]')) return true;
  }
  return false;
}
// Page push/pop mirrors UINavigationController: a soft ease-in-out that settles
// in ~240ms while the parent recedes 30% and darkens by ~9%. Fitted to a native
// iOS reference recording (the old ease-out curve jumped 60% in the first frame
// and then crawled, which read as abrupt).
const iosPageCurve = 'cubic-bezier(.25,0,.45,1)';
const parentDim = .09;

function swipeImageKey(visualScope = '') {
  // visualScope carries the resolved colour scheme and accent. Reading
  // data-theme/data-accent here raced the provider's layout effect during a
  // theme switch: the effect queued one key, then saw a different key and
  // dropped the capture. The snapshot must refresh for both themes.
  return [location.hash, window.innerWidth, visualScope, iosTabBarSnapshotState()].join('|');
}

// Native pixels supply both WebGL car models and the UIKit tab bar. Wait until
// the page has painted them before caching a preview snapshot; otherwise an
// early capture keeps missing them for every later transition.
function snapshotReady() {
  if (!iosTabBarReady()) return false;
  for (const node of document.querySelectorAll<HTMLElement>('.home-model, .c3d-stage')) {
    if (node.closest('[hidden]')) continue;
    if (node.dataset.modelStatus === 'loading') return false;
  }
  return true;
}

// Throttle idle captures around navigation so a takeSnapshot never competes
// with the push/pop compositor or grabs a half-hidden WebGL layer.
let lastNavigationAt = 0;

// Decode the native bitmap at idle and hand the transition a ready blob URL.
// Encoding a full-screen JPEG on the main thread at tap time stalled the
// compositor for the first ~0.2s of the slide, so the push read as a flash.
// WebKit occasionally omits the WebGL/iframe car from takeSnapshot; verify the
// hero pixels and remember the last good car crop for transition patches.
async function readySwipeImage(data: string, visualScope: string, layoutStamp: string, modelStamp: string, route: string) {
  try {
    const url = URL.createObjectURL(await (await fetch(data)).blob());
    const probe = new Image();
    probe.src = url;
    await probe.decode().catch(() => {});
    const rect = visibleModelRect();
    const check = analyseSnapshotImage(probe, rect, { width: window.innerWidth, height: window.innerHeight });
    rememberGoodCar(check, rect, visualScope, window.innerWidth, route, modelStamp);
    return { url, carOk: check.carOk };
  } catch {
    return { url: data, carOk: true };
  }
}

export function useSwipeBack(screen: RefObject<HTMLDivElement>, view: RefObject<HTMLDivElement>, route: string, scope: string, enabled: boolean, visualScope = '') {
  const stack = useRef<Snapshot[]>([]);
  const pending = useRef<Snapshot>();
  const showingImage = useRef<string>();
  // One native snapshot per route/theme/tab-bar state. Keeping them side by
  // side means visiting a detail page never revokes the home preview that is
  // still referenced by the back stack.
  const images = useRef({
    entries: new Map<string, { url: string; ready: boolean; carOk: boolean; scrollTop: number; at: number; stamp: string }>(),
    urls: new Set<string>(),
    // Latest composed bitmap per tab-bar route key. The live cache entry is
    // deleted whenever content refreshes; this fallback keeps the real UIKit
    // tab bar available for a push that starts during that recapture window.
    // Keyed by route/theme/tab state so a home bitmap can never be painted
    // under another tab's page (e.g. home flashing behind Mine -> Appearance).
    lastBars: new Map<string, { url: string; scrollTop: number; stamp: string }>(),
  });
  const imageReferenced = (url: string) => showingImage.current === url || pending.current?.image === url ||
    stack.current.some(snapshot => snapshot.image === url) ||
    Array.from(images.current.lastBars.values()).some(bar => bar.url === url) ||
    Array.from(images.current.entries.values()).some(entry => entry.url === url);
  const pruneImages = () => {
    const store = images.current;
    for (const url of Array.from(store.urls)) {
      if (imageReferenced(url)) continue;
      unwarmSnapshot(url);
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      store.urls.delete(url);
    }
    for (const [barKey, bar] of store.lastBars) {
      if (!store.urls.has(bar.url)) store.lastBars.delete(barKey);
    }
  };
  const cacheImage = (key: string, url: string, ready: boolean, carOk: boolean, scrollTop: number, stamp: string) => {
    const store = images.current;
    const at = Date.now();
    warmSnapshot(url);
    if (carOk && key.endsWith('|bar')) store.lastBars.set(key, { url, scrollTop, stamp });
    const previous = store.entries.get(key);
    if (previous?.url === url) { previous.ready = ready; previous.carOk = carOk; previous.scrollTop = scrollTop; previous.at = at; previous.stamp = stamp; return; }
    store.entries.delete(key);
    store.entries.set(key, { url, ready, carOk, scrollTop, at, stamp });
    store.urls.add(url);
    if (previous) pruneImages();
    while (store.entries.size > 12) {
      const oldest = store.entries.keys().next().value;
      if (oldest === undefined) break;
      store.entries.delete(oldest);
      pruneImages();
    }
  };
  useLayoutEffect(() => () => {
    const store = images.current;
    for (const url of store.urls) {
      unwarmSnapshot(url);
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    }
    store.urls.clear();
    store.entries.clear();
    store.lastBars.clear();
  }, []);

  // Capture the native snapshot while the page is idle, once its car model
  // and system tab bar have painted. Capturing at tap time stalled the first
  // transition frames; caching an unfinished page lost them entirely.
  useLayoutEffect(() => {
    if (Capacitor.getPlatform() !== 'ios') return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const store = images.current;
    const keyAt = () => swipeImageKey(visualScope);
    let cancelled = false;
    let timer: number | undefined;
    let queued: string | undefined;
    let request: Promise<{ url: string; carOk: boolean } | undefined> | undefined;
    let requestedTop = 0;
    let requestedStamp = '';
    let requestedModelStamp = '';
    let requestedRoute = '';
    let attempts = 0;
    let failures = 0;
    let lastActivity = performance.now();
    const mark = () => { lastActivity = performance.now(); };
    const busy = () => {
      const screen = document.querySelector('.app-screen');
      return !!screen && (screen.classList.contains('swipe-back-previewing') ||
        screen.classList.contains('page-entering') || !!screen.querySelector('.page-leaving'));
    };
    function queue(delay: number, refresh: boolean) {
      if (cancelled || reduced.matches) return;
      const key = keyAt();
      const hit = store.entries.get(key);
      if (!refresh && hit?.ready) return;
      if (queued === key) return;
      window.clearTimeout(timer);
      queued = key;
      request = undefined;
      attempts = 0;
      failures = 0;
      const attempt = () => {
        if (cancelled || queued !== key) return;
        if (reduced.matches) { queued = undefined; return; }
        // The system tab bar state can settle after the first attempt. Requeue
        // under the current key rather than abandoning the capture forever.
        if (keyAt() !== key) { queued = undefined; queue(120, true); return; }
        if (document.hidden || modalOpen() || busy() ||
          performance.now() - lastActivity < 350 || performance.now() - lastNavigationAt < 700) {
          timer = window.setTimeout(attempt, 260);
          return;
        }
        const ready = snapshotReady();
        if (!ready && attempts < 18) {
          attempts++;
          timer = window.setTimeout(attempt, 220);
          return;
        }
        if (!request) {
          // The home wheels are rolling: native capture would freeze the 3D
          // frames, so keep the previous preview bitmap and try again later.
          if (homeModelMoving()) { timer = window.setTimeout(attempt, 700); return; }
          // Record where the viewport was when the bitmap was taken. Applying a
          // bitmap captured at a different scroll offset shifts the whole
          // outgoing page during a push/pop (e.g. the account header suddenly
          // reappears when entering a settings subpage from mid-list).
          const viewport = screen.current?.querySelector<HTMLElement>('.app-view');
          requestedTop = viewport?.scrollTop ?? 0;
          requestedStamp = pageLayoutStamp(viewport);
          requestedModelStamp = modelLayoutStamp(viewport);
          requestedRoute = location.hash;
          request = captureIosNativeSnapshot().then(async data => data ? readySwipeImage(data, visualScope, requestedStamp, requestedModelStamp, requestedRoute) : undefined).catch(() => undefined);
        }
        const current = request;
        void current.then(result => {
          request = undefined;
          if (queued === key) queued = undefined;
          const url = result?.url;
          // A snapshot that lost the WebGL car must never be cached: it would
          // paint an empty hero over every subsequent push/pop preview.
          if (!url || !result?.carOk) {
            if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
            if (!cancelled && failures < 3 && keyAt() === key) {
              failures++;
              queued = key;
              timer = window.setTimeout(attempt, 900);
            }
            return;
          }
          if (cancelled || keyAt() !== key) {
            if (url.startsWith('blob:')) URL.revokeObjectURL(url);
            return;
          }
          const existing = store.entries.get(key);
          if (!ready && existing?.ready) {
            if (url.startsWith('blob:')) URL.revokeObjectURL(url);
            return;
          }
          cacheImage(key, url, ready, true, requestedTop, requestedStamp);
        });
      };
      timer = window.setTimeout(attempt, delay);
    }
    const observer = new MutationObserver(() => {
      if (cancelled || reduced.matches) return;
      if (snapshotReady()) queue(180, true);
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-model-status', 'data-nav-concealed'] });
    // Vehicle telemetry and control feedback update the DOM without changing
    // the route or theme. Invalidating the cached frame on content changes
    // prevents the next push/pop from flashing the previous state over the
    // already-updated clone, then recaptures once the page settles.
    let recapture: number | undefined;
    const contentObserver = new MutationObserver(records => {
      if (cancelled || reduced.matches || busy()) return;
      let otherChanged = false;
      let homeChanged = false;
      const inSurfaces = (node: Node | null) => {
        const el = node instanceof Element ? node : node?.parentElement;
        return !!el?.closest('.vehicle-surfaces');
      };
      const visibleNode = (node: Node) => !(node instanceof Element && node.closest(transientSnapshot));
      for (const record of records) {
        const owner = record.target instanceof Element ? record.target : record.target.parentElement;
        if (owner?.closest(transientSnapshot)) continue;
        const targetInSurfaces = inSurfaces(record.target);
        const touchesSurfaces = targetInSurfaces || [...record.addedNodes, ...record.removedNodes].some(node =>
          inSurfaces(node) || (node instanceof Element && !!node.querySelector('.vehicle-surfaces')));
        if (touchesSurfaces) homeChanged = true;
        if (targetInSurfaces) continue;
        if (record.type === 'characterData') { otherChanged = true; continue; }
        if ([...record.addedNodes].some(visibleNode) || [...record.removedNodes].some(visibleNode)) otherChanged = true;
      }
      if (!otherChanged && !homeChanged) return;
      if (otherChanged) {
        const current = keyAt();
        if (store.entries.delete(current)) pruneImages();
        // Drop the fallback for this route too: after a content refresh the old
        // bitmap no longer matches the live page and must not be painted over it.
        store.lastBars.delete(current);
      }
      // The kept-alive home surfaces (driving notice, status row, live telemetry)
      // keep updating while another page covers them. Refresh the capture in
      // place instead of deleting the cached home bitmap: prepare() already
      // rejects a bitmap whose layout stamp changed, and keeping the previous
      // one until the new capture lands avoids a bare transition and keeps the
      // cached home car crop available when returning home.
      window.clearTimeout(recapture);
      recapture = window.setTimeout(() => queue(160, true), 120);
    });
    contentObserver.observe(document.body, { subtree: true, childList: true, characterData: true });
    const onReduced = () => { if (!reduced.matches) queue(280, true); };
    const onVisible = () => { if (!document.hidden) queue(180, true); };
    reduced.addEventListener('change', onReduced);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('touchstart', mark, { passive: true, capture: true });
    document.addEventListener('scroll', mark, { passive: true, capture: true });
    queue(store.entries.get(keyAt())?.ready ? 480 : 280, true);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(recapture);
      queued = undefined;
      observer.disconnect();
      contentObserver.disconnect();
      reduced.removeEventListener('change', onReduced);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('touchstart', mark, true);
      document.removeEventListener('scroll', mark, true);
      pruneImages();
    };
  }, [route, visualScope]);
  useLayoutEffect(() => {
    if (!screen.current || !view.current) return;
    const root = screen.current, front = view.current;
    const here = '#' + route;
    const platform = Capacitor.getPlatform();
    const android = platform === 'android', native = platform === 'ios' || android;
    // iOS UINavigationController keeps the underlying page stationary during a
    // push/pop or interactive edge swipe; only the active layer translates.
    const parallax = android ? .09 : 0;
    const index = window.history.state?.idx;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    // Only commit the snapshot once the router actually reaches its destination.
    const arrival = pending.current?.to === here && pending.current.scope === scope ? pending.current : undefined;
    pending.current = undefined;
    const layers = stack.current;
    if (!enabled || layers.at(-1)?.scope !== scope) layers.length = 0;
    if (enabled && arrival && !arrival.back) {
      layers.push(arrival);
      if (layers.length > stackLimit) layers.shift();
    } else if (layers.at(-1)?.from === here) layers.pop();
    if (layers.at(-1)?.to !== here) layers.length = 0;

    let drag: Drag | undefined;
    let settling = false;
    let preview: HTMLElement | undefined;
    let dim: HTMLElement | undefined;
    let automatic = false;
    let tracking = false;
    let animations: Animation[] = [];
    let resetTimer: number | undefined;
    let pendingTimer: number | undefined;
    let lastActivity = performance.now();
    const markActivity = () => { lastActivity = performance.now(); };

    function reset() {
      drag = undefined;
      settling = false;
      automatic = false;
      for (const animation of animations) {
        animation.onfinish = null;
        animation.cancel();
      }
      animations = [];
      window.clearTimeout(resetTimer);
      if (preview) {
        preview.remove();
        preview.style.removeProperty('transform');
        preview = undefined;
      }
      front.style.removeProperty('transform');
      if (dim) {
        dim.remove();
        dim = undefined;
      }
      tracking = false;
      showingImage.current = undefined;
      root.classList.remove('swipe-back-previewing', 'page-entering', 'page-leaving');
      pruneImages();
    }

    function mount(saved: Snapshot, skipTabBar = false) {
      preview = saved.page;
      showingImage.current = saved.image;
      const cutBar = skipTabBar && preview.classList.contains('with-nav');
      root.append(preview);
      if (saved.image) applyNativeSnapshot(preview, saved.image, cutBar);
      else if (saved.carPatch && hasVisibleModel(preview)) applyModelPatch(preview, saved.carPatch.tile, saved.carPatch.rect);
      else saved.onImage = image => {
        if (preview?.parentElement === root) {
          showingImage.current = image;
          applyNativeSnapshot(preview, image, cutBar);
        }
      };
      preview.querySelector<HTMLElement>('.app-view')?.scrollTo(0, saved.scrollTop);
      return preview;
    }

    // iOS dims the receding page as it slides away; a flat black layer keeps
    // this a compositor-only opacity animation on the WebView.
    function createDim(aboveView: boolean) {
      dim = document.createElement('div');
      dim.className = 'page-transition-dim';
      dim.setAttribute('aria-hidden', 'true');
      dim.style.zIndex = aboveView ? '2' : '0';
      root.append(dim);
      return dim;
    }

    // Progress 0 shows the child, 1 shows its parent. Both layers travel on the same clock.
    function transition(child: HTMLElement, parent: HTMLElement, width: number, from: number, to: number, done: () => void, velocity = 0, noDim = false) {
      const ios = platform === 'ios';
      const fade = automatic && android;
      const childFrame = (p: number) => ({ transform: translate(width * p * (fade ? .16 : 1)), opacity: fade ? 1 - p : 1 });
      const parentFrame = (p: number) => ios
        ? { transform: translate(width * (p - 1) * parallax) }
        : { transform: `${translate(width * (p - 1) * parallax)} scale(${(1 - .04 * (1 - p)).toFixed(4)})` };
      const dimFrame = (p: number) => ({ opacity: parentDim * (1 - p) });
      // iOS interactive dismissal continues from release velocity with a 190-280ms
      // ease-out, instead of snapping to the edge in ~115ms. Page push/pop instead
      // uses the iOS navigation curve and a measured ~240ms settle.
      const duration = automatic ? (android ? 230 : 240) :
        Math.round(Math.min(280, Math.max(190, 200 + 80 * Math.abs(to - from) - Math.min(40, Math.max(0, velocity) * 30))));
      const timing: KeyframeAnimationOptions = {
        duration, easing: automatic && ios ? iosPageCurve : 'cubic-bezier(.32,.72,0,1)', fill: 'both',
      };
      const main = child.animate([childFrame(from), childFrame(to)], timing);
      // On iOS keep the receding page still and animate only the sliding layer
      // plus a compositor-only opacity dim. Three simultaneous WAAPI transform
      // layers made WKWebView stall for 3-5 frames near the end of a push/pop
      // and then jump the remaining 12-60% in one frame, which read as a shake.
      animations = ios ? [main] : [main, parent.animate([parentFrame(from), parentFrame(to)], timing)];
      if (ios && !noDim) {
        const layer = dim ?? createDim(parent === front);
        animations.push(layer.animate([dimFrame(from), dimFrame(to)], timing));
      }
      main.onfinish = () => {
        // On iOS the interactive dismissal ends flush against the parent
        // snapshot, so hand straight back to the router: the snapshot leaves
        // and the real page arrives in the same commit. Dissolving the snapshot
        // first exposes the bare page background (a dark flash in dark theme)
        // until the routed page paints.
        if (!automatic && preview && !reduced.matches && platform !== 'ios') {
          // Dissolve the snapshot into the live page so the last frame never pops.
          const dissolve = preview.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 80, easing: 'ease-out', fill: 'forwards' });
          animations.push(dissolve);
          dissolve.onfinish = done;
        } else done();
      };
    }

    if (native && arrival && (arrival.back || enabled) && !reduced.matches && !modalOpen()) {
      automatic = true;
      const underlay = root.querySelector<HTMLElement>('.home-underlay');
      // UINavigationController-style push off the home/appearance surfaces:
      // those surfaces (including the live 3D iframe) stay stationary in the
      // underlay, so only the opaque incoming route layer needs to translate.
      // No cloned page or native bitmap is painted underneath it, which keeps
      // the car in sync and avoids the double-page ghosting of a bare clone.
      const livePush = !arrival.back && !!underlay && (arrival.from === '#/home' || arrival.from === '#/appearance');
      // Pushing off a tab page hides the native bar in the same frame, so the
      // clone must not paint the bar baked into the native bitmap while the
      // incoming page slides over it.
      const page = livePush ? undefined : mount(arrival, !arrival.back && !mainTabs.has(arrival.to));
      if (arrival.back) {
        root.classList.add('page-leaving');
        // A hidden home iframe can drop its WebGL frame when the charging page
        // was open. Bridge the first frames of the pop with the last good car
        // crop, then hand straight back to the live canvas.
        const patch = here === '#/home' ? goodCarPatch(visualScope, front.clientWidth, here, modelLayoutStamp(front)) : undefined;
        const host = patch ? front.querySelector<HTMLElement>('.home-model') : undefined;
        if (patch && host) applyModelInset(host, patch.tile, patch.rect);
        page!.classList.add('page-leaving');
        transition(page!, front, front.clientWidth, 0, 1, () => {
          // Hold the crop past the ~250ms WebGL repaint on WKWebView before
          // handing back to the live canvas.
          if (host) window.setTimeout(() => removeModelPatch(host, 'page-return-car-patch'), 900);
          reset();
        });
      } else {
        // The native bar cannot slide with the page. Hide the native overlay
        // in this same layout commit - before the incoming page translates a
        // single pixel - otherwise it floats above the entering page for a few
        // frames and then vanishes, which reads as a blink.
        if ((livePush ? root : page!).classList.contains('with-nav') && !mainTabs.has(arrival.to)) hideIosTabBarNow();
        root.classList.add('page-entering');
        if (livePush && underlay) transition(front, underlay, front.clientWidth, 1, 0, reset, 0, true);
        else transition(front, page!, front.clientWidth, 1, 0, reset);
      }
    }

    function prepare(to: string, back: boolean) {
      if (to === here || !to.startsWith('#/') || reduced.matches || settling || modalOpen() || (back && !native)) return;
      lastNavigationAt = performance.now();
      if (automatic || drag) reset();
      // Clones are inert, so previews never start another model, map or data request.
      const snap: Snapshot = { ...capturePage(root, front, 'swipe-back-snapshot'), from: here, to, scope, back };
      pending.current = snap;
      // Reuse the idle snapshot; requesting one from the native side here
      // competes with the transition's first frames on the main thread.
      const key = swipeImageKey(visualScope);
      const cached = images.current.entries.get(key);
      const lastBar = images.current.lastBars.get(key);
      const stamp = pageLayoutStamp(front);
      const modelStamp = modelLayoutStamp(front);
      // Reuse the native bitmap whenever it was taken at the current scroll
      // offset and layout. It carries the real UIKit tab bar, which the route
      // change immediately hides, so skipping it would leave the bottom bare
      // while the incoming page slides over the cloned home. A content refresh
      // can momentarily drop the cache entry, so fall back to the last tab-bar
      // bitmap until the new capture lands. A bitmap whose layout stamp no
      // longer matches the live page would paste stale card positions over the
      // clone (the home appeared to jump down on leave and up on return).
      if (cached && cached.carOk && cached.stamp === stamp && Math.abs(cached.scrollTop - snap.scrollTop) <= 2) {
        snap.image = cached.url;
      } else if (lastBar && lastBar.stamp === stamp && Math.abs(lastBar.scrollTop - snap.scrollTop) <= 2) {
        snap.image = lastBar.url;
      } else {
        snap.carPatch = hasVisibleModel(snap.page)
          ? goodCarPatch(visualScope, front.clientWidth, here, modelStamp) : undefined;
      }
      // Re-warm the exact bitmap this slide will display; the idle layer may
      // have moved on to another capture since this one was cached.
      if (snap.image) warmSnapshot(snap.image);
      window.clearTimeout(pendingTimer);
      pendingTimer = window.setTimeout(() => { pending.current = undefined; }, 1000);
    }

    function capture(event: MouseEvent) {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>('a[href^="#/"]');
      if (!link || link.target || link.hasAttribute('download')) return;
      prepare(link.hash, link.hasAttribute('data-page-back'));
    }

    function programmatic(event: Event) {
      if (event instanceof CustomEvent && typeof event.detail?.path === 'string') prepare('#' + event.detail.path, event.detail.back);
    }

    function historyBack(event: PopStateEvent) {
      // Android's system back can traverse history without activating the page's link.
      if (enabled && event.state?.idx < index && pending.current?.to !== location.hash) prepare(location.hash, true);
    }

    function begin(touch?: TouchOrigin) {
      if (drag || settling) return;
      if (automatic) reset();
      const link = visibleBackLink(root);
      const href = link?.getAttribute('href');
      if (link && href) drag = { touch, dx: 0, width: front.clientWidth, active: false, link, href, peak: 0, speed: 0, movedAt: performance.now() };
      return drag;
    }

    function start(event: TouchEvent) {
      if (event.touches.length !== 1) { if (drag?.touch) reset(); return; }
      const point = event.touches[0];
      const bounds = root.getBoundingClientRect();
      // WKWebView may receive the whole touch without UIKit recognizing a pan.
      // Track that case too, handing off as soon as the native recognizer begins.
      const leftEdge = point.clientX - bounds.left < 32;
      if ((leftEdge && platform !== 'ios') || bounds.right - point.clientX < 32) return;
      let target = event.target;
      if (automatic) {
        // Hit-test the settled page, not a control passing under the finger during the transition.
        reset();
        target = document.elementFromPoint(point.clientX, point.clientY);
      }
      if (!(target instanceof Element) || target.closest(leftEdge ? protectedControls : excluded)) return;
      begin({ id: point.identifier, x: point.clientX, y: point.clientY });
    }

    function canReturn(gesture: Drag) {
      return visibleBackLink(root) === gesture.link && gesture.link.getAttribute('href') === gesture.href;
    }

    function update(gesture: Drag, dx: number) {
      if (!gesture.active) {
        if (!canReturn(gesture)) { reset(); return; }
        gesture.active = true;
        const saved = layers.at(-1);
        if (!reduced.matches && saved?.from === gesture.href) {
          // The native bar cannot appear until the gesture commits. Exclude the
          // bar pixels from the returning preview too, otherwise the static
          // clone reveals them one icon at a time as the child slides away,
          // which reads as a bottom-tab blink compared with tapping Back.
          mount(saved, true);
        }
        if (!reduced.matches) root.classList.add('swipe-back-previewing');
      }
      const distance = Math.max(0, Math.min(dx, gesture.width));
      if (distance !== gesture.dx) {
        const now = performance.now();
        gesture.speed = (distance - gesture.dx) / Math.max(1, now - gesture.movedAt);
        gesture.movedAt = now;
        gesture.peak = Math.max(gesture.peak, distance);
        gesture.dx = distance;
      }
      if (reduced.matches) return;
      tracking = true;
      front.style.transform = translate(preview ? distance : Math.min(distance * .27, 56));
      if (preview) {
        preview.style.transform = translate((distance - gesture.width) * parallax);
        if (platform === 'ios') {
          const layer = dim ?? createDim(false);
          layer.style.opacity = String(parentDim * (1 - Math.min(1, distance / gesture.width)));
        }
      }
    }

    function move(event: TouchEvent) {
      const gesture = drag, origin = gesture?.touch;
      if (!gesture || !origin) return;
      if (event.touches.length !== 1 || modalOpen()) { reset(); return; }
      const point = event.touches[0];
      if (point.identifier !== origin.id) return;
      const dx = point.clientX - origin.x, dy = Math.abs(point.clientY - origin.y);
      if (!gesture.active) {
        if (Math.max(Math.abs(dx), dy) < 12) return;
        if (dx < dy * 1.5 || dx < 12 || !event.cancelable || !canReturn(gesture)) { reset(); return; }
      }
      if (event.cancelable) event.preventDefault();
      update(gesture, dx);
    }

    function complete(ended: Drag, shouldReturn: boolean) {
      drag = undefined;
      const commit = shouldReturn && canReturn(ended);
      if (!preview) { reset(); if (commit) ended.link.click(); return; }
      settling = true;
      if (commit) {
        const target = mainTabOrder.indexOf(ended.href);
        if (target >= 0) showIosTabBarNow(target);
      }
      transition(front, preview, ended.width, ended.dx / ended.width, commit ? 1 : 0, () => {
        if (!commit || !canReturn(ended)) { reset(); return; }
        resetTimer = window.setTimeout(reset, 500);
        ended.link.click();
      }, ended.speed);
    }

    function finish(event: TouchEvent) {
      const ended = drag, origin = ended?.touch;
      if (!ended || !origin) return;
      const point = Array.from(event.changedTouches).find(touch => touch.identifier === origin.id);
      const dx = point ? point.clientX - origin.x : 0;
      if (ended.active && point && event.type === 'touchend') update(ended, dx);
      const speed = performance.now() - ended.movedAt < 100 ? ended.speed : 0;
      const reversing = speed < -.18 && ended.peak - dx >= 6;
      const farEnough = dx >= Math.min(112, ended.width * .28) || (dx >= 76 && speed > .65);
      complete(ended, event.type === 'touchend' && !!point && ended.active
        && !reversing && farEnough && dx >= Math.abs(point.clientY - origin.y) * 1.5);
    }

    function nativeEdge(event: Event) {
      if (!('edgePhase' in event) || !('distance' in event)
        || typeof event.distance !== 'number' || !Number.isFinite(event.distance)) return;
      if (event.edgePhase === 'began') {
        if ('originX' in event && 'originY' in event && typeof event.originX === 'number' && typeof event.originY === 'number') {
          const viewport = window.visualViewport;
          const x = event.originX * (viewport?.width ?? window.innerWidth) + (viewport?.offsetLeft ?? 0);
          const y = event.originY * (viewport?.height ?? window.innerHeight) + (viewport?.offsetTop ?? 0);
          if (document.elementFromPoint(x, y)?.closest(protectedControls)) return;
        }
        if (drag?.touch) {
          drag.touch = undefined;
          update(drag, event.distance);
        } else {
          const gesture = begin();
          if (gesture) update(gesture, event.distance);
        }
      } else if (drag && !drag.touch) {
        if (event.edgePhase === 'moved') update(drag, event.distance);
        if (event.edgePhase === 'committed' || event.edgePhase === 'cancelled') {
          if (event.edgePhase === 'committed') update(drag, event.distance);
          complete(drag, event.edgePhase === 'committed');
        }
      }
    }

    const onVisibilityChange = () => { if (document.hidden) reset(); };
    root.addEventListener('click', capture, true);
    window.addEventListener(pageNavigationEvent, programmatic);
    if (native) window.addEventListener('popstate', historyBack, true);
    const observer = enabled || automatic ? new MutationObserver(() => { if ((drag || settling || automatic) && modalOpen()) reset(); }) : undefined;
    observer?.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    if (enabled) {
      if (platform === 'ios') window.addEventListener('leapmore:edgeback', nativeEdge);
      // During entry the new viewport may still be offscreen, but its parent can already accept a swipe.
      root.addEventListener('touchstart', start, { passive: true });
      root.addEventListener('touchmove', move, { passive: false });
      root.addEventListener('touchend', finish, { passive: true });
      root.addEventListener('touchcancel', finish, { passive: true });
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    reduced.addEventListener('change', reset);
    window.addEventListener('resize', reset);
    root.addEventListener('touchstart', markActivity, { passive: true });
    front.addEventListener('scroll', markActivity, { passive: true });
    return () => {
      reset();
      window.clearTimeout(pendingTimer);
      observer?.disconnect();
      root.removeEventListener('click', capture, true);
      window.removeEventListener(pageNavigationEvent, programmatic);
      window.removeEventListener('popstate', historyBack, true);
      root.removeEventListener('touchstart', start);
      root.removeEventListener('touchmove', move);
      root.removeEventListener('touchend', finish);
      root.removeEventListener('touchcancel', finish);
      window.removeEventListener('leapmore:edgeback', nativeEdge);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reduced.removeEventListener('change', reset);
      window.removeEventListener('resize', reset);
      root.removeEventListener('touchstart', markActivity);
      front.removeEventListener('scroll', markActivity);
    };
  }, [screen, view, route, scope, enabled, visualScope]);
}
