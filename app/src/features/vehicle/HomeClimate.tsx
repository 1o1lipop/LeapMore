import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../ui/Icon';
import { Sheet, value } from '../../ui/components';
import { LevelBubble } from '../../ui/LevelBubble';
import { motionDuration, motionEasing } from '../../ui/iosMotion';
import { hapticPulse, hapticVibrate } from '../../ui/haptics';
import { climateFanReported } from '../../data/cabin';
import { useModelContext } from '../context';
import { useVehicleControls } from './controls';
import { climatePresetIcon } from '../../data/cloud/climatePresets';

const degrees = (n: number | null) => value(n, 1).replace(/\.0$/, '');
// Gauge arc around the gear number: the filled sweep grows with the current
// fan level, so the dial reads as a progress bar rather than a fan blade.
const fanArcStart = 150;
const fanArcSpan = 240;
const fanArcRadius = 8.8;
const fanArcPoint = (deg: number) => `${(12 + fanArcRadius * Math.cos(deg * Math.PI / 180)).toFixed(3)} ${(12 + fanArcRadius * Math.sin(deg * Math.PI / 180)).toFixed(3)}`;
const fanArc = `M${fanArcPoint(fanArcStart)} A${fanArcRadius} ${fanArcRadius} 0 1 1 ${fanArcPoint(fanArcStart + fanArcSpan)}`;
const fanArcLength = 2 * Math.PI * fanArcRadius * fanArcSpan / 360;
function FanLevelIcon({ level, min, max }: { level: number | null; min: number; max: number }) {
  const known = level != null;
  const fraction = known && max > min ? Math.max(0, Math.min(1, (level - min + 1) / (max - min + 1))) : 0;
  return <span className="fan-level-icon" style={{ '--fan-arc-fill': `${(fanArcLength * fraction).toFixed(3)} ${(fanArcLength + 2).toFixed(3)}` } as CSSProperties}>
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
      <path d={fanArc} strokeOpacity=".17" />
      <path className="fan-arc-fill" d={fanArc} />
    </svg>
    <i className="fan-level-badge">{known ? level : '—'}</i>
  </span>;
}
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
  const fanHold = useRef<ReturnType<typeof setTimeout>>();
  const fanSkipTap = useRef(false);
  const fanOrigin = useRef({ x: 0, y: 0 });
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
  const fanRange = m.vehicle?.hvac?.fan ?? { min: 1, max: 9 };
  const fanKnown = m.simulated || climateFanReported(m.current.climateFan, fanRange.min, fanRange.max);
  const fanLevels = Array.from({ length: Math.max(0, fanRange.max - fanRange.min + 1) }, (_, i) => fanRange.min + i);
  const fanSteps = fanLevels.length;
  const fanCanAdjust = active && writable && !blocked && fanSteps > 1;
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
  function cancelFanHold() { window.clearTimeout(fanHold.current); fanHold.current = undefined; }
  function cancelFanTap() { cancelFanHold(); fanSkipTap.current = true; }
  function openFanLevels(btn: HTMLButtonElement) {
    if (!fanCanAdjust) return;
    cancelFanTap();
    hapticPulse(btn, 'press');
    setFanSheet(btn);
  }
  function setFanLevel(level: number) {
    if (level >= fanRange.min && level <= fanRange.max && level !== c.climate.fan) {
      c.ask(c.climateCommand({ fan: level }, '风量 ' + level + ' 档'));
    }
  }
  useEffect(() => {
    if (!active || blocked || !writable) { setPreset(undefined); setFanSheet(undefined); cancelFanHold(); }
    if (!canAdjust) cancel();
    return () => { window.clearTimeout(hold.current?.timer); window.clearTimeout(fanHold.current); };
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
          hapticPulse(power.current, 'press');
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
        const next = Math.max(min, Math.min(max, p.start + Math.round((p.y - e.clientY) * (max - min) / p.travel)));
        if (next !== p.next) hapticVibrate('tick');
        p.next = next;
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
      {writable && fanLevels.length > 1 && <button className="round-btn fan-level-btn" disabled={blocked} data-no-tab-swipe
        aria-label={fanKnown ? '风量 ' + c.climate.fan + ' 档' : '风量 未上报'} aria-haspopup="dialog" aria-expanded={!!fanSheet}
        aria-keyshortcuts={fanCanAdjust ? 'ArrowDown' : undefined}
        aria-description={fanCanAdjust ? '点按切档，长按选择档位' : undefined}
        data-on={c.climateOn && fanKnown && c.climate.fan > fanRange.min || undefined}
        onPointerDown={e => {
          if (!fanCanAdjust || !e.isPrimary || e.button !== 0) return;
          cancelFanHold(); fanSkipTap.current = false;
          fanOrigin.current = { x: e.clientX, y: e.clientY };
          const btn = e.currentTarget;
          fanHold.current = setTimeout(() => openFanLevels(btn), 450);
        }}
        onPointerMove={e => {
          if (fanHold.current !== undefined && Math.hypot(e.clientX - fanOrigin.current.x, e.clientY - fanOrigin.current.y) > 8) cancelFanTap();
        }}
        onPointerUp={cancelFanHold} onPointerLeave={cancelFanHold} onPointerCancel={cancelFanTap}
        onContextMenu={e => { e.preventDefault(); if (!fanSkipTap.current) openFanLevels(e.currentTarget); }}
        onKeyDown={e => { if (e.key === 'ArrowDown' && fanCanAdjust) { e.preventDefault(); openFanLevels(e.currentTarget); } }}
        onClick={e => {
          if (!fanSkipTap.current || e.detail === 0) {
            const cur = Math.max(fanRange.min, Math.min(fanRange.max, c.climate.fan));
            hapticVibrate('tick');
            setFanLevel(cur >= fanRange.max ? fanRange.min : cur + 1);
          }
          fanSkipTap.current = false;
        }}>
        <span><FanLevelIcon level={fanKnown ? c.climate.fan : null} min={fanRange.min} max={fanRange.max} /></span></button>}
    </div>
    {active && preset && <Sheet title="空调预设选项" anchor={preset} className="preset-bubble" decorated={false} close={() => setPreset(undefined)}>
      {c.availablePresets.map(p => <button key={p[0]} className="preset-opt" disabled={blocked} aria-pressed={!!c.climateOn && c.climate.preset === p[0]}
        onClick={() => { setPreset(undefined); c.preset(p); }}><Icon name={climatePresetIcon(p)} size={21} />{p[0]}</button>)}
    </Sheet>}
    {active && fanSheet && <LevelBubble anchor={fanSheet} title="风量档位"
      min={fanRange.min} max={fanRange.max} value={c.climate.fan} disabled={blocked}
      onCommit={setFanLevel} onClose={() => setFanSheet(undefined)} />}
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
