// Low-overhead, opt-in on-device diagnostic probe. Off by default: importing
// this module never starts a loop or touches the DOM until enabled.
import { Capacitor } from '@capacitor/core';

export type ViewerStat = {
  fps: number; redraws: number; redrawMs: number; drive: number;
  geometries: number; textures: number; programs: number;
  canvasW: number; canvasH: number;
};

type Sample = {
  s: number; fps: number; p50: number; p95: number; p99: number; max: number;
  long33: number; long50: number; dom: number; canvas: number; canvasPx: number;
  snapshots: number; heap: number; scene: string; slot: string; skipped: string;
  viewerFps: number; viewerRedraw: number; viewerMs: number; drive: number;
  geo: number; tex: number; cw: number; ch: number;
};

type ProbeEvent = { s: number; kind: string; info?: Record<string, unknown> };

const MAX_SAMPLES = 240;
const MAX_EVENTS = 120;
let active = false;
let startedAt = 0;
let raf = 0;
let timer = 0;
let lastFrame = 0;
let gaps: number[] = [];
let samples: Sample[] = [];
let events: ProbeEvent[] = [];
let jankStreak = 0;
let overlay: HTMLElement | null = null;
let valueEl: HTMLElement | null = null;
let statusEl: HTMLElement | null = null;
let sceneBox = '';
let slotBox = '';
let skipReason = '';
let viewer: ViewerStat = { fps: 0, redraws: 0, redrawMs: 0, drive: 0, geometries: 0, textures: 0, programs: 0, canvasW: 0, canvasH: 0 };

const round = (n: number) => Math.round(n * 10) / 10;
const pct = (sorted: number[], p: number) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0;
export const perfProbeEnabled = () => active;

export function probeEvent(kind: string, info?: Record<string, unknown>) {
  if (!active) return;
  events.push({ s: round((performance.now() - startedAt) / 1000), kind, info });
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
}

export function probeViewerStat(stat: Partial<ViewerStat>) {
  viewer = { ...viewer, ...stat };
}

export function probeSceneBox(slot: string, scene: string, skipped: string) {
  slotBox = slot;
  sceneBox = scene;
  skipReason = skipped;
}

function domMetrics() {
  const nodes = document.querySelectorAll('*').length;
  const canvases = document.querySelectorAll('canvas');
  let px = 0;
  for (const canvas of canvases) px += canvas.width * canvas.height;
  const snapshots = document.querySelectorAll('.swipe-back-snapshot, .tab-swipe-snapshot').length;
  const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return { dom: nodes, canvas: canvases.length, canvasPx: px, snapshots, heap: mem ? round(mem.usedJSHeapSize / 1048576) : -1 };
}

function collect() {
  if (!active) return;
  const sorted = [...gaps].sort((a, b) => a - b);
  const sum = gaps.reduce((acc, n) => acc + n, 0);
  const fps = sum > 0 ? round(gaps.length * 1000 / sum) : 60;
  const p50 = round(pct(sorted, .5)), p95 = round(pct(sorted, .95)), p99 = round(pct(sorted, .99));
  const max = round(sorted.at(-1) ?? 0);
  const long33 = gaps.filter(n => n > 33).length;
  const long50 = gaps.filter(n => n > 50).length;
  gaps = [];
  const m = domMetrics();
  const sample: Sample = {
    s: round((performance.now() - startedAt) / 1000), fps, p50, p95, p99, max, long33, long50,
    ...m, scene: sceneBox, slot: slotBox, skipped: skipReason,
    viewerFps: viewer.fps, viewerRedraw: viewer.redraws, viewerMs: viewer.redrawMs,
    drive: viewer.drive, geo: viewer.geometries, tex: viewer.textures,
    cw: viewer.canvasW, ch: viewer.canvasH,
  };
  samples.push(sample);
  if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES);
  if (p95 > 40 || max > 120) {
    jankStreak++;
    if (jankStreak === 3 || jankStreak % 10 === 0) {
      probeEvent('JANK', { fps, p50, p95, max, long33, long50, ...m, scene: sceneBox, slot: slotBox,
        skipped: skipReason, viewerFps: viewer.fps, viewerMs: viewer.redrawMs, drive: viewer.drive });
    }
  } else jankStreak = 0;
  if (valueEl) valueEl.textContent = `${fps}fps p95 ${p95}ms · DOM ${m.dom} · canvas ${m.canvas} · snap ${m.snapshots}`;
  if (statusEl) statusEl.textContent = jankStreak ? `检测到持续掉帧 (${jankStreak}s)` : '采样中 · 复现后点分享报告';
}

function frame(now: number) {
  if (!active) return;
  if (lastFrame) gaps.push(Math.min(1000, now - lastFrame));
  lastFrame = now;
  raf = requestAnimationFrame(frame);
}

function shareText(text: string) {
  const nav = navigator as Navigator & { share?: (data: { title?: string; text: string }) => Promise<void> };
  if (typeof nav.share === 'function') {
    nav.share({ title: 'LeapMore 性能诊断报告', text }).catch(() => { void navigator.clipboard?.writeText(text); });
  } else {
    void navigator.clipboard?.writeText(text);
  }
}

function report() {
  const all = gaps.length ? [...gaps].sort((a, b) => a - b) : [];
  const avgGap = all.length ? all.reduce((a, b) => a + b, 0) / all.length : 16.7;
  const worst = [...samples].sort((a, b) => b.p95 - a.p95).slice(0, 8);
  const p95All = samples.length ? round([...samples].sort((a, b) => a.p95 - b.p95)[Math.floor(samples.length * .95)].p95) : 0;
  const lines = [
    'LeapMore 性能诊断报告',
    `platform=${Capacitor.getPlatform()} time=${new Date().toISOString()} duration=${round((performance.now() - startedAt) / 1000)}s`,
    `avgFps=${round(1000 / avgGap)} p95All=${p95All}ms samples=${samples.length} jankEvents=${events.filter(e => e.kind === 'JANK').length}`,
    `long50Frames=${samples.reduce((a, s) => a + s.long50, 0)} long33Frames=${samples.reduce((a, s) => a + s.long33, 0)} maxGap=${round(Math.max(0, ...all))}ms`,
    `worstP95=${worst.map(s => `${s.s}s:${s.p95}ms(dom${s.dom},c${s.canvas},snap${s.snapshots},v${s.viewerFps})`).join(' ')}`,
    '',
    '[EVENTS]',
    ...events.map(e => `${e.s}s ${e.kind} ${e.info ? JSON.stringify(e.info) : ''}`),
    '',
    '[SAMPLES] s | fps | p50 | p95 | max | dom | canvas | canvasPx | snap | heap | viewerFps | viewerMs | drive | geo/tex | glCanvas | scene | slot | skipped',
    ...samples.map(s => [s.s, s.fps, s.p50, s.p95, s.max, s.dom, s.canvas, s.canvasPx, s.snapshots, s.heap,
      s.viewerFps, s.viewerMs, s.drive, `${s.geo}/${s.tex}`, `${s.cw}x${s.ch}`, s.scene, s.slot, s.skipped].join(' | ')),
  ];
  return lines.join('\n');
}

function mountOverlay() {
  overlay = document.createElement('div');
  overlay.id = 'leapmore-perf-probe';
  overlay.style.cssText = 'position:fixed;right:8px;bottom:78px;z-index:9999;max-width:calc(100vw - 16px);padding:8px 10px;border-radius:10px;background:rgba(12,16,24,.88);color:#fff;font:11px/1.45 ui-monospace,monospace;box-shadow:0 4px 18px #0006;user-select:text';
  valueEl = document.createElement('div');
  statusEl = document.createElement('div');
  statusEl.style.cssText = 'color:#9bd; margin:2px 0 6px';
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:6px';
  const makeBtn = (label: string, action: () => void) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'border:0;border-radius:6px;padding:4px 8px;background:#2b6cb0;color:#fff;font:11px inherit;cursor:pointer';
    b.onclick = action;
    return b;
  };
  row.append(makeBtn('分享报告', () => shareText(report())),
    makeBtn('复制', () => { void navigator.clipboard?.writeText(report()); if (statusEl) statusEl.textContent = '已复制到剪贴板'; }),
    makeBtn('关闭', () => setPerfProbeEnabled(false)));
  overlay.append(valueEl, statusEl, row);
  document.body.append(overlay);
}

export function setPerfProbeEnabled(on: boolean) {
  if (on === active) return;
  active = on;
  if (on) {
    startedAt = performance.now();
    gaps = []; samples = []; events = []; jankStreak = 0; lastFrame = 0;
    probeEvent('PROBE_START', { platform: Capacitor.getPlatform() });
    mountOverlay();
    raf = requestAnimationFrame(frame);
    timer = window.setInterval(collect, 1000);
  } else {
    cancelAnimationFrame(raf);
    window.clearInterval(timer);
    overlay?.remove();
    overlay = null; valueEl = null; statusEl = null;
  }
  window.dispatchEvent(new CustomEvent('leapmore:perf-probe', { detail: { enabled: on } }));
}
