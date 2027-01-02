import { copyModelPreview } from './modelPreview';
import { copyIosBar } from './useIosGlassNavigation';
import { perfProbeEnabled, probeEvent } from './perfProbe';

// Every retained snapshot owns cloned DOM and 2D poster canvases. Dropping the
// node alone keeps its backing stores alive in WKWebView until GC, so repeated
// navigation accumulates GPU textures and progressively slows every transition.
// Zeroing a canvas that just left the compositor invalidates WKWebView's tile
// backing for the whole view and shows up as a 3-5 frame full-screen black
// flash right after a Back slide. Detach first, release the pixels only after
// the frame has settled, when the node is no longer part of any layer tree.
export function releaseSnapshot(node: HTMLElement) {
  node.remove();
  const canvases = node.querySelectorAll('canvas');
  if (!canvases.length) return;
  window.setTimeout(() => {
    canvases.forEach(canvas => { canvas.width = 0; canvas.height = 0; });
  }, 1500);
}

export function capturePage(root: HTMLElement, viewport: HTMLElement, className: string) {
  const at = performance.now();
  // On a tab change the incoming preview and glass rail already live beside
  // the viewport. Avoid cloning them just to discard them on finger-up.
  const tab = className === 'tab-swipe-snapshot';
  const page = root.cloneNode(!tab) as HTMLElement;
  if (tab) page.append(viewport.cloneNode(true));
  if (document.documentElement.dataset.platform === 'ios') {
    copyModelPreview(viewport, page);
    const bar = !tab && root.classList.contains('with-nav') && !root.hasAttribute('data-nav-concealed') && copyIosBar();
    if (bar) page.append(bar);
  }
  page.querySelectorAll('dialog, iframe, video, .app-toast, .scene-transition-poster, .swipe-back-snapshot, .tab-swipe-snapshot, .vehicle-surfaces[hidden], .energy-screen[hidden]').forEach(node => node.remove());
  // A cloned page has no running animations or intersection callbacks.
  page.querySelectorAll('.dm-rolls').forEach(layer => layer.remove());
  page.querySelectorAll('[data-motion-wait]').forEach(mark => mark.removeAttribute('data-motion-wait'));
  page.querySelectorAll('.glass-filter-defs, .glass-refraction').forEach(layer => layer.remove());
  page.querySelectorAll('[data-refracting]').forEach(bar => bar.removeAttribute('data-refracting'));
  page.querySelectorAll<HTMLElement>('[data-edge-refraction]').forEach(bar => {
    bar.removeAttribute('data-edge-refraction');
    bar.removeAttribute('data-lens-travel');
    bar.removeAttribute('data-dragging');
    bar.style.removeProperty('--nav-edge-filter');
  });
  page.inert = true;
  page.setAttribute('aria-hidden', 'true');
  page.classList.add(className);
  // cloneNode does not preserve an inner scroller's offset. Apply it only
  // after mounting the snapshot, when scroll ranges are available again.
  const scrolls = Array.from(viewport.querySelectorAll<HTMLElement>('[data-snapshot-scroll]'),
    el => ({ name: el.dataset.snapshotScroll, left: el.scrollLeft, top: el.scrollTop }));
  if (perfProbeEnabled()) {
    const canvases = page.querySelectorAll('canvas');
    let px = 0;
    canvases.forEach(c => { px += c.width * c.height; });
    probeEvent('capture', { kind: className, ms: round(performance.now() - at),
      nodes: page.querySelectorAll('*').length, canvas: canvases.length, canvasPx: px });
  }
  return { page, scrollTop: viewport.scrollTop, scrolls };
}

const round = (n: number) => Math.round(n * 10) / 10;
