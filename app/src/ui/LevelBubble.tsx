import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Sheet } from './components';
import { lockGestures } from './gestureLock';
import { hapticPulse, hapticVibrate } from './haptics';

/** Anchored level picker in the home fan-bubble style: a headline reading and one continuous progress rail. */
export function LevelBubble({ anchor, title, min, max, value, disabled, preferBelow, onCommit, onClose }: {
  anchor: HTMLElement | null;
  title: string;
  min: number;
  max: number;
  value: number;
  disabled?: boolean;
  preferBelow?: boolean;
  onCommit: (level: number) => void;
  onClose: () => void;
}) {
  const levels = Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => min + i);
  const steps = levels.length;
  const edge = steps > 1 ? .5 / steps * 100 : 50;
  const pctOf = (level: number) => steps > 1
    ? edge + Math.max(0, levels.indexOf(level)) / (steps - 1) * (100 - edge)
    : 50;
  const [draft, setDraft] = useState<{ pct: number; level: number }>();
  const pointer = useRef<number>();
  const track = useRef<HTMLDivElement>(null);
  const reading = useRef<HTMLElement>(null);
  useEffect(() => lockGestures(), []);
  const shownPct = draft?.pct ?? pctOf(value);
  const shownLevel = draft?.level ?? value;
  const lastLevel = useRef(shownLevel);
  const zero = shownLevel === 0;
  function position(clientX: number) {
    const box = track.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || steps < 2) return { pct: pctOf(value), level: value };
    const raw = (clientX - box.left) / box.width * 100;
    const t = Math.max(0, Math.min(1, (raw - edge) / (100 - edge)));
    return { pct: edge + t * (100 - edge), level: levels[Math.round(t * (steps - 1))] };
  }
  function update(clientX: number) {
    const next = position(clientX);
    if (next.level !== lastLevel.current) {
      lastLevel.current = next.level;
      hapticPulse(reading.current, 'tick');
    }
    setDraft(next);
  }
  function commit(level: number) {
    hapticVibrate('commit');
    onClose();
    onCommit(level);
  }
  const edgeLabel = (n: number) => n === 0 ? '关' : String(n);
  // Portal to body and avoid showModal(): the top-layer transition on iOS
  // WKWebView reflows the visual viewport by a subpixel, shifting the nearby
  // vent button while the bubble is open.
  return createPortal(<Sheet title={title} anchor={anchor ?? undefined} preferBelow={preferBelow} className="preset-bubble fan-bubble" decorated={false} modal={false} close={onClose}>
    <div className="fan-sheet-head">
      <span>{title}</span>
      <span className="fan-sheet-value" data-off={zero || undefined}>
        <span>当前</span><b ref={reading}>{zero ? '关闭' : shownLevel}</b>{!zero && <span>档</span>}
      </span>
    </div>
    <div className="fan-progress" style={{ '--fan-pos': shownPct + '%' } as CSSProperties}>
      <button type="button" className="fan-sheet-end" disabled={disabled}
        aria-label={min === 0 ? '关闭' : min + ' 档'} aria-pressed={shownLevel === min}
        onClick={() => commit(min)}>{edgeLabel(min)}</button>
      <div className="fan-progress-rail">
        <div className="fan-progress-track" ref={track} aria-hidden="true"><div className="fan-progress-fill" /></div>
        <div className="fan-progress-hit" role="slider" tabIndex={disabled ? -1 : 0} aria-label={title + '档位'}
          aria-valuemin={min} aria-valuemax={max} aria-valuenow={shownLevel}
          aria-valuetext={zero ? '关闭' : shownLevel + ' 档'}
          onPointerDown={e => {
            if (disabled || !e.isPrimary || e.button !== 0) return;
            pointer.current = e.pointerId;
            e.currentTarget.setPointerCapture(e.pointerId);
            update(e.clientX);
          }}
          onPointerMove={e => {
            if (e.pointerId !== pointer.current) return;
            update(e.clientX);
          }}
          onPointerUp={e => {
            if (e.pointerId !== pointer.current) return;
            commit(position(e.clientX).level);
          }}
          onPointerCancel={() => { pointer.current = undefined; setDraft(undefined); }}
          onKeyDown={e => {
            const step = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : 0;
            const next = e.key === 'Home' ? min : e.key === 'End' ? max : step ? shownLevel + step : null;
            if (next == null) return;
            e.preventDefault();
            commit(Math.max(min, Math.min(max, next)));
          }} />
      </div>
      <button type="button" className="fan-sheet-end" disabled={disabled}
        aria-label={max + ' 档'} aria-pressed={shownLevel === max}
        onClick={() => commit(max)}>{edgeLabel(max)}      </button>
    </div>
  </Sheet>, document.body);
}
