import { useId, useMemo } from 'react';
import type { Charge } from '../../data/ha/measurements';
import { Icon } from '../../ui/Icon';
import { chargeSampleGap, seriesPath } from './Timeline';

function powerPreview(charge: Charge) {
  const points = charge.powerTimeline?.length ? charge.powerTimeline : charge.powers;
  const end = charge.endedAt ?? points.at(-1)?.at;
  if (end == null || end <= charge.startedAt) return;
  let count = 0, peak = 0, peakIndex = 0;
  points.forEach(({ value }, i) => {
    if (value == null || !Number.isFinite(value)) return;
    count++;
    if (value > peak) { peak = value; peakIndex = i; }
  });
  if (count < 2) return;

  // Retain the real peak and both sides of recording gaps when thinning long sessions.
  const stride = Math.ceil(points.length / 96);
  let last = -Infinity;
  const samples = points.filter(({ at, value }, i) => {
    const next = points[i + 1];
    if (i % stride && i !== peakIndex && value != null && points[i - 1]?.value != null &&
        next?.value != null && next.at - last <= chargeSampleGap) return false;
    last = at;
    return true;
  });
  const path = seriesPath(samples, 'value',
    at => 3 + 82 * (at - charge.startedAt) / (end - charge.startedAt),
    kw => 35 - 30 * Math.max(0, kw) / (peak || 1), chargeSampleGap, 35);
  return { ...path, peak: Number(peak.toFixed(1)) };
}

export function ChargeThumbnail({ charge, card }: { charge: Charge; card: boolean }) {
  const gradient = useId().replace(/:/g, '');
  const power = useMemo(() => powerPreview(charge), [charge]);
  const { socStart: start, socEnd: end } = charge;
  const soc = start != null && end != null ? Math.round(start) + '% → ' + Math.round(end) + '%' : '';
  if (!power) return <div className="charge-thumbnail no-power" role="img" aria-label={soc ? '充电电量 ' + soc : '充电记录'}>
    <Icon name="plug" size={18} />
    {soc && <small>{card ? soc : soc.replace('% → ', '→')}</small>}</div>;

  return <div className="charge-thumbnail" role="img"
    aria-label={'充电功率，峰值 ' + power.peak + ' kW' + (card && soc ? '，电量 ' + soc : '')}>
    {card && soc && <span className="charge-soc num"><Icon name="batterybar" size={20} />{soc}</span>}
    <svg className="charge-power" viewBox="0 0 88 38" aria-hidden="true" preserveAspectRatio="none">
      <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".24" />
        <stop offset="1" stopColor="currentColor" stopOpacity=".025" />
      </linearGradient></defs>
      <path d="M3 35H85" stroke="currentColor" strokeOpacity=".17" vectorEffect="non-scaling-stroke" />
      <path d={power.area} fill={'url(#' + gradient + ')'} />
      <path d={power.line} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"
        strokeLinejoin="round" strokeLinecap="round" />
    </svg>
    {card && <span className="charge-legend">功率<span className="num">峰值 {power.peak} kW</span></span>}
  </div>;
}
