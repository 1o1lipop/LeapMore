import { useCallback, useEffect, useRef, useState } from 'react';
import type { WidgetLayouts, WidgetSize, WidgetTuning } from './widgetLayout';
import { focusManager } from '@tanstack/react-query';
import { widgetBridge, type WidgetImage, type WidgetRender } from '../../platform/widgets';

// Render only the current request. Keep the preceding frame during a slider drag,
// never between different vehicles, permission scopes or widget families.
export function NativeWidgetPreview({ options, space, maxHeight, active: selected }: {
  options: WidgetRender; space: number; maxHeight: number; active: boolean;
}) {
  const [frame, setFrame] = useState<WidgetImage>();
  const [failed, setFailed] = useState(false);
  const [revision, refresh] = useState(0);
  // Preload the neighbours after the page transition. An edit to one size
  // must not ask the native bridge to render the other sizes on every tick.
  const request = selected || !frame ? JSON.stringify(options) : '';
  useEffect(() => focusManager.subscribe(active => { if (active) refresh(n => n + 1); }), []);
  useEffect(() => {
    if (!request) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const result = await widgetBridge.preview(JSON.parse(request));
        if (!active) return;
        if (!result?.image?.startsWith('data:image/png;base64,') || !(result.width > 0 && result.height > 0)) throw Error();
        setFrame(result);
        setFailed(false);
      } catch {
        if (active) { setFrame(undefined); setFailed(true); }
      }
    }, selected ? 85 : 440);
    return () => { active = false; window.clearTimeout(timer); };
  }, [request, revision, selected]);
  const { width, height } = frame ?? options;
  const displayWidth = Math.min(space, width, options.custom ? width : maxHeight * width / height);
  return <div className="widget-native">
    {failed ? <button className="link" type="button" onClick={() => { setFailed(false); refresh(n => n + 1); }}>预览加载失败，点此重试</button> :
      <div className="widget-frame" style={{ width: displayWidth, height: displayWidth * height / width }}>
        {frame ? <img src={frame.image} alt="桌面预览" draggable={false} /> : <span className="tiny muted">正在生成预览…</span>}
      </div>}
  </div>;
}

// Keep the preview live while dragging. Publish once on release, including
// keyboard edits and navigation away before the debounce interval expires.
export function useWidgetLayouts(initial: WidgetLayouts, save: (next: WidgetLayouts) => void) {
  const [layouts, setLayouts] = useState(initial);
  const pending = useRef<WidgetLayouts>();
  const timer = useRef<number>();
  const commit = useCallback(() => {
    window.clearTimeout(timer.current);
    if (pending.current) save(pending.current);
    pending.current = undefined;
  }, [save]);
  useEffect(() => commit, [commit]);
  function change(size: WidgetSize, tuning: WidgetTuning) {
    const next = { ...layouts, [size]: tuning };
    setLayouts(next);
    pending.current = next;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(commit, 350);
  }
  return { layouts, change, commit };
}
