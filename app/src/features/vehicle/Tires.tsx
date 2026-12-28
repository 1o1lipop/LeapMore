import { useId, useState } from 'react';
import { isPressureReading, tirePositions } from '../../data/tirePressure';
import { Icon } from '../../ui/Icon';
import { Sheet } from '../../ui/components';
import { useModelContext } from '../context';
import './tires.css';

const labels = { normal: '', low: '偏低', high: '偏高', missing: '未上报' };
type PressureState = keyof typeof labels;

function pressureState(reading: number | null, min: number, max: number): PressureState {
  return reading == null ? 'missing' : reading < min ? 'low' : reading > max ? 'high' : 'normal';
}

function PressureStatus({ states, preview = false }: { states: PressureState[]; preview?: boolean }) {
  const outside = states.filter(s => s === 'low' || s === 'high').length;
  const missing = states.filter(s => s === 'missing').length;
  const state = outside ? (states.includes('high') ? 'high' : 'low') : missing ? 'missing' : 'normal';
  const message = outside ? outside + (preview ? ' 个轮胎将触发提醒' : ' 个轮胎超出范围') :
    missing === tirePositions.length ? '暂无胎压数据' : missing ? '胎压未完整上报' : '均在提醒范围内';
  return <span className="pressure-status" data-pressure-state={state} role="status">
    <Icon name={outside ? 'alert' : missing ? 'info' : 'check'} size={15} />{message}
  </span>;
}

function PressureField({ title, amount, invalid, update }: {
  title: string; amount: string; invalid: boolean; update: (next: string) => void;
}) {
  const id = useId();
  const number = Number(amount);
  const adjust = (delta: number) => update(String(Math.max(1, Math.round(number) + delta)));
  return <div className="pressure-field">
    <label htmlFor={id}>{title}</label>
    <div className="pressure-stepper">
      <button type="button" aria-label={'降低' + title} disabled={number <= 1} onClick={() => adjust(-1)}><Icon name="minus" size={17} /></button>
      <input id={id} type="number" aria-label={title + '（kPa）'} aria-invalid={invalid}
        inputMode="numeric" min={1} step={1} value={amount} onChange={e => update(e.currentTarget.value)} />
      <small>kPa</small>
      <button type="button" aria-label={'提高' + title} disabled={number >= Number.MAX_SAFE_INTEGER} onClick={() => adjust(1)}><Icon name="plus" size={17} /></button>
    </div>
  </div>;
}

/** 点击首页胎压入口后直接弹出提醒范围设置，不再切换 3D 车模俯视图。 */
export function TireRangeSheet({ close }: { close: () => void }) {
  const { current, tireRange, setTireRange } = useModelContext();
  const [draft, setDraft] = useState({ min: String(tireRange.min), max: String(tireRange.max) });
  const readings = tirePositions.map((_, index) => {
    const reading = current.tires[index];
    return isPressureReading(reading) ? reading : null;
  });
  const min = Number(draft.min), max = Number(draft.max);
  const lowValid = Number.isSafeInteger(min) && min > 0;
  const highValid = Number.isSafeInteger(max) && max > 0;
  const valid = lowValid && highValid && min < max;
  const changed = min !== tireRange.min || max !== tireRange.max;
  return <Sheet title="胎压提醒范围" close={close} back={close} showClose>
    <form className="tire-range" onSubmit={e => {
      e.preventDefault();
      if (valid && changed) { setTireRange({ min, max }); close(); }
    }}>
      <PressureField title="最低胎压" amount={draft.min} invalid={!lowValid || highValid && min >= max}
        update={next => setDraft({ ...draft, min: next })} />
      <PressureField title="最高胎压" amount={draft.max} invalid={!highValid || lowValid && min >= max}
        update={next => setDraft({ ...draft, max: next })} />
      {valid ? <PressureStatus states={readings.map(n => pressureState(n, min, max))} preview /> :
        <span className="pressure-status" data-pressure-state="high" role="status">
          <Icon name="alert" size={15} />{lowValid && highValid ? '最低胎压需小于最高胎压。' : '请输入大于零的整数。'}
        </span>}
      <p className="tiny muted">以车辆铭牌标注的冷胎压力为准。</p>
      <button type="submit" className="btn ink-button" disabled={!valid || !changed}>保存范围</button>
    </form>
  </Sheet>;
}
