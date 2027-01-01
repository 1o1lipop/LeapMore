import { useLayoutEffect, useRef } from 'react';
import type { MouseEvent, RefObject } from 'react';
import { isIosMotion, motionDuration, motionEasing } from './iosMotion';
import { GESTURE_LOCK_EVENT, gesturesLocked } from './gestureLock';
import { syncIosTabBarNow } from './useIosGlassNavigation';

const excluded = 'input, select, textarea, [contenteditable], [role="slider"], .amap-view, .sample-timeline, .energy-plot, .cc-sv, ' +
  '.cabin-switch, .cabin-level, .comfort-tool, .fan-bubble, [data-no-sheet-swipe]';

/** Evaluates a CSS cubic-bezier() timing function at linear progress u (0..1). */
function cubicBezierEase(spec: string): (u: number) => number {
  const n = spec.match(/-?\d*\.?\d+/g)?.map(Number) ?? [];
  if (n.length < 4) return u => u;
  const [x1, y1, x2, y2] = n;
  const ax = 3 * x1 - 3 * x2 + 1, bx = 3 * x2 - 6 * x1, cx = 3 * x1;
  const ay = 3 * y1 - 3 * y2 + 1, by = 3 * y2 - 6 * y1, cy = 3 * y1;
  const sx = (s: number) => ((ax * s + bx) * s + cx) * s;
  const sy = (s: number) => ((ay * s + by) * s + cy) * s;
  const dx = (s: number) => (3 * ax * s + 2 * bx) * s + cx;
  return (u: number) => {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    let s = u;
    for (let i = 0; i < 8; i++) {
      const x = sx(s) - u;
      if (Math.abs(x) < 1e-5) break;
      const d = dx(s);
      if (Math.abs(d) < 1e-6) break;
      s = Math.min(1, Math.max(0, s - x / d));
    }
    return sy(s);
  };
}

/** Smallest linear progress u whose eased progress reaches `value`. */
function easeTimeFor(ease: (u: number) => number, value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (ease(mid) < value) lo = mid; else hi = mid;
  }
  return hi;
}

export function useSheetSwipe(sheet: RefObject<HTMLElement>, close: (() => void) | undefined,
  dialog?: RefObject<HTMLDialogElement>) {
  const onClose = useRef(close);
  const suppressClick = useRef(false);
  const enabled = !!close;
  useLayoutEffect(() => { onClose.current = close; }, [close]);
  useLayoutEffect(() => {
    const panel = sheet.current;
    if (!panel || !enabled) return;
    // Once the panel has left the viewport, close the dialog in this same task
    // instead of waiting for React to unmount it after the router state change.
    // The scrim and the native iOS tab bar are tied to `dialog[open]`, so the
    // extra render/effect hop showed up on device as ~0.15–0.2s of a dimmed
    // page with a bare bottom after the sheet was already gone.
    const closeDialogNow = () => {
      const node = dialog?.current ?? panel.closest('dialog');
      try {
        if (node?.hasAttribute('open')) (node as HTMLDialogElement).close?.();
      } finally {
        syncIosTabBarNow();
      }
    };
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let drag: { id: number; x: number; y: number; dy: number; lastY: number; lastAt: number; speed: number;
      claimed: boolean; height: number; handle: boolean; pointer: boolean } | undefined;
    let settling: Animation | undefined;
    let closing = false;
    let closeTimer = 0;
    let finishTimer = 0;

    function begin(id: number, x: number, y: number, at: number, target: EventTarget | null, pointer: boolean) {
      if (closing || drag || gesturesLocked()) return;
      suppressClick.current = false;
      if (!(target instanceof Element) || target.closest(excluded)) return;
      const handle = !!target.closest('.sheet-swipe-handle');
      if (!handle) {
        for (let element: Element | null = target; element && panel!.contains(element); element = element.parentElement) {
          if (element.scrollTop > 1) return;
        }
      }
      drag = { id, x, y, dy: 0, lastY: y, lastAt: at, speed: 0, claimed: false,
        height: panel!.offsetHeight, handle, pointer };
    }

    function move(id: number, x: number, y: number, at: number, claim: () => boolean) {
      if (gesturesLocked()) { drag = undefined; return; }
      const gesture = drag;
      if (!gesture || gesture.id !== id) return;
      const dx = Math.abs(x - gesture.x), dy = y - gesture.y;
      if (!gesture.claimed) {
        if (dy < -8 || dx > 8 && dx >= Math.abs(dy)) { drag = undefined; return; }
        if (dy < (gesture.handle ? 2 : 6) || dy < dx * 1.2) return;
        if (!claim()) { drag = undefined; return; }
        if (settling) {
          // Re-grab a returning sheet at its current offset, without a jump.
          gesture.y -= parseFloat(getComputedStyle(panel!).translate.split(' ')[1]) || 0;
          settling.cancel();
          settling = undefined;
        }
        gesture.claimed = suppressClick.current = true;
      }
      const elapsed = at - gesture.lastAt;
      if (elapsed > 0) gesture.speed = (y - gesture.lastY) / elapsed;
      gesture.lastY = y;
      gesture.lastAt = at;
      gesture.dy = Math.max(0, Math.min(y - gesture.y, gesture.height));
      panel!.style.translate = `0 ${gesture.dy}px`;
    }

    function finish(id: number, y: number, at: number, released: boolean) {
      const gesture = drag;
      if (!gesture || gesture.id !== id) return;
      drag = undefined;
      if (!gesture.claimed) return;
      const distance = y - gesture.y;
      const fast = at - gesture.lastAt < 90 && gesture.speed >= .65;
      const reversed = at - gesture.lastAt < 90 && gesture.speed < -.35;
      const dismiss = released && !reversed && (distance >= 88 || distance >= 32 && fast);
      if (motion.matches || !gesture.dy) {
        panel!.style.removeProperty('translate');
        if (dismiss) { closeDialogNow(); onClose.current?.(); }
        return;
      }
      closing = dismiss;
      // A bottom sheet is flush with the bottom of the dialog, so it is fully
      // off-screen once it has travelled down by its own layout height. Derive
      // that from the layout height instead of reading DOM rects or the
      // viewport: on iOS WebKit a rect measured while a compositor-driven
      // translate is applied can be stale, which made the exit threshold drift
      // and kept the dialog (scrim + hidden native tab bar) open long after the
      // panel had left the screen.
      const threshold = gesture.height;
      const exit = dismiss ? threshold + 24 : 0;
      const destination = `0 ${dismiss ? exit : 0}px`;
      const duration = motionDuration(180, 280);
      const easing = motionEasing('cubic-bezier(.23, 1, .32, 1)');
      if (dismiss && threshold <= gesture.dy) {
        // The finger already pushed the panel past the bottom edge.
        panel!.style.translate = destination;
        closeDialogNow();
        onClose.current?.();
        return;
      }
      const animation = panel!.animate([{ translate: `0 ${gesture.dy}px` }, { translate: destination }],
        { duration, easing, fill: 'forwards' });
      settling = animation;
      let finished = false;
      let dialogClosed = false;
      // While the dialog is open it owns the page scrim and keeps the iOS
      // native tab bar hidden. The eased dismissal crosses the bottom edge long
      // before the animation ends; waiting for `onfinish` left the sheet gone
      // while the page stayed dimmed and the tab bar stayed bare for the rest
      // of the curve (0.27–0.3s). Close at the moment the panel leaves instead.
      const closeDialog = () => {
        if (dialogClosed) return;
        dialogClosed = true;
        closeDialogNow();
      };
      const settle = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(closeTimer);
        window.clearTimeout(finishTimer);
        if (dismiss) {
          closeDialog();
          // Keep the panel offscreen until the close action unmounts it.
          panel!.style.translate = destination;
          onClose.current?.();
        } else {
          settling = undefined;
          panel!.style.removeProperty('translate');
          animation.cancel();
        }
      };
      animation.onfinish = settle;
      if (dismiss) {
        // Invert the easing curve to find when the panel reaches `threshold`,
        // then close on that timer. Neither getBoundingClientRect() nor an
        // animation clock is needed, both of which were unreliable for
        // compositor-driven translate animations on iOS WebKit.
        const ease = cubicBezierEase(easing);
        const fullNeeded = Math.min(1, Math.max(0, (threshold + 2 - gesture.dy) / (exit - gesture.dy)));
        const fullReach = duration * easeTimeFor(ease, fullNeeded);
        // On the device the compositor slide crosses the bottom edge before the
        // JS timer fires, and the native tab bar needs one bridge hop after
        // dialog.close(). Release the scrim and the bar while the panel is in
        // its last ~72px (bottom padding + home indicator), so the native bar
        // lands on the same frame the panel clears the edge instead of leaving
        // ~0.12s of bare bottom. Express the lead in travel distance rather
        // than a fixed number of milliseconds so short flicks and long drags
        // get the same visual overlap. onClose still waits for full exit.
        const leadPx = isIosMotion() ? 72 : 0;
        const earlyNeeded = Math.min(1, Math.max(0, (threshold - leadPx - gesture.dy) / (exit - gesture.dy)));
        const earlyReach = duration * easeTimeFor(ease, earlyNeeded);
        closeTimer = window.setTimeout(closeDialog, Math.max(0, earlyReach));
        finishTimer = window.setTimeout(settle, Math.min(duration, fullReach) + 16);
      }
    }

    function touchStart(event: TouchEvent) {
      if (event.touches.length !== 1) { if (drag) finish(drag.id, drag.lastY, event.timeStamp, false); return; }
      const point = event.changedTouches[0];
      begin(point.identifier, point.clientX, point.clientY, event.timeStamp, event.target, false);
    }
    function touchMove(event: TouchEvent) {
      if (event.touches.length !== 1 || drag?.pointer) return;
      const point = event.touches[0];
      move(point.identifier, point.clientX, point.clientY, event.timeStamp, () => event.cancelable);
      if (drag?.claimed && event.cancelable) event.preventDefault();
    }
    function touchEnd(event: TouchEvent) {
      if (!drag || drag.pointer) return;
      const point = Array.from(event.changedTouches).find(point => point.identifier === drag?.id);
      if (point) finish(point.identifier, point.clientY, event.timeStamp, event.type === 'touchend');
      else if (event.type === 'touchcancel') finish(drag.id, drag.lastY, event.timeStamp, false);
    }
    function pointerDown(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return;
      // The handle has touch-action:none. Use pointer events there to avoid
      // waiting for the browser's scrolling threshold on the first move.
      if (event.pointerType === 'touch' && !(event.target instanceof Element && event.target.closest('.sheet-swipe-handle'))) return;
      begin(event.pointerId, event.clientX, event.clientY, event.timeStamp, event.target, true);
    }
    function pointerMove(event: PointerEvent) {
      if (!drag?.pointer) return;
      move(event.pointerId, event.clientX, event.clientY, event.timeStamp, () => {
        panel!.setPointerCapture(event.pointerId);
        return true;
      });
    }
    function pointerEnd(event: PointerEvent) {
      if (drag?.pointer && (event.type !== 'lostpointercapture' || event.target === panel)) {
        finish(event.pointerId, event.clientY, event.timeStamp, event.type === 'pointerup');
      }
    }

    const cancelDrag = () => { drag = undefined; };
    document.addEventListener(GESTURE_LOCK_EVENT, cancelDrag);
    panel.addEventListener('touchstart', touchStart, { passive: true });
    panel.addEventListener('touchmove', touchMove, { passive: false });
    panel.addEventListener('touchend', touchEnd);
    panel.addEventListener('touchcancel', touchEnd);
    panel.addEventListener('pointerdown', pointerDown);
    panel.addEventListener('pointermove', pointerMove);
    window.addEventListener('pointerup', pointerEnd);
    window.addEventListener('pointercancel', pointerEnd);
    panel.addEventListener('lostpointercapture', pointerEnd);
    return () => {
      document.removeEventListener(GESTURE_LOCK_EVENT, cancelDrag);
      panel.removeEventListener('touchstart', touchStart);
      panel.removeEventListener('touchmove', touchMove);
      panel.removeEventListener('touchend', touchEnd);
      panel.removeEventListener('touchcancel', touchEnd);
      panel.removeEventListener('pointerdown', pointerDown);
      panel.removeEventListener('pointermove', pointerMove);
      window.removeEventListener('pointerup', pointerEnd);
      window.removeEventListener('pointercancel', pointerEnd);
      panel.removeEventListener('lostpointercapture', pointerEnd);
      window.clearTimeout(closeTimer);
      window.clearTimeout(finishTimer);
      settling?.cancel();
      panel.style.removeProperty('translate');
      suppressClick.current = false;
    };
  }, [sheet, enabled, dialog]);

  return {
    onClickCapture(event: MouseEvent<HTMLElement>) {
      if (suppressClick.current && event.detail !== 0) {
        event.preventDefault();
        event.stopPropagation();
      }
      suppressClick.current = false;
    },
  };
}
