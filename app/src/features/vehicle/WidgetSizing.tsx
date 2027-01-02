import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Seg } from '../../ui/components';
import { widgetBar, widgetLayout, type WidgetSize, type WidgetTuning } from './widgetLayout';

export const canPreviewSizes = import.meta.env.DEV || !!__LEAPMORE_C10_REVIEW__;
const tiers = ['紧凑', '标准', '宽松'];
type Theme = 'light' | 'dark';
type Options = { map?: 'side' | 'full'; width: number; height: number; zoom: number; font: number; theme: Theme; power: 'bev' | 'reev' };

export function useWidgetSizing(size: WidgetSize, columns: number, android: boolean, guide: boolean, tuning: WidgetTuning, count: number) {
  const container = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState(320);
  const [lab, setLab] = useState<Options>();
  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const measure = () => { if (el.clientWidth) setSpace(el.clientWidth); };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [guide]);

  return { container, setLab, ...widgetSizing(size, columns, android, tuning, count, space, lab) };
}

export function widgetSizing(size: WidgetSize, columns: number, android: boolean, tuning: WidgetTuning,
  count: number, space: number, lab?: Options) {
  const small = size === 'small', large = size === 'large';
  const naturalWidth = small ? 158 : !android ? 332 : columns === 5 ? 323 : 267;
  const previewHeight = android ? 304 : 332;
  const naturalHeight = large ? previewHeight : 158;
  const zoom = lab ? lab.zoom / 100 : 1;
  const font = lab ? lab.font / 100 : 1;
  const width = lab ? Math.max(small ? 116 : 192, Math.round(lab.width / zoom)) : Math.min(space, naturalWidth);
  const height = lab ? Math.max(large ? 230 : small ? 118 : 105, Math.round(lab.height / zoom)) : naturalHeight;
  const layout = widgetLayout(size, width, height, font);
  // Fit a wide simulated desktop into the phone only after computing its logical layout.
  const scale = lab ? Math.min(zoom, space / width) : 1;
  const frame = { width: width * scale, height: height * scale };
  // Desktop hosts clip the outer corners. Keep the action row at its original width.
  const radius = android ? 23 : large ? 29 : 26;
  const { bar, badge, icon, label } = widgetBar(size, width, height, layout, tuning);
  const upper = !large && count && height - bar < 80 ? Math.min(1, tuning.upperScale) : tuning.upperScale;
  const bodyWidth = (width - 2 * layout.contentSide) / upper;
  const bottom = large ? layout.tier ? 10 : 6 : layout.tight ? 2 : 3;
  const bodyHeight = (height - bar - layout.top - bottom) / upper;
  const cellCount = small ? Math.min(2, count) : count;
  const cellWidth = (bodyWidth + 10 - 3 * (cellCount - 1)) / Math.max(1, cellCount);
  const lines = small && count > 2 ? 2 : 1;
  const compactHeight = Math.min(small ? 20 : 24, Math.max(12, (bodyHeight - 16 - 19) / lines - 2));
  const available = bodyHeight - (layout.tier ? 16 : 14) - (large || !count ? 0 : lines * (compactHeight + 2));
  const condensed = !large && count > 0 && available < 35;
  const summary = Math.max(40, Math.min(layout.tier ? 66 : 52, bodyHeight * .28));
  const room = bodyHeight - summary - (layout.tier ? 20 : 16);
  const gap = room >= 130 ? 4 : 2;
  const row = Math.max(14, Math.min(30, (room - 3 * gap) / 5.5));
  const reading = Math.max(9, Math.min(layout.tier ? 14 : 12, row * .69, bodyWidth / 18));
  const style = {
    width, height, transform: scale === 1 ? undefined : 'scale(' + scale + ')',
    '--widget-inset': Math.max(0, Math.min(layout.side, (width - (small ? 96 : 192)) / 2)) + 'px',
    '--widget-range': Math.min(layout.range, Math.max(13, ((large ? summary : available) - (condensed ? 1 : layout.label + 4)) / 1.08)) + 'px',
    '--widget-cell': compactHeight + 'px', '--widget-cols': cellCount,
    '--widget-compact': Math.max(8, Math.min(small ? 10 : 12, compactHeight * .65, cellWidth / 6.3)) + 'px',
    '--widget-pad': layout.top / upper + 'px', '--widget-content-side': layout.contentSide / upper + 'px',
    '--widget-bottom': bottom / upper + 'px', '--widget-upper': upper,
    '--widget-summary': summary + 'px', '--widget-row': row + 'px', '--widget-gap': gap + 'px',
    '--widget-value': reading + 'px', '--widget-key': Math.min(layout.label, Math.max(8, reading * .84)) + 'px',
    '--widget-radius': Math.min(radius, height * .2) + 'px',
    '--widget-badge': badge + 'px', '--widget-hit': bar + 'px', '--widget-action-label': label + 'px',
    '--widget-label': Math.min(12, layout.label * font) + 'px',
  } as CSSProperties;
  return { lab, width, height, previewHeight, layout, frame, style, small, large, space, icon, bar, bodyWidth, cellWidth, condensed };
}

export function WidgetSizingPanel({ sizing, theme, reev, showMap }: {
  showMap: boolean;
  sizing: ReturnType<typeof useWidgetSizing>; theme: Theme; reev: boolean;
}) {
  const { lab, setLab, width, height, small, large } = sizing;
  const slider = (key: 'width' | 'height' | 'zoom' | 'font', text: string, min: number, max: number) =>
    lab && <label>{text}<input type="range" min={min} max={max} value={lab[key]}
      onChange={e => setLab({ ...lab, [key]: Number(e.currentTarget.value) })} />
      <output>{lab[key]}{key === 'zoom' || key === 'font' ? '%' : ''}</output></label>;
  return <div className="widget-sizing">
    <button type="button" className="link" aria-expanded={!!lab}
      onClick={() => setLab(lab ? undefined : { width, height, zoom: 100, font: 100, theme, power: reev ? 'reev' : 'bev' })}>
      {lab ? '退出尺寸预览' : '尺寸预览'}</button>
    {lab && <>
      {slider('width', '宽度', small ? 116 : 192, small ? 240 : 460)}
      {slider('height', '高度', large ? 230 : small ? 118 : 105, large ? 460 : 230)}
      {slider('zoom', '桌面缩放', 80, 135)}
      {slider('font', '字体缩放', 85, 160)}
      <div className="widget-columns">
        <Seg current={lab.theme} options={[[ 'light', '浅色' ], [ 'dark', '深色' ]]} choose={theme => setLab({ ...lab, theme })} label="预览外观" />
        <Seg current={lab.power} options={[[ 'bev', '纯电' ], [ 'reev', '增程' ]]} choose={power => setLab({ ...lab, power })} label="预览车型" />
      </div>
      {showMap && <div className="widget-columns">地图布局
        <Seg current={lab.map ?? 'full'} options={[[ 'side', '右侧' ], [ 'full', '全幅' ]]}
          choose={map => setLab({ ...lab, map })} label="预览地图布局" />
      </div>}
    </>}
  </div>;
}

export function sizeCaption({ width, height, layout }: ReturnType<typeof widgetSizing>) {
  return width + ' × ' + height + ' · ' + tiers[layout.tier] + ' · 仅预览，控车已停用';
}
