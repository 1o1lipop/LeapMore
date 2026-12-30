// A level picker opened by long press must hold the surrounding UI still:
// no rubber-band page pull, no sheet drag-to-dismiss, no tab swipe and no
// native UIScrollView pan while the user chooses a level.
const ATTR = 'data-gesture-lock';
export const GESTURE_LOCK_EVENT = 'leapmore:gesture-lock';

const holders = new Set<symbol>();

function suppressMove(event: TouchEvent) {
  if (event.cancelable) event.preventDefault();
}

/** Acquire a gesture lock until the returned release function is called. */
export function lockGestures() {
  const token = Symbol('gesture-lock');
  holders.add(token);
  if (holders.size === 1) {
    document.documentElement.setAttribute(ATTR, '');
    document.addEventListener('touchmove', suppressMove, { passive: false, capture: true });
    document.dispatchEvent(new Event(GESTURE_LOCK_EVENT));
  }
  return () => {
    if (!holders.delete(token)) return;
    if (!holders.size) {
      document.documentElement.removeAttribute(ATTR);
      document.removeEventListener('touchmove', suppressMove, true);
    }
  };
}

export const gesturesLocked = () => holders.size > 0;
