import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../ui/Icon';
import { Sheet, value } from '../../ui/components';
import { motionDuration, motionEasing } from '../../ui/iosMotion';
import { useModelContext } from '../context';
import { useVehicleControls } from './controls';

const degrees = (n: number | null) => value(n, 1).replace(/\.0$/, '');
// Paint the fade as part of each stroke. An outer CSS mask leaves stale tiles in some Android WebViews.
const air = <svg aria-hidden="true" className="air" viewBox="0 0 245 94" fill="none" stroke="url(#home-airflow)" strokeWidth=".68">
  <defs><linearGradient id="home-airflow" gradientUnits="userSpaceOnUse" x1="115" x2="181">
    <stop stopColor="currentColor" stopOpacity="0" /><stop offset="1" stopColor="currentColor" />
  </linearGradient></defs>
  {Array.from({ length: 20 }, (_, i) => {
    const a = i / 19;
    return <path key={i} opacity={.1 + Math.sin(a * Math.PI) * .33}
      d={`M-5 ${43+a*34} C49 ${98-a*26},68 ${-7+a*84},125 ${35+a*18} S180 ${75-a*37},250 ${3+a*36}`} />;
  })}
</svg>;

// Three complete blades arranged around the central gear number: each blade
// stays outside the number so nothing is clipped by a hub mask, and the outer
// arc marks the dial as adjustable (distinct from the plain power fan).
const fanRingBlade = 'M10.5 5.8C10.2 4 10.7 2.2 11.7 2C13.8 1.6 16.6 3.1 18.1 4.9C18.8 5.8 18.2 6.7 17 6.6C15.1 6.4 13.3 6.2 11.9 6.3C11.1 6.4 10.6 6.3 10.5 5.8Z';
function FanDial({ value, min, max }: { value: number; min: number; max: number }) {
  const r = 11.3;
  const start = 145;
  const sweep = 250;
  const point = (deg: number) => {
    const a = deg * Math.PI / 180;
    return [12 + r * Math.cos(a), 12 + r * Math.sin(a)] as const;
  };
  const [x1, y1] = point(start);
  const [x2, y2] = point(start + sweep);
  const ratio = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;
  const [fx, fy] = point(start + sweep * ratio);
  const track = `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 1 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  const fill = ratio > .005
    ? `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 ${sweep * ratio > 180 ? 1 : 0} 1 ${fx.toFixed(2)} ${fy.toFixed(2)}`
    : '';
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round">
    <path d={track} strokeWidth="1.1" opacity=".22" />
    {fill && <path d={fill} strokeWidth="1.85" />}
    <g strokeWidth="1.8">
      <path d={fanRingBlade} />
      <path d={fanRingBlade} transform="rotate(120 12 12)" />
      <path d={fanRingBlade} transform="rotate(240 12 12)" />
    </g>
  </svg>;
}

type Hold = { id: number; x: number; y: number; start: number; next: number; travel: number; timer: number };
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function sweepLight(button: HTMLElement) {
  const glass = button.querySelector('.fan-reflection');
  if (!glass || reducedMotion()) return;
  glass.getAnimations().forEach(a => a.cancel());
  glass.animate([
    { transform: 'translate(-18%,12%) rotate(-12deg)', opacity: 0, easing: motionEasing('cubic-bezier(.23,1,.32,1)') },
    { transform: 'translate(0,0) rotate(0deg)', opacity: .78, offset: .38 },
    { transform: 'translate(12%,-8%) rotate(12deg)', opacity: 0 },
  ], { duration: motionDuration(280, 360) });
}

export function HomeClimate({ active }: { active: boolean }) {
  const m = useModelContext();
  const c = useVehicleControls();
  const [preset, setPreset] = useState<HTMLButtonElement>();
  const [fanSheet, setFanSheet] = useState<HTMLButtonElement>();
  const [fanDraft, setFanDraft] = useState<{ pct: number; level: number }>();
  const fanPointer = useRef<number>();
  const fanTrack = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<number>();
  const hold = useRef<Hold>();
  const suppress = useRef(false);
  const travel = useRef<HTMLDivElement>(null);
  const power = useRef<HTMLButtonElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const reading = useRef<HTMLSpanElement>(null);
  const previous = useRef<number>();
  const rangeId = useId();
  const writable = m.cabin.action(170);
  const blocked = !!c.reason('climate');
  const { min, max } = m.vehicle?.hvac?.temperature ?? { min: 16, max: 32 };
  const fanRange = m.vehicle?.hvac?.fan ?? { min: 1, max: 7 };
  const fanLevels = Array.from({ length: Math.max(0, fanRange.max - fanRange.min + 1) }, (_, i) => fanRange.min + i);
  const fanSteps = fanLevels.length;
  const fanFirst = fanSteps > 1 ? .5 / fanSteps * 100 : 50;
  const fanLast = fanSteps > 1 ? (fanSteps - .5) / fanSteps * 100 : 50;
  const fanPct = fanSteps > 1 ? fanFirst + Math.max(0, fanLevels.indexOf(c.climate.fan)) / (fanSteps - 1) * (fanLast - fanFirst) : 50;
  const shownFanPct = fanDraft?.pct ?? fanPct;
  const shownFanLevel = fanDraft?.level ?? c.climate.fan;
  const canAdjust = active && writable && !blocked && c.climateOn && max > min;
  const target = draft ?? c.targetTemp;
  const adjusting = draft != null;
  useLayoutEffect(() => {
    if (adjusting && !hold.current) slider.current?.focus({ preventScroll: true });
  }, [adjusting]);
  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = draft;
    if (draft == null || last == null || !reading.current || reducedMotion()) return;
    const animation = reading.current.animate([
      { transform: draft > last ? 'translateY(3px)' : 'translateY(-3px)', opacity: .76 },
      { transform: 'translateY(0)', opacity: 1 },
    ], { duration: motionDuration(115, 180), easing: motionEasing('ease-out') });
    return () => animation.cancel();
  }, [draft]);
  function cancel() {
    window.clearTimeout(hold.current?.timer);
    hold.current = undefined;
    setDraft(undefined);
  }
  function finish(next: number, start: number) {
    cancel();
    if (canAdjust && next !== start) c.adjustTemperature(next);
  }
  // The car only accepts integer windlevel gears, so dragging moves the thumb
  // continuously and commits the nearest gear on release.
  function fanPosition(clientX: number) {
    const box = fanTrack.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || fanSteps < 2) return { pct: fanPct, level: c.climate.fan };
    const t = Math.max(0, Math.min(1,
      (clientX - box.left - box.width * (.5 / fanSteps)) / (box.width * (fanSteps - 1) / fanSteps)));
    return { pct: fanFirst + t * (fanLast - fanFirst), level: fanLevels[Math.round(t * (fanSteps - 1))] };
  }
  function fanCommit(level: number) {
    setFanSheet(undefined);
    setFanDraft(undefined);
    fanPointer.current = undefined;
    if (level !== c.climate.fan) c.ask(c.climateCommand({ fan: level }, '风量 ' + level + ' 档'));
  }
  useEffect(() => {
    if (!active || blocked || !writable) { setPreset(undefined); setFanSheet(undefined); setFanDraft(undefined); fanPointer.current = undefined; }
    if (!canAdjust) cancel();
    return () => window.clearTimeout(hold.current?.timer);
  }, [active, canAdjust, blocked, writable]);
  useEffect(() => {
    const blur = () => { cancel(); setPreset(undefined); };
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, []);
  return <><section className="card climate" data-adjusting={adjusting || undefined}>
    <Link className="climate-link" to="/climate" aria-label={'车内空调，车内温度 ' + degrees(m.current.inside) + '℃，目标温度 ' + (target == null ? '未上报' : degrees(target) + '℃')}>
      {air}
      <span className="temp-main">{degrees(m.current.inside)}<i>℃</i></span>
      <span className="tile-title">车内空调</span>
      <span className="temp-target">目标 <span className="temp-reading" ref={reading}>{degrees(target)}</span>℃</span>
    </Link>
    {writable && <button ref={power} className={'fan-btn' + (c.climateOn ? ' on' : '')} aria-label="空调开关" aria-pressed={!!c.climateOn}
      aria-controls={rangeId} aria-expanded={adjusting} aria-keyshortcuts={canAdjust ? 'ArrowDown' : undefined}
      aria-description={canAdjust ? '长按后上下滑动调温，或按向下键调温' : undefined} disabled={blocked}
      onKeyDown={e => {
        if (e.key === 'ArrowDown' && canAdjust && !hold.current) {
          e.preventDefault();
          setDraft(c.climate.temp);
        }
      }}
      data-no-tab-swipe onContextMenu={e => e.preventDefault()}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        suppress.current = false;
        if (!canAdjust) return;
        const start = c.climate.temp;
        const press: Hold = { id: e.pointerId, x: e.clientX, y: e.clientY, start, next: start, travel: 0, timer: 0 };
        hold.current = press;
        e.currentTarget.setPointerCapture(e.pointerId);
        sweepLight(e.currentTarget);
        press.timer = window.setTimeout(() => {
          if (hold.current !== press || !power.current || !travel.current) return;
          // Measure the actual thumb travel once. The track shortens on compact phones.
          press.travel = Math.max(1, travel.current.offsetHeight);
          suppress.current = true;
          sweepLight(power.current);
          setDraft(start);
        }, 200);
      }}
      onPointerMove={e => {
        const p = hold.current;
        if (!p || e.pointerId !== p.id) return;
        if (!p.travel) {
          if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12) { suppress.current = true; cancel(); }
          return;
        }
        p.next = Math.max(min, Math.min(max, p.start + Math.round((p.y - e.clientY) * (max - min) / p.travel)));
        setDraft(p.next);
      }}
      onPointerUp={e => {
        const p = hold.current;
        if (p?.id !== e.pointerId) return;
        finish(p.next, p.start);
      }}
      onPointerCancel={cancel} onLostPointerCapture={cancel}
      onClick={e => { if (!suppress.current || e.detail === 0) c.toggleClimate(); suppress.current = false; }}>
      <span className="fan-face"><span className="fan-reflection" aria-hidden="true" /><Icon name="climateFan" size={23} /></span>
    </button>}
    <div className="preset-actions tile-actions">
      {writable && c.availablePresets.length > 0 && <button className="round-btn" disabled={blocked} onClick={e => setPreset(e.currentTarget)}
        aria-label="空调预设" aria-expanded={!!preset} data-on={c.climateOn && !!c.climate.preset || undefined}>
        <span><Icon name="presetList" size={18} />预设</span></button>}
      {c.hasComfort && <button className="round-btn" onClick={() => c.setSheet('seat')} aria-label="座椅与加热"
        data-on={c.climate.seat > 0 || c.climate.vent > 0 || undefined} data-warm={c.climate.seat > 0 || undefined}>
        <span><Icon name="seatComfort" size={18} />座椅</span></button>}
      {writable && fanLevels.length > 1 && <button className="round-btn fan-level-btn" disabled={blocked}
        onClick={e => setFanSheet(e.currentTarget)} aria-label={'风量 ' + c.climate.fan + ' 档'} aria-haspopup="dialog" aria-expanded={!!fanSheet}
        data-on={c.climateOn && c.climate.fan > fanRange.min || undefined}>
        <span><span className="fan-level-icon"><FanDial value={c.climate.fan} min={fanRange.min} max={fanRange.max} /><i className="fan-level-badge">{c.climate.fan}</i></span></span></button>}
    </div>
    {active && preset && <Sheet title="空调预设选项" anchor={preset} className="preset-bubble" decorated={false} close={() => setPreset(undefined)}>
      {c.availablePresets.map(p => <button key={p[0]} className="preset-opt" disabled={blocked} aria-pressed={!!c.climateOn && c.climate.preset === p[0]}
        onClick={() => { setPreset(undefined); c.preset(p); }}><Icon name={p[1]} size={21} />{p[0]}</button>)}
    </Sheet>}
    {active && fanSheet && <Sheet title="风量档位" anchor={fanSheet} className="preset-bubble fan-bubble" decorated={false} close={() => setFanSheet(undefined)}>
      <div className="fan-sheet-head">
        <span>风量档位</span>
        <span className="fan-sheet-value"><b>{shownFanLevel}</b> 档</span>
      </div>
      <div className="fan-progress" style={{ '--fan-steps': fanSteps, '--fan-pos': shownFanPct + '%' } as CSSProperties}>
        <div className="fan-progress-rail">
          <div className="fan-progress-track" ref={fanTrack} aria-hidden="true"><div className="fan-progress-fill" /><div className="fan-progress-thumb" /></div>
          <div className="fan-progress-hit" role="slider" tabIndex={blocked ? -1 : 0} aria-label="拖动调节风量档位"
            aria-valuemin={fanRange.min} aria-valuemax={fanRange.max} aria-valuenow={shownFanLevel} aria-valuetext={shownFanLevel + ' 档'}
            onPointerDown={e => {
              if (blocked || !e.isPrimary || e.button !== 0) return;
              fanPointer.current = e.pointerId;
              e.currentTarget.setPointerCapture(e.pointerId);
              setFanDraft(fanPosition(e.clientX));
            }}
            onPointerMove={e => {
              if (e.pointerId !== fanPointer.current) return;
              setFanDraft(fanPosition(e.clientX));
            }}
            onPointerUp={e => {
              if (e.pointerId !== fanPointer.current) return;
              fanCommit(fanPosition(e.clientX).level);
            }}
            onPointerCancel={() => { fanPointer.current = undefined; setFanDraft(undefined); }}
            onKeyDown={e => {
              const step = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : 0;
              const next = e.key === 'Home' ? fanRange.min : e.key === 'End' ? fanRange.max : step ? shownFanLevel + step : null;
              if (next == null) return;
              e.preventDefault();
              fanCommit(Math.max(fanRange.min, Math.min(fanRange.max, next)));
            }} />
        </div>
        <div className="fan-progress-scale" role="group" aria-label="风量档位">
          {fanLevels.map(n => <button key={n} type="button" className="fan-progress-step" disabled={blocked}
            aria-label={'风量 ' + n + ' 档'} aria-pressed={shownFanLevel === n}
            onClick={() => fanCommit(n)}>{n}</button>)}
        </div>
      </div>
      <div className="fan-sheet-ends"><span>低</span><span>高</span></div>
    </Sheet>}
  </section>
    {writable && <div className="temp-popover">
      <div className="temp-travel" ref={travel}>
        <i className="temp-grip" style={{ top: (max > min ? (max - (draft ?? c.climate.temp)) / (max - min) * 100 : 0) + '%' }} />
      </div>
      <input id={rangeId} ref={slider} type="range" min={min} max={max} step={Number.isInteger(c.climate.temp) ? 1 : .5}
        disabled={!adjusting} value={draft ?? c.climate.temp} aria-label="快速调节目标温度" aria-orientation="vertical"
        aria-valuetext={target + ' 摄氏度'} aria-description="按回车确认，按退出键取消"
        onChange={e => setDraft(e.currentTarget.valueAsNumber)}
        onBlur={() => { if (!hold.current) cancel(); }}
        onKeyDown={e => {
          if (e.key !== 'Escape' && e.key !== 'Enter') return;
          e.preventDefault();
          power.current?.focus({ preventScroll: true });
          if (e.key === 'Enter') finish(e.currentTarget.valueAsNumber, c.climate.temp);
          else cancel();
        }} />
    </div>}
  </>;
}
