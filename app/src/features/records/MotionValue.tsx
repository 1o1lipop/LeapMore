import { motionTiming } from '../../ui/iosMotion';
import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { MotionRefresh, whenVisible } from './useChartReveal';
import './data-motion.css';

// Trip and charge columns have different units. Show the destination values
// immediately, and roll only changes within the same visible summary.
export const SummaryActive = createContext<boolean | undefined>(undefined);

// Keep one accessible, selectable reading. Only the temporary visual layer rolls.
export function MotionValue({ text, index = 0, initialOnly = false, pending = false }: {
  text: string; index?: number; initialOnly?: boolean; pending?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const refresh = useContext(MotionRefresh);
  const active = useContext(SummaryActive);
  const last = useRef({ text: active === undefined ? '' : text, refresh, active });
  useLayoutEffect(() => {
    if (pending) return;
    if (active === false || active !== last.current.active) {
      last.current = { text, refresh, active };
      return;
    }
    const element = ref.current!;
    const previous = last.current.refresh === refresh ? last.current.text : '';
    if (previous === text) return;
    if (initialOnly && /\d/.test(previous)) return;
    const stop = whenVisible(element, () => {
      last.current = { text, refresh, active };
      return roll(element, previous, text, Math.min(index * 12, 36));
    });
    return () => {
      stop();
      element.querySelector('.dm-rolls')?.remove();
    };
  }, [text, index, refresh, initialOnly, active, pending]);
  if (pending) return <span className="dm-pending" aria-busy="true"><span className="sr-only">正在读取</span></span>;
  return <span ref={ref} className="dm-value"><span className="dm-source">{text}</span></span>;
}

function glyph(className: string, character: string) {
  const node = document.createElement('span');
  node.className = className;
  node.dataset.glyph = character;
  return node;
}

function roll(element: HTMLElement, previous: string, next: string, delay: number) {
  if (next === previous || !/\d/.test(next)) return [];
  const stage = document.createElement('span');
  stage.className = 'dm-rolls';
  stage.setAttribute('aria-hidden', 'true');

  // Right-align the integer slots and align fractional slots from the decimal point.
  const split = (text: string) => text.replace(/[^\d.]/g,'').split('.');
  const numeric = (text: string) => Number(text.replace(/[^\d.-]/g,''));
  const changing = /\d/.test(previous);
  const direction = changing && numeric(next) < numeric(previous) ? -1 : 1;
  const [oldInteger, oldFraction = ''] = split(previous);
  const [nextInteger] = split(next);
  let integer = 0, fraction = 0, afterPoint = false;
  const changes: { incoming: HTMLElement; outgoing: HTMLElement | null }[] = [];

  for (const character of next) {
    if (character === '.') afterPoint = true;
    if (!/\d/.test(character)) {
      stage.append(glyph('dm-static', character));
      continue;
    }
    const old = afterPoint ? oldFraction[fraction++] : oldInteger[oldInteger.length - nextInteger.length + integer++];
    if (old === character) {
      stage.append(glyph('dm-static', character));
      continue;
    }
    const slot = glyph('dm-digit', character);
    const incoming = glyph('dm-glyph', character);
    const outgoing = old ? glyph('dm-glyph', old) : null;
    if (outgoing) slot.append(outgoing);
    slot.append(incoming);
    stage.append(slot);
    changes.push({ incoming, outgoing });
  }
  if (!changes.length) return [];
  element.append(stage);

  const animations = changes.flatMap(({ incoming, outgoing }, index) => {
    const options: KeyframeAnimationOptions = {
      ...(changing ? motionTiming('reading', 360, 'ease-in-out') : motionTiming('fade', 177)),
      delay: delay + Math.min(index * 12, 36),
      fill: 'both'
    };
    const distance = (outgoing ? .60 : .26) * direction;
    const enter = incoming.animate([
      { transform: `translateY(${distance}em)`, opacity: 0 },
      { transform: 'translateY(0)', opacity: 1 }
    ], options);
    return outgoing ? [enter, outgoing.animate([
      { transform: 'translateY(0)', opacity: 1},
      { transform: `translateY(${-distance}em)`, opacity: 0}
    ], options)] : [enter];
  });
  void Promise.allSettled(animations.map(animation => animation.finished)).then(() => stage.remove());
  return animations;
}
