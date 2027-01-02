import { useRef } from 'react';
import type { PointerEvent, ReactNode, RefObject } from 'react';
import { widgetSizeNames, widgetSizes, type WidgetSize } from './widgetLayout';

type Drag = { id: number; x: number; y: number; time: number; width: number; start: number };
const last = widgetSizes.length - 1;
const translate = (page: number) => `translateX(${-100 * page}%)`;

export function WidgetCarousel({ size, choose, container, children }: {
  size: WidgetSize; choose: (size: WidgetSize) => void; container: RefObject<HTMLDivElement>;
  children: (size: WidgetSize) => ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>();
  const index = widgetSizes.indexOf(size);

  // All slides share one viewport. Only the horizontal offset changes during a drag.
  function display(position: number) {
    track.current!.style.transform = translate(position);
  }

  function start(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0 || drag.current || (e.target as Element).closest('button')) return;
    const { left, width } = e.currentTarget.getBoundingClientRect();
    if (!width) return;
    const position = (left - track.current!.getBoundingClientRect().left) / width;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, width, start: position };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function follow(e: PointerEvent<HTMLDivElement>) {
    const p = drag.current;
    if (!p || p.id !== e.pointerId) return;
    const dx = p.x - e.clientX;
    if (!e.currentTarget.hasAttribute('data-dragging') && Math.abs(dx) <= Math.max(4, Math.abs(p.y - e.clientY))) return;
    e.currentTarget.dataset.dragging = '';
    display(Math.min(last, Math.max(0, p.start + dx / p.width)));
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    const p = drag.current;
    if (!p || p.id !== e.pointerId) return;
    drag.current = undefined;
    delete e.currentTarget.dataset.dragging;
    const dx = p.x - e.clientX;
    const distance = Math.abs(dx);
    const flick = distance > 22 && distance > .4 * (e.timeStamp - p.time);
    const turn = e.type === 'pointerup' && distance > Math.abs(p.y - e.clientY) * 1.25 && (distance > p.width * .22 || flick);
    const next = turn ? Math.min(last, Math.max(0, index + Math.sign(dx))) : index;
    if (next === index) display(index);
    else choose(widgetSizes[next]);
  }

  return <div className="widget-space" ref={container} data-no-swipe-back data-no-tab-swipe>
    <div className="widget-viewport" onPointerDown={start} onPointerMove={follow}
      onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
      <div className="widget-track" ref={track} style={{ transform: translate(index) }}>
        {widgetSizes.map(family => <div className="widget-slide" key={family} data-size={family}
          aria-hidden={family !== size} ref={el => { if (el) el.inert = family !== size; }}>
          {children(family)}
        </div>)}
      </div>
    </div>
    <div className="widget-dots">
      {widgetSizes.map(family => <i key={family} data-selected={family === size || undefined} />)}
      <input type="range" aria-label="卡片尺寸" aria-valuetext={widgetSizeNames[size]} min={0} max={last}
        value={index} onChange={event => choose(widgetSizes[event.currentTarget.valueAsNumber])} />
    </div>
  </div>;
}
