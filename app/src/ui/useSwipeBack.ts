import { Capacitor } from '@capacitor/core';
import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { pageNavigationEvent } from './pageNavigation';
import { capturePage, releaseSnapshot } from './pageSnapshot';
import { iosSwipeTiming, motionTiming } from './iosMotion';
import { probeEvent } from './perfProbe';
import { nativeTransitionAvailable, nativeCapture, nativeSlide, nativeFinish, nativeCancel, onNativeBack, listenNativeDiag } from './nativeTransition';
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

type Snapshot = ReturnType<typeof capturePage> & { from: string; to: string; scope: string; back: boolean; settled?: boolean };
type TouchOrigin = { id: number; x: number; y: number };
type Drag = {
  touch?: TouchOrigin; dx: number; width: number; active: boolean; link: HTMLAnchorElement; href: string;
  peak: number; movedAt: number; speed: number;
};
const translate = (x: number) => `translateX(${x}px)`;
const round = (n: number) => Math.round(n * 100) / 100;
const stackLimit = 2;

export function useSwipeBack(screen: RefObject<HTMLDivElement>, view: RefObject<HTMLDivElement>, route: string, scope: string, enabled: boolean) {
  const stack = useRef<Snapshot[]>([]);
  const pending = useRef<Snapshot>();
  useLayoutEffect(() => {
    if (!screen.current || !view.current) return;
    const root = screen.current, front = view.current;
    const here = '#' + route;
    const platform = Capacitor.getPlatform();
    const ios = platform === 'ios';
    const android = platform === 'android' || platform === 'openharmony', native = platform === 'ios' || android;
    const parallax = android ? .09 : .16;
    const index = window.history.state?.idx;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    // Only commit the snapshot once the router actually reaches its destination.
    const arrival = pending.current?.to === here && pending.current.scope === scope ? pending.current : undefined;
    pending.current = undefined;
    const layers = stack.current;
    const clearStack = () => { while (layers.length) releaseSnapshot(layers.pop()!.page); };
    const previous = layers.at(-1);
    const returning = ios && previous?.scope === scope && previous.from === here ? previous : undefined;
    if (!enabled || layers.at(-1)?.scope !== scope) clearStack();
    if (enabled && arrival && !arrival.back) {
      layers.push(arrival);
      if (layers.length > stackLimit) releaseSnapshot(layers.shift()!.page);
    } else if (layers.at(-1)?.from === here) releaseSnapshot(layers.pop()!.page);
    if (layers.at(-1)?.to !== here) clearStack();
    sweepDetached();
    probeEvent('stack', { route: here, enabled, arrival: arrival ? `${arrival.from}>${arrival.to}` : '', back: !!arrival?.back, depth: layers.length });

    let drag: Drag | undefined;
    let settling = false;
    let preview: HTMLElement | undefined;
    let underlay: HTMLElement | undefined;
    let paintFrame = 0;
    let automatic = false;
    let tracking = false;
    let animations: Animation[] = [];
    let resetTimer: number | undefined;
    let pendingTimer: number | undefined;
    let nativeGestureLink: HTMLAnchorElement | undefined;
    let nativeGestureHref: string | undefined;
    const gateTransition = (active: boolean) => {
      document.documentElement.classList.toggle('ios-transitioning', active);
      window.dispatchEvent(new CustomEvent('leapmore:transition', { detail: { active } }));
    };
    function sweepDetached() {
      root.querySelectorAll<HTMLElement>('.swipe-back-snapshot.page-handoff').forEach(node => {
        if (node !== preview && node !== underlay && !layers.some(item => item.page === node))
          releaseSnapshot(node);
      });
    }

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
      cancelAnimationFrame(paintFrame);
      // Snapshots kept in the navigation stack are reused for edge-swipe back;
      // only release ones that are not cached there.
      if (underlay) {
        if (!layers.some(item => item.page === underlay)) releaseSnapshot(underlay);
        else underlay.remove();
        // A cached underlay is re-attached on the next return. Leaving
        // .page-handoff on it makes VehicleSurfaces.position() skip geometry
        // updates forever, so the 3D car returns squashed or mis-sized.
        underlay.classList.remove('page-handoff', 'page-leaving');
        underlay = undefined;
      }
      if (preview) {
        if (!layers.some(item => item.page === preview)) releaseSnapshot(preview);
        else preview.remove();
        preview.classList.remove('page-handoff', 'page-leaving');
        preview.style.removeProperty('transform');
        preview = undefined;
      }
      if (tracking) front.style.removeProperty('transform');
      tracking = false;
      root.classList.remove('swipe-back-previewing', 'page-entering', 'page-staging');
      sweepDetached();
      gateTransition(false);
    }

    function attach(saved: Snapshot) {
      saved.page.classList.remove('page-handoff', 'page-leaving');
      root.append(saved.page);
      saved.page.querySelector<HTMLElement>('.app-view')?.scrollTo(0, saved.scrollTop);
      for (const { name, left, top } of saved.scrolls)
        saved.page.querySelector<HTMLElement>(`[data-snapshot-scroll="${name}"]`)?.scrollTo(left, top);
      return saved.page;
    }

    function afterPaint(action: () => void) {
      // Cancel any unfinished double-rAF chain: a stale callback firing after
      // the effect was torn down could start an orphan animation or re-add a
      // handoff class to a cached snapshot.
      cancelAnimationFrame(paintFrame);
      paintFrame = requestAnimationFrame(() => { paintFrame = requestAnimationFrame(action); });
    }

    // Progress 0 shows the child, 1 shows its parent. Both layers travel on the same clock.
    function transition(child: HTMLElement, parent: HTMLElement, width: number, from: number, to: number, done: () => void, speed = 0) {
      const fade = automatic && android;
      const childFrame = (p: number) => ({ transform: translate(width * p * (fade ? .16 : 1)), opacity: fade ? 1 - p : 1 });
      const parentFrame = (p: number) => ({ transform: translate(width * (p - 1) * parallax) });
      const remaining = Math.abs(to - from);
      const travel = automatic ? motionTiming('page', android ? 230 : 340, 'cubic-bezier(.22,.72,.22,1)')
        : ios ? iosSwipeTiming(width * remaining, width, speed)
        : { duration: 115 + 135 * remaining, easing: 'cubic-bezier(.22,.8,.3,1)' };
      const timing: KeyframeAnimationOptions = { ...travel, fill: 'both' };
      const started = performance.now();
      const finishProbe = (native: boolean) => probeEvent('transition-end', {
        expectedMs: Math.round(travel.duration || 0),
        actualMs: Math.round(performance.now() - started), native,
      });
      const runWaapi = () => {
        const main = child.animate([childFrame(from), childFrame(to)], timing);
        animations = [main];
        // The live front view holds the resident WebGL iframe. Translating it on
        // every slide forces WKWebView to recomposite the 3D layer for the whole
        // 320ms and makes the slide stutter. Keep the parallax only for inert
        // 2D snapshots; on a plain Back the home page simply stays put.
        if (parent !== front) animations.push(parent.animate([parentFrame(from), parentFrame(to)], timing));
        main.onfinish = () => { finishProbe(false); done(); };
      };
      gateTransition(true);
      if (automatic && ios && nativeTransitionAvailable()) {
        // True iOS hierarchy push/pop on a single WKWebView:
        //   enter: bitmap of the NEW page slides in from +width over the still old page.
        //   back:  bitmap of the CURRENT page slides out to +width over the still parent.
        // The live WKWebView never moves; only one native bitmap animates.
        const direction: 'enter' | 'back' = arrival?.back ? 'back' : 'enter';
        // Back requires an inert parent snapshot underneath; without one the
        // left edge would reveal the departing page itself.
        if (direction === 'back' && parent === front) {
          runWaapi();
          probeEvent('transition', { mode: 'auto', ios, android,
            duration: Math.round(travel.duration || 0), from: round(from), to: round(to), parallax });
          return;
        }
        const captureSource = child;
        const revealLayer = parent;
        const restore = () => {
          captureSource.style.removeProperty('z-index');
          captureSource.style.removeProperty('visibility');
          captureSource.style.removeProperty('opacity');
          captureSource.style.removeProperty('transform');
          revealLayer.style.removeProperty('z-index');
          revealLayer.style.removeProperty('transform');
          if (captureSource !== front) captureSource.classList.remove('page-handoff');
        };
        const runNative = async () => {
          captureSource.style.removeProperty('transform');
          captureSource.style.removeProperty('visibility');
          captureSource.style.zIndex = '20';
          if (captureSource !== front) captureSource.classList.add('page-handoff');
          revealLayer.style.removeProperty('transform');
          revealLayer.style.zIndex = '10';
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          let shot: { ok?: boolean };
          try { shot = await nativeCapture(); } catch { restore(); return false; }
          if (!shot.ok) { restore(); return false; }
          probeEvent('native-capture', { direction });
          // Hide the foreground DOM so the native bitmap is the only moving
          // layer and the still parent shows underneath it.
          captureSource.style.visibility = 'hidden';
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          let moved: { ok?: boolean };
          try { moved = await nativeSlide(direction, (travel.duration || 320) / 1000); }
          catch { moved = { ok: false }; }
          probeEvent('native-slide', { direction, ok: moved.ok === true });
          if (moved.ok === true) restore();
          return moved.ok === true;
        };
        runNative().then(ok => {
          if (ok) { finishProbe(true); done(); }
          else { restore(); runWaapi(); }
        });
        probeEvent('transition', { mode: 'auto-native', ios, android,
          duration: Math.round(travel.duration || 0), from: round(from), to: round(to), parallax });
        return;
      }
      runWaapi();
      probeEvent('transition', { mode: automatic ? 'auto' : 'gesture', ios, android,
        duration: Math.round(travel.duration || 0), from: round(from), to: round(to), parallax });
    }

    if (native && arrival && (arrival.back || enabled) && !document.documentElement.dataset.androidPage && !reduced.matches && !modalOpen()) {
      automatic = true;
      const page = preview = attach(arrival);
      if (arrival.settled) {
        // The gesture already travelled the whole distance. Keep its opaque
        // last frame through the router commit and the first live WebKit paint.
        page.classList.add('page-handoff');
        afterPaint(() => { reset(); nativeFinish(); });
      } else if (arrival.back) {
        page.classList.add('page-leaving');
        // While the home renderer resumes behind the departing page, slide
        // the same car and system bar the user saw on the way in.
        if (returning?.page.querySelector('.model-preview, canvas.imported-model, .ios-bar-preview')) {
          underlay = attach(returning);
          underlay.classList.add('page-handoff');
        }
        const leave = () => transition(page, underlay ?? front, front.clientWidth, 0, 1, () => {
          if (!underlay) { reset(); return; }
          // The leaving page is already offscreen. Remove it and the still
          // covering home in one paint so WKWebView never composites a
          // half-torn-down layer tree at the end of a Back slide.
          afterPaint(reset);
        });
        // Pay the cost of restoring the parent before starting the clock.
        if (ios) afterPaint(leave);
        else leave();
      } else {
        const enter = () => {
          root.classList.remove('page-staging');
          root.classList.add('page-entering');
          transition(front, page, front.clientWidth, 1, 0, reset);
        };
        if (ios) {
          // WebKit skips the scroll tiles of a page first painted completely
          // offscreen. Paint it in place under the old page before sliding it.
          root.classList.add('page-staging');
          afterPaint(enter);
        } else enter();
      }
    }

    function prepare(to: string, back: boolean) {
      if (to === here || !to.startsWith('#/') || reduced.matches || settling || modalOpen() || (back && !native)) return;
      if (automatic || drag) reset();
      // The WebView captures the outgoing child on Back. Only the parent
      // snapshot from a forward navigation is useful for a future live drag.
      if (back && android && typeof document.startViewTransition === 'function') return;
      // Refresh the 3D still before cloning so the snapshot always carries the car.
      window.dispatchEvent(new CustomEvent('leapmore:preview-now'));
      // Clones are inert, so previews never start another model, map or data request.
      pending.current = { ...capturePage(root, front, 'swipe-back-snapshot'), from: here, to, scope, back };
      window.clearTimeout(pendingTimer);
      pendingTimer = window.setTimeout(() => { if (pending.current) releaseSnapshot(pending.current.page); pending.current = undefined; }, 1000);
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
      if (automatic && !touch) reset();
      const link = visibleBackLink(root);
      const href = link?.getAttribute('href');
      if (link && href) drag = { touch, dx: 0, width: front.clientWidth, active: false, link, href, peak: 0, speed: 0, movedAt: performance.now() };
      return drag;
    }

    function start(event: TouchEvent) {
      if (nativeGestureLink) return;
      if (event.touches.length !== 1) { if (drag?.touch) reset(); return; }
      const point = event.touches[0];
      const bounds = root.getBoundingClientRect();
      // WKWebView may receive the whole touch without UIKit recognizing a pan.
      // Track that case too, handing off as soon as the native recognizer begins.
      const leftEdge = point.clientX - bounds.left < 32;
      if ((leftEdge && platform !== 'ios') || bounds.right - point.clientX < 32) return;
      let target = event.target;
      if (automatic && !root.classList.contains('page-staging')) {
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
        // A tap during first paint must not uncover an empty viewport. A
        // deliberate horizontal swipe can still take over immediately.
        if (automatic) { reset(); drag = gesture; }
        gesture.active = true;
        const saved = layers.at(-1);
        if (!reduced.matches && saved?.from === gesture.href) {
          preview = attach(saved);
        }
        if (!reduced.matches) root.classList.add('swipe-back-previewing');
        // Gate the live 3D iframe for the whole drag, not only the release
        // animation. A touchmove that translates the WebGL layer every frame
        // makes the return drag stutter; the 2D poster covers it instead.
        // reset() closes the gate on commit, cancel and cleanup.
        if (!reduced.matches && preview) gateTransition(true);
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
      if (preview) preview.style.transform = translate((distance - gesture.width) * parallax);
    }

    function move(event: TouchEvent) {
      if (nativeGestureLink) { if (event.cancelable) event.preventDefault(); return; }
      const gesture = drag, origin = gesture?.touch;
      if (!gesture || !origin) return;
      if (event.touches.length !== 1 || modalOpen()) { reset(); return; }
      const point = event.touches[0];
      if (point.identifier !== origin.id) return;
      const dx = point.clientX - origin.x, dy = Math.abs(point.clientY - origin.y);
      if (!gesture.active) {
        if (Math.max(Math.abs(dx), dy) < 12) return;
        if (dx < dy * 1.5 || dx < 12 || !event.cancelable || !canReturn(gesture)) { drag = undefined; return; }
      }
      if (event.cancelable) event.preventDefault();
      update(gesture, dx);
    }

    function complete(ended: Drag, shouldReturn: boolean, releaseSpeed?: number) {
      drag = undefined;
      const commit = shouldReturn && canReturn(ended);
      if (!preview) { reset(); if (commit) ended.link.click(); return; }
      settling = true;
      const speed = releaseSpeed ?? (performance.now() - ended.movedAt < 100 ? ended.speed : 0);
      transition(front, preview, ended.width, ended.dx / ended.width, commit ? 1 : 0, () => {
        if (!commit || !canReturn(ended)) { reset(); return; }
        const saved = layers.at(-1);
        if (ios && saved && saved.page === preview && saved.from === ended.href) {
          pending.current = { ...saved, to: ended.href, back: true, settled: true };
        }
        resetTimer = window.setTimeout(() => { if (pending.current) releaseSnapshot(pending.current.page); pending.current = undefined; reset(); }, 500);
        ended.link.click();
      }, commit ? speed : -speed);
    }

    function finish(event: TouchEvent) {
      if (nativeGestureLink) return;
      const ended = drag, origin = ended?.touch;
      if (!ended || !origin) return;
      if (!ended.active) { drag = undefined; return; }
      const point = Array.from(event.changedTouches).find(touch => touch.identifier === origin.id);
      const dx = point ? point.clientX - origin.x : 0;
      if (point && event.type === 'touchend') update(ended, dx);
      const speed = performance.now() - ended.movedAt < 100 ? ended.speed : 0;
      const reversing = speed < -.18 && ended.peak - dx >= 6;
      const farEnough = dx >= Math.min(112, ended.width * .28) || (dx >= 76 && speed > .65);
      complete(ended, event.type === 'touchend' && !!point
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
          const speed = 'velocity' in event && typeof event.velocity === 'number' && Number.isFinite(event.velocity)
            ? event.velocity : undefined;
          complete(drag, event.edgePhase === 'committed', speed);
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
    const offNativeBack = onNativeBack(phase => {
      if (phase === 'began') {
        // UIKit owns this drag. Keep an inert parent snapshot underneath and
        // gate the resident 3D layer until the native overlay is removed.
        reset();
        const link = visibleBackLink(root), href = link?.getAttribute('href');
        const saved = layers.at(-1);
        if (!link || !href || !saved || saved.from !== href || reduced.matches) {
          nativeCancel();
          return;
        }
        preview = attach(saved);
        nativeGestureLink = link;
        nativeGestureHref = href;
        root.classList.add('swipe-back-previewing');
        gateTransition(true);
      } else if (phase === 'committed') {
        const link = nativeGestureLink, href = nativeGestureHref;
        nativeGestureLink = nativeGestureHref = undefined;
        if (!link || !href) { reset(); nativeFinish(); return; }
        const saved = layers.at(-1);
        if (saved && saved.page === preview && saved.from === href) {
          pending.current = { ...saved, to: href, back: true, settled: true };
        }
        // Keep the parent snapshot visible until the home route paints; the
        // settled arrival branch resets it and releases the native bitmap.
        link.click();
      } else {
        nativeGestureLink = nativeGestureHref = undefined;
        reset();
        nativeFinish();
      }
    });
    const offDiag = listenNativeDiag();
    document.addEventListener('visibilitychange', onVisibilityChange);
    reduced.addEventListener('change', reset);
    window.addEventListener('resize', reset);
    return () => {
      reset();
      offNativeBack();
      offDiag();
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
    };
  }, [screen, view, route, scope, enabled]);
}
