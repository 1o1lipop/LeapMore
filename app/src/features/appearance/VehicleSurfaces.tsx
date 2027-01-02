import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Home } from '../vehicle/Home';
import { AppearancePage } from './pages';
import type { AppearancePanel } from './pages';
import { useHomeTileButtons, useVehicleVisual, VehicleModel } from './VehicleModel';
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
    function position() {
      // A page transition temporarily resizes the home slot while the live 3D
      // iframe is still compositing. Adopting that transient box squashes the
      // car until the next layout pass; keep the last settled geometry instead.
      if (document.querySelector('.page-staging, .page-entering, .page-leaving, .page-handoff, .swipe-back-previewing, .swipe-back-snapshot')) return;
      const outer = container!.getBoundingClientRect();
      const box = slot!.getBoundingClientRect();
      // While another page covers the surfaces the slot has no layout box; keep
      // the last scene size instead of collapsing the 3D iframe to 0x0, which
      // forced a full resize/re-allocation and showed up as a stutter on return.
      if (box.width < 1 || box.height < 1) return;
      const previous = lastSceneBox.current.split('|').map(Number);
      if (previous.length === 4 && previous[2] > 0 && previous[3] > 0 &&
        (box.width < previous[2] * .7 || box.height < previous[3] * .7)) return;
      const top = box.top - outer.top;
      const left = box.left - outer.left;
      const stamp = `${top}|${left}|${box.width}|${box.height}`;
      // Writing identical geometry across a view change still triggers an
      // iframe resize in WKWebView and drops a rolling WebGL frame.
      if (stamp === lastSceneBox.current) return;
      lastSceneBox.current = stamp;
      target!.style.setProperty('--scene-top', top + 'px');
      Object.assign(target!.style, { top: top + 'px', left: left + 'px', width: box.width + 'px', height: box.height + 'px' });
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(slot);
    // Insets change hero padding and height together, leaving the content box unchanged.
    if (slot.parentElement) observer.observe(slot.parentElement, { box: 'border-box' });
    observer.observe(container);
    return () => observer.disconnect();
  }, [view, basicState]);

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
        <VehicleModel visual={visual} home={atHome} editingWrap={view === 'appearance' && panel === 'wrap'} onStatus={setStatus} />
      </div>
    </div>
  </>;
}
