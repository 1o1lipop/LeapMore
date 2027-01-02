import { Capacitor } from '@capacitor/core';
import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { Location } from 'react-router-dom';
import { visibleBackLink } from './useSwipeBack';
import { hideIosTabBarNow, showIosTabBarNow } from './useIosGlassNavigation';
import './pageTransition.css';

export type PageEntry = { key: string; location: Location; idx: number };
export type PageLayer = { entry: PageEntry; active: boolean; exiting: boolean };

type State = { stack: PageEntry[]; exiting?: PageEntry; transition: 'push' | 'pop' | 'none'; serial: number };

const ios = () => Capacitor.getPlatform() === 'ios';
const translate = (x: number) => `translateX(${x}px)`;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const modalOpen = () => !!document.querySelector('dialog[open]');
const protectedControls = 'input, select, textarea, dialog, [role="slider"], [contenteditable], [data-no-swipe-back], .amap-view, .sample-timeline, .energy-plot, .model-orbit, .paint-picker, .wrap-editor, .trip-metrics-handle';
const excluded = `a, button:not(.location-favorites button), label, [role="button"], ${protectedControls}`;
const mainTabs = new Set(['#/home', '#/records', '#/energy', '#/mine']);
const mainTabOrder = ['#/home', '#/records', '#/energy', '#/mine'];
const curve = 'cubic-bezier(.25,0,.45,1)';

function historyIndex() {
  const state = window.history.state as { idx?: number } | null;
  return typeof state?.idx === 'number' ? state.idx : 0;
}

// History depth (idx) plus location key define the exact stack of live pages.
// PUSH appends, POP truncates, REPLACE swaps the top, and forward navigation to
// a known key truncates back to it - all with one rule.
function reconcile(prev: PageEntry[], location: Location): PageEntry[] {
  const idx = historyIndex();
  const known = prev.findIndex(entry => entry.key === location.key);
  if (known >= 0) return prev.slice(0, known + 1);
  return [...prev.filter(entry => entry.idx < idx), { key: location.key, location, idx }];
}

function dimLayer(root: HTMLElement) {
  let dim = root.querySelector<HTMLElement>(':scope > .page-transition-dim');
  if (!dim) {
    dim = document.createElement('div');
    dim.className = 'page-transition-dim';
    dim.setAttribute('aria-hidden', 'true');
    root.append(dim);
  }
  return dim;
}

export function usePageLayers(location: Location, gestures: boolean, screen: RefObject<HTMLDivElement>) {
  const [state, setState] = useState<State>(() => ({
    stack: [{ key: location.key, location, idx: historyIndex() }],
    transition: 'none', serial: 0,
  }));

  // Reconcile during render so the new real layer is committed in the same
  // frame as the router update - never a frame of stale page first.
  if (state.stack.at(-1)?.key !== location.key) {
    const stack = reconcile(state.stack, location);
    const pop = stack.length < state.stack.length;
    setState({
      stack,
      exiting: pop ? state.stack.at(-1) : undefined,
      transition: stack.length > state.stack.length ? 'push' : pop ? 'pop' : 'none',
      serial: state.serial + 1,
    });
  }

  const skipPop = useRef(false);

  // Automatic push/pop: only the top real layer translates. WKWebView stalls
  // when multiple layers animate transforms simultaneously, and the 3D iframe
  // is an independent native layer that cannot be scaled or captured as a live
  // bitmap; keeping the underlay and parent layers completely still is both
  // the native behaviour on iOS and the only reliable compositor path.
  useLayoutEffect(() => {
    const root = screen.current;
    if (!root || state.transition === 'none') return;
    const key = state.transition === 'push' ? state.stack.at(-1)?.key : state.exiting?.key;
    const layer = key ? root.querySelector<HTMLElement>(`:scope > .ios-page[data-entry-key="${CSS.escape(key)}"]`) : undefined;
    const finish = () => {
      root.classList.remove('page-entering', 'page-leaving');
      root.querySelector<HTMLElement>(':scope > .page-transition-dim')?.remove();
      layer?.classList.remove('ios-page-animating');
      if (state.transition === 'pop') {
        setState(current => current.exiting?.key === key ? { ...current, exiting: undefined, transition: 'none' } : current);
      }
    };
    // An interactive swipe already carried this layer off-screen; let the
    // router's pop simply remove it without replaying the slide.
    if (state.transition === 'pop' && skipPop.current) { skipPop.current = false; finish(); return; }
    if (!layer || reduced()) { finish(); return; }
    const width = root.clientWidth;
    root.classList.add(state.transition === 'push' ? 'page-entering' : 'page-leaving');
    layer.classList.add('ios-page-animating');
    // Hide the UIKit tab bar in this same layout commit when pushing off a tab
    // page, so it never floats over the incoming slide for a frame.
    if (state.transition === 'push' && mainTabs.has('#' + state.stack.at(-2)?.location.pathname.slice(1)) &&
      !mainTabs.has('#' + state.stack.at(-1)?.location.pathname.slice(1))) hideIosTabBarNow();
    const anim = layer.animate(
      [{ transform: translate(state.transition === 'push' ? width : 0) }, { transform: translate(state.transition === 'push' ? 0 : width) }],
      { duration: ios() ? 240 : 230, easing: curve, fill: 'both' },
    );
    anim.onfinish = () => { anim.cancel(); finish(); };
    return () => {
      anim.cancel();
      root.classList.remove('page-entering', 'page-leaving');
      layer.classList.remove('ios-page-animating');
      if (state.transition === 'pop') {
        setState(current => current.exiting?.key === key ? { ...current, exiting: undefined, transition: 'none' } : current);
      }
    };
  }, [screen, state.serial]);

  // Interactive swipe-back drags the actual top layer; the real page beneath
  // is revealed pixel for pixel, with no snapshot or DOM clone involved.
  const dragging = useRef<{
    id?: number; x: number; y: number; dx: number; width: number; active: boolean;
    link: HTMLAnchorElement; href: string; peak: number; speed: number; at: number;
  }>();
  const animating = useRef<Animation[]>([]);
  const settle = useRef<number>();

  useLayoutEffect(() => {
    const root = screen.current;
    const activeKey = state.stack.at(-1)?.key;
    if (!root || !gestures || !activeKey) return;

    const activeLayer = () => root.querySelector<HTMLElement>(`:scope > .ios-page[data-entry-key="${CSS.escape(activeKey)}"][data-active="true"]`);
    const busy = () => root.classList.contains('page-entering') || root.classList.contains('page-leaving') || modalOpen();

    const clear = () => {
      animating.current.forEach(animation => animation.cancel());
      animating.current = [];
      window.clearTimeout(settle.current);
      const layer = activeLayer();
      if (layer) layer.style.removeProperty('transform');
      root.querySelector<HTMLElement>(':scope > .page-transition-dim')?.remove();
      root.classList.remove('swipe-back-previewing');
      dragging.current = undefined;
    };

    const begin = (touch?: { id: number; x: number; y: number }) => {
      if (dragging.current || busy()) return;
      animating.current.forEach(animation => animation.cancel());
      animating.current = [];
      const link = visibleBackLink(root);
      const href = link?.getAttribute('href');
      const layer = activeLayer();
      if (!link || !href || !layer) return;
      dragging.current = {
        id: touch?.id, x: touch?.x ?? 0, y: touch?.y ?? 0, dx: 0, width: layer.clientWidth,
        active: false, link, href, peak: 0, speed: 0, at: performance.now(),
      };
      return dragging.current;
    };

    const draw = (gesture: NonNullable<typeof dragging.current>, dx: number) => {
      const layer = activeLayer();
      if (!layer) { clear(); return; }
      if (!gesture.active) {
        if (visibleBackLink(root) !== gesture.link || gesture.link.getAttribute('href') !== gesture.href) { clear(); return; }
        gesture.active = true;
        root.classList.add('swipe-back-previewing');
      }
      const distance = Math.max(0, Math.min(dx, gesture.width));
      if (distance !== gesture.dx) {
        const now = performance.now();
        gesture.speed = (distance - gesture.dx) / Math.max(1, now - gesture.at);
        gesture.at = now;
        gesture.peak = Math.max(gesture.peak, distance);
        gesture.dx = distance;
      }
      if (reduced()) return;
      layer.style.transform = translate(distance);
      if (ios()) dimLayer(root).style.opacity = String(.09 * (1 - Math.min(1, distance / gesture.width)));
    };

    const finishGesture = (commit: boolean) => {
      const gesture = dragging.current;
      dragging.current = undefined;
      const layer = activeLayer();
      if (!gesture || !layer || !gesture.active) { clear(); return; }
      const valid = visibleBackLink(root) === gesture.link && gesture.link.getAttribute('href') === gesture.href;
      const doCommit = commit && valid;
      if (doCommit) {
        const target = mainTabOrder.indexOf(gesture.href);
        if (target >= 0) showIosTabBarNow(target);
      }
      root.classList.add('page-leaving');
      const animation = layer.animate(
        [{ transform: translate(gesture.dx) }, { transform: translate(doCommit ? gesture.width : 0) }],
        { duration: Math.round(Math.min(280, Math.max(190, 200 + 80 * Math.abs((doCommit ? 1 : 0) - gesture.dx / gesture.width)))),
          easing: doCommit ? curve : 'cubic-bezier(.32,.72,0,1)', fill: 'both' },
      );
      const dim = root.querySelector<HTMLElement>(':scope > .page-transition-dim');
      const dims = dim ? [dim.animate([{ opacity: getComputedStyle(dim).opacity }, { opacity: doCommit ? .09 : 0 }],
        { duration: 200, easing: 'ease-out', fill: 'both' })] : [];
      animating.current = [animation, ...dims];
      animation.onfinish = () => {
        root.classList.remove('page-leaving', 'swipe-back-previewing');
        if (doCommit) {
          // Keep the finished fill-forwards transform so the layer stays off
          // screen until the router pop unmounts it - cancelling here would
          // flash it back across the screen for one frame.
          animating.current = [];
          skipPop.current = true;
          settle.current = window.setTimeout(() => window.history.back(), 0);
        } else {
          animating.current.forEach(item => item.cancel());
          animating.current = [];
          layer.style.removeProperty('transform');
          dim?.remove();
        }
      };
    };

    const start = (event: TouchEvent) => {
      if (event.touches.length !== 1 || busy()) return;
      const point = event.touches[0];
      const bounds = root.getBoundingClientRect();
      const leftEdge = point.clientX - bounds.left < 32;
      if (!leftEdge) return;
      if (event.target instanceof Element && event.target.closest(excluded)) return;
      begin({ id: point.identifier, x: point.clientX, y: point.clientY });
    };
    const move = (event: TouchEvent) => {
      const gesture = dragging.current;
      const origin = gesture?.id === undefined ? undefined : { id: gesture.id, x: gesture.x, y: gesture.y };
      if (!gesture || !origin) return;
      if (event.touches.length !== 1 || modalOpen()) { clear(); return; }
      const point = event.touches[0];
      if (point.identifier !== origin.id) return;
      const dx = point.clientX - origin.x, dy = Math.abs(point.clientY - origin.y);
      if (!gesture.active) {
        if (Math.max(Math.abs(dx), dy) < 12 || dx < dy * 1.5 || dx < 12 || !event.cancelable) { clear(); return; }
      }
      if (event.cancelable) event.preventDefault();
      draw(gesture, dx);
    };
    const end = (event: TouchEvent) => {
      const gesture = dragging.current;
      if (!gesture || gesture.id === undefined) return;
      const point = Array.from(event.changedTouches).find(item => item.identifier === gesture.id);
      const dx = point ? point.clientX - gesture.x : 0;
      if (gesture.active && point && event.type === 'touchend') draw(gesture, dx);
      const speed = performance.now() - gesture.at < 100 ? gesture.speed : 0;
      const reversing = speed < -.18 && gesture.peak - dx >= 6;
      const farEnough = dx >= Math.min(112, gesture.width * .28) || (dx >= 76 && speed > .65);
      finishGesture(event.type === 'touchend' && !!point && gesture.active && !reversing && farEnough &&
        dx >= Math.abs((point.clientY - gesture.y)) * 1.5);
    };
    const nativeEdge = (event: Event) => {
      if (!('edgePhase' in event) || !('distance' in event) || typeof event.distance !== 'number') return;
      const phase = String(event.edgePhase);
      if (phase === 'began') {
        if ('originX' in event && 'originY' in event && typeof event.originX === 'number' && typeof event.originY === 'number') {
          const viewport = window.visualViewport;
          const x = event.originX * (viewport?.width ?? window.innerWidth) + (viewport?.offsetLeft ?? 0);
          const y = event.originY * (viewport?.height ?? window.innerHeight) + (viewport?.offsetTop ?? 0);
          if (document.elementFromPoint(x, y)?.closest(protectedControls)) return;
        }
        const gesture = dragging.current && dragging.current.id === undefined ? dragging.current : begin();
        if (gesture) draw(gesture, event.distance);
      } else if (dragging.current && dragging.current.id === undefined) {
        if (phase === 'moved') draw(dragging.current, event.distance);
        if (phase === 'committed' || phase === 'cancelled') {
          if (phase === 'committed') draw(dragging.current, event.distance);
          finishGesture(phase === 'committed');
        }
      }
    };
    const visibility = () => { if (document.hidden) clear(); };

    root.addEventListener('touchstart', start, { passive: true });
    root.addEventListener('touchmove', move, { passive: false });
    root.addEventListener('touchend', end, { passive: true });
    root.addEventListener('touchcancel', end, { passive: true });
    if (ios()) window.addEventListener('leapmore:edgeback', nativeEdge);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      clear();
      root.removeEventListener('touchstart', start);
      root.removeEventListener('touchmove', move);
      root.removeEventListener('touchend', end);
      root.removeEventListener('touchcancel', end);
      window.removeEventListener('leapmore:edgeback', nativeEdge);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [screen, gestures, state.stack.at(-1)?.key]);

  // Parent-page links map to the previous entry in the live stack. Turn them
  // into a real history pop so the top layer slides off to the right and the
  // actual parent page is revealed, instead of pushing a duplicate copy.
  useLayoutEffect(() => {
    const root = screen.current;
    if (!root || state.stack.length <= 1) return;
    const back = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      if (!event.target.closest('a[data-page-back][href^="#/"]')) return;
      event.preventDefault();
      event.stopPropagation();
      window.history.back();
    };
    root.addEventListener('click', back, true);
    return () => root.removeEventListener('click', back, true);
  }, [screen, state.stack.length]);

  const activeKey = state.stack.at(-1)?.key;
  const layers: PageLayer[] = [...state.stack.map(entry => ({ entry, active: entry.key === activeKey, exiting: false })),
    ...(state.exiting ? [{ entry: state.exiting, active: false, exiting: true }] : [])];
  return { layers, activeKey, depth: state.stack.length };
}
