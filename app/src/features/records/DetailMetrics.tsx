import { motionTiming } from '../../ui/iosMotion';
import { createPortal } from 'react-dom';
import { MotionValue, SummaryActive } from './MotionValue';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { TrackSample, Trip } from '../../data/ha/measurements';
import { tripSampleMetrics } from '../../data/tripSampleMetrics';
import { tripSocUsed } from '../../data/vehicleEnergy';
import { value } from '../../ui/components';
import { useSavedPageView } from '../../ui/pageNavigation';
import { Icon, type IconName } from '../../ui/Icon';

export type DetailMetric = { label: string; icon: IconName; reading: string; unit?: string; action?: ReactNode };

export function DetailMetrics({ items }: { items: DetailMetric[] }) {
  return <dl className="trip-metrics">{items.map(({ label, icon, reading, unit, action }, i) =>
    <div className="tm" key={label}>
      <dt className="metric-label"><Icon name={icon} size={13} />{label}{action}</dt>
      <dd><b className="num"><MotionValue text={reading} index={i} /></b>{unit && <> <small>{unit}</small></>}</dd>
    </div>)}</dl>;
}

export function useRecordFace() {
  const saved = useSavedPageView();
  // Defer sorting samples and building SVG paths until a chart is requested.
  // Keep it mounted afterwards so a switch back restores the chosen series.
  const [view, setView] = useState<'initial' | 'data' | 'chart'>(saved?.folds['record-data'] === false ? 'chart' : 'initial');
  return { view, showChart: () => setView('chart'), showData: () => setView(current => current === 'initial' ? current : 'data') };
}

export function RecordFaces({ title, chart, children, face, switchTarget }: {
  switchTarget: HTMLDivElement | null;
  title: string; chart?: ReactNode; children: ReactNode; face: ReturnType<typeof useRecordFace>;
}) {
  const data = face.view !== 'chart' || !chart;
  const id = useId();
  const stack = useRef<HTMLDivElement>(null);
  const previousData = useRef(data);
  // The same DOM moves from the swipe preview to the active tab. Only a
  // face change should animate, never the attachment of a retained card.
  useLayoutEffect(() => {
    if (previousData.current === data) return;
    previousData.current = data;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const panel = stack.current?.querySelector<HTMLElement>('.record-face:not([hidden])');
    const animation = panel?.animate?.([
      { opacity: .55, transform: 'translateY(5px) scale(.985)' },
      { opacity: 1, transform: 'none' },
    ], motionTiming('expand', 220));
    return () => animation?.cancel();
  }, [data]);
  const toggle = chart && <button type="button" className="record-face-switch" data-page-fold="record-data"
    aria-label={'显示' + (data ? '采样曲线' : title)} aria-expanded={data} aria-controls={id}
    onClick={data ? face.showChart : face.showData}>
    <Icon name={data ? 'lineChart' : 'listView'} size={19} />
  </button>;
  return <div ref={stack} className="record-stack" data-active={data ? 'data' : 'chart'}>
    {chart && face.view !== 'initial' && <div className="record-face" hidden={data}>{chart}</div>}
    <div className="record-face" hidden={!data} id={id}
      onFocusCapture={face.showData} onClickCapture={face.showData}>
      <h2 className={switchTarget ? 'sr-only' : 'record-face-title'}>{title}</h2>
      {children}
    </div>
    {switchTarget && toggle ? createPortal(toggle, switchTarget) : toggle}
  </div>;
}

export function MoreTripMetrics({ trip, samples, points, includeConsumption }: {
  trip: Trip; samples: TrackSample[]; points?: number | null; includeConsumption?: boolean;
}) {
  const { highestSpeed, stoppedMs, rangeStart, rangeEnd, achievement } = useMemo(() => tripSampleMetrics(trip, samples), [trip, samples]);
  const groups: DetailMetric[][] = [
    [
      { label: '起始表显续航', icon: 'route', reading: value(rangeStart), unit: 'km' },
      { label: '结束表显续航', icon: 'route', reading: value(rangeEnd), unit: 'km' },
      { label: '续航达成率', icon: 'batterybar', reading: value(achievement, 1), unit: '%' },
    ],
    [
      { label: '最高速度', icon: 'gauge', reading: value(highestSpeed), unit: 'km/h' },
      { label: '零速时长', icon: 'pause', reading: value(stoppedMs == null ? null : stoppedMs / 60_000, 1), unit: '分钟' },
      ...(includeConsumption ? [{ label: '消耗电量', icon: 'batterybar' as const, reading: value(tripSocUsed(trip.socStart, trip.socEnd), 1), unit: '%' }] : []),
    ],
    [
      { label: '起始电量', icon: 'batterybar', reading: value(trip.socStart, 1), unit: '%' },
      { label: '结束电量', icon: 'battery', reading: value(trip.socEnd, 1), unit: '%' },
      { label: '轨迹点', icon: 'locate', reading: value(points), unit: '个' },
    ],
  ];
  return <div>{groups.map(items => <div className="trip-metrics-row" key={items[0].label}>
    <DetailMetrics items={items} />
  </div>)}</div>;
}

// Level 0 leaves the location visible, 1 shows the three key readings, 2 shows the full grid.
export function RecordPanel({ standalone, mapped, showChart, children }: {
  standalone: boolean; mapped: boolean; showChart: boolean; children: (expanded: boolean) => ReactNode;
}) {
  const saved = useSavedPageView();
  const [level, setLevel] = useState(() => {
    if (saved?.folds['more-metrics']) return 2;
    return saved?.levels?.['more-metrics'] === 0 ? 0 : 1;
  });
  const current = standalone ? Math.max(mapped ? 0 : 1, level) : 2;
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; y: number; height: number }>();
  const moved = useRef(false);
  const id = useId();
  const startHeight = useRef<number>();
  const animation = useRef<Animation>();
  function change(next: number) {
    const target = Math.min(2, Math.max(mapped ? 0 : 1, next));
    if (target === current || !panel.current) return;
    startHeight.current = panel.current.offsetHeight;
    setLevel(target);
  }
  useLayoutEffect(() => {
    const node = panel.current;
    const height = startHeight.current;
    startHeight.current = undefined;
    animation.current?.cancel();
    if (body.current) body.current.scrollTop = 0;
    if (!node || height == null || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    animation.current = node.animate([{ height: height + 'px' }, { height: node.offsetHeight + 'px' }], motionTiming('expand', 280));
  }, [current, showChart]);
  const toggle = () => change(current === 1 ? 2 : 1);
  return <div className="trip-map-panel" ref={panel} data-level={standalone && !showChart ? current : undefined}>
    {standalone && <div className="trip-map-handle" hidden={showChart}>
      <button type="button" className="trip-metrics-handle" data-page-fold="more-metrics" data-page-level={current}
        aria-controls={id} aria-expanded={current === 2} aria-label={current === 2 ? '收起详细数据' : current === 0 ? '展开数据' : '展开详细数据'}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          moved.current = false;
          drag.current = { id: event.pointerId, y: event.clientY, height: panel.current!.offsetHeight };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          const start = drag.current;
          if (start?.id !== event.pointerId) return;
          const delta = start.y - event.clientY;
          if (Math.abs(delta) < 6 && !moved.current) return;
          moved.current = true;
          if (current === 2 && delta > 0) panel.current!.style.height = Math.max(90, start.height - delta) + 'px';
          else panel.current!.style.removeProperty('height');
        }}
        onPointerUp={event => {
          const start = drag.current;
          if (start?.id !== event.pointerId) return;
          const delta = start.y - event.clientY;
          if (Math.abs(delta) >= 12) {
            moved.current = true;
            change(current + Math.sign(delta));
          }
          drag.current = undefined;
          panel.current!.style.removeProperty('height');
        }}
        onLostPointerCapture={() => {
          drag.current = undefined;
          panel.current?.style.removeProperty('height');
        }}
        onKeyDown={event => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          change(current + (event.key === 'ArrowUp' ? 1 : -1));
        }}
        onClick={event => { if (!moved.current || event.detail === 0) toggle(); }}>
        <span className="trip-metrics-grip" aria-hidden="true" />
      </button>
    </div>}
    <div className="trip-map-body" ref={body} id={id}>
      {standalone ? <SummaryActive.Provider value>{children(current === 2)}</SummaryActive.Provider> : children(true)}
    </div>
  </div>;
}
