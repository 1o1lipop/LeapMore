import { Capacitor } from '@capacitor/core';
import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { pageNavigationEvent } from './pageNavigation';
import { applyNativeSnapshot, capturePage } from './pageSnapshot';
import { captureIosNativeSnapshot, iosTabBarReady, iosTabBarSnapshotState } from './useIosGlassNavigation';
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
  image?: string; onImage?: (image: string) => void;
};
type TouchOrigin = { id: number; x: number; y: number };
type Drag = {
  touch?: TouchOrigin; dx: number; width: number; active: boolean; link: HTMLAnchorElement; href: string;
  peak: number; movedAt: number; speed: number;
};
const translate = (x: number) => `translateX(${x}px)`;
const stackLimit = 4;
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

// Decode the native bitmap at idle and hand the transition a ready blob URL.
// Encoding a full-screen JPEG on the main thread at tap time stalled the
// compositor for the first ~0.2s of the slide, so the push read as a flash.
async function readySwipeImage(data: string) {
  try {
    const url = URL.createObjectURL(await (await fetch(data)).blob());
    const probe = new Image();
    probe.src = url;
    await probe.decode().catch(() => {});
    return url;
  } catch {
    return data;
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
    entries: new Map<string, { url: string; ready: boolean }>(),
    urls: new Set<string>(),
  });
  const imageReferenced = (url: string) => showingImage.current === url || pending.current?.image === url ||
    stack.current.some(snapshot => snapshot.image === url) ||
    Array.from(images.current.entries.values()).some(entry => entry.url === url);
  const pruneImages = () => {
    const store = images.current;
    for (const url of Array.from(store.urls)) {
      if (imageReferenced(url)) continue;
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      store.urls.delete(url);
    }
  };
  const cacheImage = (key: string, url: string, ready: boolean) => {
    const store = images.current;
    const previous = store.entries.get(key);
    if (previous?.url === url) { previous.ready = ready; return; }
    store.entries.delete(key);
    store.entries.set(key, { url, ready });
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
    for (const url of store.urls) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    store.urls.clear();
    store.entries.clear();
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
    let request: Promise<string | undefined> | undefined;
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
        if (document.hidden || modalOpen() || busy() || performance.now() - lastActivity < 350) {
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
          request = captureIosNativeSnapshot().then(async data => data ? readySwipeImage(data) : undefined).catch(() => undefined);
        }
        const current = request;
        void current.then(url => {
          request = undefined;
          if (queued === key) queued = undefined;
          if (!url) {
            if (!cancelled && failures < 2 && keyAt() === key) {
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
          cacheImage(key, url, ready);
        });
      };
      timer = window.setTimeout(attempt, delay);
    }
    const observer = new MutationObserver(() => {
      if (cancelled || reduced.matches) return;
      if (snapshotReady()) queue(180, true);
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-model-status', 'data-nav-concealed'] });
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
      queued = undefined;
      observer.disconnect();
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
    const parallax = android ? .09 : .30;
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
      if (tracking) front.style.removeProperty('transform');
      if (dim) {
        dim.remove();
        dim = undefined;
      }
      tracking = false;
      showingImage.current = undefined;
      root.classList.remove('swipe-back-previewing', 'page-entering');
      pruneImages();
    }

    function mount(saved: Snapshot) {
      preview = saved.page;
      showingImage.current = saved.image;
      root.append(preview);
      if (saved.image) applyNativeSnapshot(preview, saved.image);
      else saved.onImage = image => {
        if (preview?.parentElement === root) {
          showingImage.current = image;
          applyNativeSnapshot(preview, image);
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
    function transition(child: HTMLElement, parent: HTMLElement, width: number, from: number, to: number, done: () => void, velocity = 0) {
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
      animations = [main, parent.animate([parentFrame(from), parentFrame(to)], timing)];
      if (ios) {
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
      const page = mount(arrival);
      if (arrival.back) {
        page.classList.add('page-leaving');
        transition(page, front, front.clientWidth, 0, 1, reset);
      } else {
        root.classList.add('page-entering');
        transition(front, page, front.clientWidth, 1, 0, reset);
      }
    }

    function prepare(to: string, back: boolean) {
      if (to === here || !to.startsWith('#/') || reduced.matches || settling || modalOpen() || (back && !native)) return;
      if (automatic || drag) reset();
      // Clones are inert, so previews never start another model, map or data request.
      const snap: Snapshot = { ...capturePage(root, front, 'swipe-back-snapshot'), from: here, to, scope, back };
      pending.current = snap;
      // Reuse the idle snapshot; requesting one from the native side here
      // competes with the transition's first frames on the main thread.
      const cached = images.current.entries.get(swipeImageKey(visualScope));
      if (cached) snap.image = cached.url;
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
          mount(saved);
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
