import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Home } from '../vehicle/Home';
import { AppearancePage } from './pages';
import type { AppearancePanel } from './pages';
import { useHomeTileButtons, useVehicleVisual, VehicleModel } from './VehicleModel';
import { perfProbeEnabled, probeEvent, probeSceneBox } from '../../ui/perfProbe';
import type { Face, ModelStatus } from './VehicleModel';

export function VehicleSurfaces({ view, nightSky }: { view: 'home' | 'appearance' | null; nightSky: boolean }) {
  const [paused, setPaused] = useState(false);
  const [status, setStatus] = useState<ModelStatus>('loading');
  const [panel, setPanel] = useState<AppearancePanel>('settings');
  const { iconsOnly } = useHomeTileButtons();
  const visual = useVehicleVisual(paused, !!view);
  const root = useRef<HTMLDivElement>(null);
  const homeSlot = useRef<HTMLDivElement>(null);
  const appearanceSlot = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const poster = useRef<HTMLCanvasElement>(null);
  const lastSceneBox = useRef('');
  function focusFace(face: Face) {
    scene.current?.querySelector('iframe')?.contentWindow?.postMessage({ t: 'wrap-face', face }, visual.cloud.data?.webId ? '*' : location.origin);
  }
  const atHome = view === 'home';
  const basicState = atHome && visual.mediaDenied && !visual.picture && !visual.files.usesModel;
  useEffect(() => {
    if (view !== 'appearance') setPaused(false);
  }, [view]);
  useLayoutEffect(() => {
    const container = root.current, target = scene.current;
    const slot = view === 'home' ? homeSlot.current : view === 'appearance' ? appearanceSlot.current : null;
    if (!container || !target || !slot) return;
    let writeTimer: number | undefined;
    function position() {
      const probing = perfProbeEnabled();
      const fmt = (b: DOMRect) => `${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.width)}x${Math.round(b.height)}`;
      // A page transition temporarily resizes the home slot while the live 3D
      // iframe is still compositing. Adopting that transient box squashes the
      // car until the next layout pass; keep the last settled geometry instead.
      // Only live transition classes may freeze geometry. A retained
      // .swipe-back-snapshot.page-handoff is a *static* cover: the live 3D
      // under it is invisible while covered, so keeping its geometry in sync
      // is harmless, and letting a stale handoff node block position()
      // permanently is what left the car squashed on return home.
      const blocking = document.querySelector('.page-staging, .page-entering, .page-leaving, .swipe-back-previewing');
      if (blocking || document.documentElement.classList.contains('ios-transitioning')) {
        if (probing) probeSceneBox(fmt(slot!.getBoundingClientRect()), lastSceneBox.current, 'blocked:' + (blocking?.className || 'ios-transitioning'));
        return;
      }
      const outer = container!.getBoundingClientRect();
      const box = slot!.getBoundingClientRect();
      const boxText = probing ? fmt(box) : '';
      // While another page covers the surfaces the slot has no layout box; keep
      // the last scene size instead of collapsing the 3D iframe to 0x0, which
      // forced a full resize/re-allocation and showed up as a stutter on return.
      if (box.width < 1 || box.height < 1) { if (probing) probeSceneBox(boxText, lastSceneBox.current, 'collapsed'); return; }
      const previous = lastSceneBox.current.split('|').map(Number);
      if (previous.length === 4 && previous[2] > 0 && previous[3] > 0 &&
        (box.width < previous[2] * .7 || box.height < previous[3] * .7)) {
        if (probing) probeSceneBox(boxText, lastSceneBox.current, 'shrink-guard');
        return;
      }
      const top = box.top - outer.top;
      const left = box.left - outer.left;
      const stamp = `${top}|${left}|${box.width}|${box.height}`;
      // Writing identical geometry across a view change still triggers an
      // iframe resize in WKWebView and drops a rolling WebGL frame.
      if (stamp === lastSceneBox.current) { if (probing) probeSceneBox(boxText, stamp, 'same'); return; }
      // Rapid tab taps swing the hidden home slot through transient boxes.
      // Debounce the write so WKWebView resizes the WebGL framebuffer once
      // after layout settles instead of reallocating it on every tap.
      window.clearTimeout(writeTimer);
      if (!lastSceneBox.current) apply();
      else {
        if (probing) probeSceneBox(boxText, lastSceneBox.current, 'debounced');
        writeTimer = window.setTimeout(apply, 90);
      }
      function apply() {
        // The 90ms debounce can land inside a WAAPI slide, when the slot rect
        // is a transient composited box. Writing it reallocates the WebGL
        // framebuffer mid-transition (glCanvas height jumping 487/437/418/390)
        // and costs ~30-50ms on the slide's frame clock.
        if (document.documentElement.classList.contains('ios-transitioning') ||
          document.querySelector('.page-staging, .page-entering, .page-leaving, .swipe-back-previewing')) {
          if (probing) probeSceneBox(fmt(slot!.getBoundingClientRect()), lastSceneBox.current, 'deferred:transition');
          window.clearTimeout(writeTimer);
          writeTimer = window.setTimeout(position, 90);
          return;
        }
        const live = slot!.getBoundingClientRect();
        if (live.width < 1 || live.height < 1) return;
        const outerNow = container!.getBoundingClientRect();
        const t = live.top - outerNow.top, l = live.left - outerNow.left;
        const next = `${t}|${l}|${live.width}|${live.height}`;
        if (next === lastSceneBox.current) return;
        lastSceneBox.current = next;
        target!.style.setProperty('--scene-top', t + 'px');
        Object.assign(target!.style, { top: t + 'px', left: l + 'px', width: live.width + 'px', height: live.height + 'px' });
        if (probing) {
          probeSceneBox(fmt(live), next, 'applied');
          probeEvent('scene-geometry', { view, stamp: next, slot: fmt(live) });
        }
      }
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(slot);
    // Insets change hero padding and height together, leaving the content box unchanged.
    if (slot.parentElement) observer.observe(slot.parentElement, { box: 'border-box' });
    observer.observe(container);
    return () => { window.clearTimeout(writeTimer); observer.disconnect(); };
  }, [view, basicState]);
  // During a page slide WebKit re-composites the whole WebGL iframe every
  // frame, including its iframe layer and glass backdrop filters. Composite a
  // 2D still of the same scene instead; the live iframe keeps rendering behind
  // it and is revealed immediately when the transition finishes.
  useEffect(() => {
    const onPoster = (event: Event) => {
      const frame = (event as CustomEvent<ImageBitmap>).detail;
      const canvas = poster.current;
      if (!canvas || !frame?.width || !frame.height) return;
      const scale = Math.min(1, 400 / frame.width);
      const width = Math.max(1, Math.round(frame.width * scale));
      const height = Math.max(1, Math.round(frame.height * scale));
      // Reassigning canvas dimensions reallocates its backing store even when
      // the size is unchanged; a periodic still refresh could then blank the
      // compositor for a frame right at the end of a slide.
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      canvas.getContext('2d')?.drawImage(frame, 0, 0, width, height);
      scene.current?.setAttribute('data-poster-ready', '1');
    };
    const onTransition = (event: Event) => {
      const active = (event as CustomEvent<{ active: boolean }>).detail.active === true;
      const canvas = poster.current, node = scene.current;
      if (!active || !node || !node.hasAttribute('data-poster-ready') || !canvas?.height) {
        node?.classList.remove('transition-poster');
        return;
      }
      const box = node.getBoundingClientRect();
      const match = box.height > 0 && Math.abs(canvas.width / canvas.height - box.width / box.height) < .15;
      node.classList.toggle('transition-poster', match);
    };
    window.addEventListener('leapmore:poster-ready', onPoster);
    window.addEventListener('leapmore:transition', onTransition);
    return () => {
      window.removeEventListener('leapmore:poster-ready', onPoster);
      window.removeEventListener('leapmore:transition', onTransition);
    };
  }, []);

  return <>
    {!view && <div className="surfaces-cover" aria-hidden="true" />}
    <div className="vehicle-surfaces" data-view={view ?? 'off'} data-night-sky={nightSky || undefined}
      style={atHome && visual.scale > 100 ? { '--model-extra': visual.scale - 100 + 'px' } as CSSProperties : undefined}
      data-icons={iconsOnly || undefined} ref={root}>
      <div hidden={view === 'appearance'}><Home active={atHome} modelSlot={homeSlot} basicState={basicState}
        driveReview={__LEAPMORE_DRIVE_REVIEW__ ? visual : undefined} /></div>
      <div className="appearance-route" hidden={view !== 'appearance'}>
        {view === 'appearance' && <AppearancePage active show={panel} setShow={setPanel} visual={visual} setPaused={setPaused} modelStatus={status} modelSlot={appearanceSlot} focusFace={focusFace} />}
      </div>
      <div className="vehicle-scene" ref={scene} hidden={basicState}>
        <canvas className="scene-transition-poster" ref={poster} aria-hidden="true" />
        <VehicleModel visual={visual} home={atHome} editingWrap={view === 'appearance' && panel === 'wrap'} onStatus={setStatus} />
      </div>
    </div>
  </>;
}
