import { useEffect, useRef, useState } from 'react';
import type { Point } from '../../data/ha/measurements';
import { Icon } from '../../ui/Icon';
import { useModelContext } from '../context';
import { mapPoint } from '../vehicle/Location';
import { useAmapAddress } from '../vehicle/amapServices';

function ChargeAddress({ point, fallback, detail }: { point: Point; fallback: string; detail: boolean }) {
  const { mode, canResolveVehicleAddress } = useModelContext();
  // A list can become visible just from swiping between tabs while the car is moving.
  const { data } = useAmapAddress(mapPoint(point), detail || mode === 'ha' || canResolveVehicleAddress);
  return <>{data || fallback}</>;
}

export function ChargePlace({ point, detail = false, label, card = false }: { point?: Point; detail?: boolean; label?: string; card?: boolean }) {
  const { simulated } = useModelContext();
  const line = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(detail);
  useEffect(() => {
    if (visible || !line.current || !point || simulated || point.coordinate === 'unknown') return;
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect(); }
    });
    observer.observe(line.current);
    return () => observer.disconnect();
  }, [point, simulated, visible]);
  const coordinates = point ? `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}` : '暂无定位';
  return <span className={'charge-place' + (detail ? ' charge-place-detail' : '')} ref={line}>
    {card ? <svg width="13" height="15" viewBox="0 0 16 18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M14 7c0 4-6 10-6 10S2 11 2 7a6 6 0 1 1 12 0Z" /><circle cx="8" cy="7" r="2" />
    </svg> : <Icon name="locate" size={detail ? 16 : 12} />}
    <span className="sr-only">充电位置</span>
    <span className="charge-place-value"><bdi dir="ltr">{label ?? (point && point.coordinate !== 'unknown' && visible && !simulated ?
      <ChargeAddress point={point} fallback={coordinates} detail={detail} /> : coordinates)}</bdi></span>
  </span>;
}
