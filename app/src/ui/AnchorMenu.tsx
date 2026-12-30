import { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export type AnchorOption = { value: number; label: string; active: boolean; disabled?: boolean };

/** Compact choice popover anchored to the control that opened it. */
export function AnchorMenu({ anchor, title, options, tone, onSelect, onClose }: {
  anchor: HTMLElement | null;
  title: string;
  options: AnchorOption[];
  tone?: 'heat' | 'vent' | 'neutral';
  onSelect: (value: number) => void;
  onClose: () => void;
}) {
  const [box, setBox] = useState<{ left: number; top: number; width: number; arrow: number; below: boolean } | null>(null);

  useLayoutEffect(() => {
    if (!anchor) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(280, Math.max(196, options.length * 62 + 20));
      const height = 84;
      const gap = 10;
      const margin = 8;
      const below = rect.bottom + gap + height <= window.innerHeight - margin;
      const top = below ? rect.bottom + gap : Math.max(margin, rect.top - gap - height);
      const center = rect.left + rect.width / 2;
      const left = Math.min(Math.max(margin, center - width / 2), Math.max(margin, window.innerWidth - width - margin));
      const arrow = Math.min(width - 18, Math.max(18, center - left));
      setBox({ left, top, width, arrow, below });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor, options.length]);

  useEffect(() => {
    const dismiss = (e: Event) => {
      if (e.target instanceof Element) {
        if (e.target.closest('.anchor-menu')) return;
        if (anchor && anchor.contains(e.target)) return;
      }
      onClose();
    };
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('keydown', e => { if (e.key === 'Escape') onClose(); });
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('keydown', e => { if (e.key === 'Escape') onClose(); });
    };
  }, [anchor, onClose]);

  if (!box) return null;
  return createPortal(<div className="anchor-menu" data-tone={tone} data-side={box.below ? 'below' : 'above'}
    role="dialog" aria-label={title} style={{ left: box.left, top: box.top, width: box.width }}>
    <strong className="anchor-menu-title">{title}</strong>
    <div className="anchor-menu-options">{options.map(o =>
      <button key={o.value} type="button" className="anchor-menu-option" aria-pressed={o.active}
        disabled={o.disabled} onClick={() => onSelect(o.value)}>{o.label}</button>)}</div>
    <i className="anchor-menu-arrow" style={{ left: box.arrow }} aria-hidden="true" />
  </div>, document.body);
}
