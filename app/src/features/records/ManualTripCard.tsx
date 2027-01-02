import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Trip } from '../../data/ha/measurements';
import { Sheet, clock, value } from '../../ui/components';
import { Icon } from '../../ui/Icon';
import { useModelContext } from '../context';
import { MotionValue } from './MotionValue';

const phases = { idle: '待记录', starting: '等待采样', recording: '记录中', interrupted: '已中断', ended: '已结束' };

function useEndTrip(id: string) {
  const m = useModelContext();
  const [busy, setBusy] = useState(false);
  const demo = m.demoTrip?.id === id;
  const end = demo ? m.endDemoTrip
    : m.usesPhone && m.cloudRecords.activeTrip?.id === id ? m.cloudRecords.endTrip
    : m.usesHA && m.ha.canEndTrip && m.ha.activeTrip?.record.id === id ? m.ha.endTrip : undefined;
  async function finish() {
    if (!end || busy) return;
    setBusy(true);
    try {
      const ended = await end(id);
      m.setToast(ended ? (demo ? '演示行程已结束。' : '本段行程已结束，后台继续记录。') : '这段行程已结束或已切换。');
    }
    catch { m.setToast('无法结束本段行程，请重试。'); }
    finally { setBusy(false); }
  }
  return { available: !!end, busy, finish };
}

function EndTripButton({ id }: { id: string }) {
  const { available, busy, finish } = useEndTrip(id);
  return available && <button type="button" className="link trip-end-action" aria-label="结束本段行程，保持后台记录" disabled={busy}
    onClick={() => void finish()}>结束本段</button>;
}

function PhoneTripActions({ id }: { id: string }) {
  const { manualTrip } = useModelContext();
  const end = useEndTrip(id);
  const [open, setOpen] = useState(false);
  const busy = end.busy || manualTrip.busy;
  const close = () => setOpen(false);
  const sample = manualTrip.state?.lastSample;
  return <>
    <button type="button" className="iconbtn trip-recording-more" aria-label="记录选项" aria-haspopup="dialog"
      aria-expanded={open} disabled={busy} onClick={() => setOpen(true)}><Icon name="more" size={22} /></button>
    {open && <Sheet title="手机记录中" className="trip-recording-sheet" close={close}>
      <span className="trip-last-sample">最新采样 <time dateTime={sample ? new Date(sample).toISOString() : undefined}>{sampleTime(sample ?? 0)}</time></span>
      {end.available && <button type="button" className="trip-end-action" disabled={busy}
        onClick={() => { close(); void end.finish(); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4m0 1c5-5 9 5 15 0v9c-6 5-10-5-15 0" /></svg>
        <span>结束本段行程<small>保存本段，手机继续记录</small></span>
      </button>}
      <button type="button" className="stop-phone-recording" disabled={busy || !manualTrip.active}
        onClick={() => { close(); void manualTrip.toggle(); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.3" /><rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" /></svg>
        <span>停止手机记录<small>停止这辆车的手机后台采样</small></span>
      </button>
      <button type="button" className="btn secondary" onClick={close}>取消</button>
    </Sheet>}
  </>;
}

type TripProgress = { trip: Trip; speed?: number | null };

export function TripReadings({ trip, speed, active }: TripProgress & { active: boolean }) {
  const items = [
    [active ? '已行驶' : '里程', value(trip.distanceKm, 1), 'km'],
    [active ? '已用时' : '耗时', value(trip.durationMin), '分钟'],
    [active ? '实时车速' : '平均车速', value(active ? speed : trip.avgSpeedKmh), 'km/h'],
  ];
  return <dl className="trip-readings">{items.map(([label, reading, unit], index) =>
    <div key={label}><dt>{label}</dt><dd className="num"><MotionValue text={reading} index={index} />
      {reading !== '—' && <> <small>{unit}</small></>}</dd></div>)}</dl>;
}

export function RecordingTrip({ trip, speed, phone, source }: TripProgress & { phone: boolean; source?: ReactNode }) {
  const { manualTrip, name } = useModelContext();
  const note = phone && (manualTrip.issue || manualTrip.state?.note);
  const recent = !!source;
  return <section className={'trip-progress ' + (recent ? 'trip-progress-header' : 'recording') + (phone ? ' manual-trip' : '')}
    data-phase={phone ? manualTrip.state?.phase : undefined} aria-label="正在记录行程">
    <div className="trip-progress-line">
      <b role="status" className="record-meta-status">{phone ? '手机记录中' : '记录中'}</b>
      {phone ? <span className="manual-trip-vehicle">{manualTrip.state?.vehicle || name}</span> :
        source ?? <time dateTime={new Date(trip.startedAt).toISOString()}>{clock(trip.startedAt)} 出发</time>}
      {phone ? <PhoneTripActions id={trip.id} /> : <EndTripButton id={trip.id} />}
    </div>
    {!recent && <TripReadings trip={trip} speed={speed} active />}
    {note && <p className="manual-trip-note" role="status">{note}</p>}
  </section>;
}

function sampleTime(at: number) {
  if (!at) return '暂无';
  const date = new Date(at);
  const time = date.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return date.toDateString() === new Date().toDateString() ? time : date.toLocaleDateString('zh-CN') + ' ' + time;
}
export function ManualTripCard({ charging = false, settings = false, metrics = [] }: { charging?: boolean; settings?: boolean; metrics?: [string, string][] }) {
  const m = useModelContext();
  const { available, busy, active, state, issue, toggle } = m.manualTrip;
  if (!available) return null;
  const phase = state?.phase ?? 'idle';
  const label = active ? '结束记录' : phase === 'interrupted' ? '继续记录' : '开始记录';
  const note = issue || state?.note;
  const title = settings ? '后台记录' : charging ? '充电记录' : '行程记录';
  const trip = !charging && active && state?.vehicleId === m.vehicleId ? m.cloudRecords.activeTrip : null;
  const readings = trip ? [
    ['实时车速', trip.speedKmh == null ? '—' : Math.round(trip.speedKmh) + ' km/h'],
    ['本段里程', trip.distanceKm == null ? '—' : trip.distanceKm.toFixed(1) + ' km'],
  ] : metrics;
  return <section className="card manual-trip" aria-label={'手机' + title} data-phase={phase}>
    <div className="manual-trip-row">
      <div className="manual-trip-details">
        <div className="manual-trip-name"><b>{title}</b>
          <span className="manual-trip-state" role="status"><i />{state ? phases[phase] : '读取中'}</span>
        </div>
        <div className="manual-trip-meta">
          <span className="manual-trip-vehicle" title={state?.vehicle || m.name}>{m.simulated && '演示 · '}{state?.vehicle || m.name}</span>
          <span className="manual-trip-time"><span>{m.simulated ? '最近模拟采样' : '最近成功采样'}</span>{' '}
            <time dateTime={state?.lastSample ? new Date(state.lastSample).toISOString() : undefined}>{sampleTime(state?.lastSample ?? 0)}</time>
          </span>
        </div>
      </div>
      <button type="button" className="manual-trip-action" disabled={!state || busy} onClick={() => void toggle()}>{label}</button>
    </div>
    {readings.length > 0 && <div className="manual-trip-metrics">
      {readings.map(([label, reading]) => <span key={label}>{label} <b>{reading}</b></span>)}
      {trip && <EndTripButton key={trip.id} id={trip.id} />}
    </div>}
    {note && <p className="manual-trip-note" role="status">{note}</p>}
    {settings && <Link className="link manual-trip-guide" to="/background-guide">查看 iPhone 后台记录指南</Link>}
  </section>;
}
