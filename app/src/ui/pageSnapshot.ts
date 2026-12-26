export function capturePage(root: HTMLElement, viewport: HTMLElement, className: string) {
  // On a tab change the incoming preview and glass rail already live beside
  // the viewport. Avoid cloning them just to discard them on finger-up.
  const tab = className === 'tab-swipe-snapshot';
  const page = root.cloneNode(!tab) as HTMLElement;
  if (tab) page.append(viewport.cloneNode(true));
  page.querySelectorAll('dialog, iframe, video, .app-toast, .swipe-back-snapshot, .tab-swipe-snapshot, .vehicle-surfaces[hidden], .energy-screen[hidden]').forEach(node => node.remove());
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
  return { page, scrollTop: viewport.scrollTop };
}

// Overlay a real native screenshot on a cloned snapshot so WebGL canvases
// (3D car model, maps) and the UIKit tab bar appear instead of empty boxes.
export function applyNativeSnapshot(page: HTMLElement, image: string) {
  if (page.querySelector('.swipe-back-native-image')) return;
  const bounds = page.getBoundingClientRect();
  const map = page.querySelector<HTMLElement>('.home-mini-map');
  const hole = map?.getBoundingClientRect();
  // WKWebView.takeSnapshot can composite the mini map's CSS theme variables in
  // light mode. Leave that tile to the cloned DOM so its dark/light appearance
  // matches the live page instead of flashing between the two.
  const slices = hole && hole.width > 0 && hole.height > 0 && bounds.width > 0
    ? [
        { x: 0, y: 0, w: bounds.width, h: hole.top - bounds.top },
        { x: 0, y: hole.bottom - bounds.top, w: bounds.width, h: bounds.bottom - hole.bottom },
        { x: 0, y: hole.top - bounds.top, w: hole.left - bounds.left, h: hole.height },
        { x: hole.right - bounds.left, y: hole.top - bounds.top, w: bounds.right - hole.right, h: hole.height },
      ].filter(slice => slice.w > 0 && slice.h > 0)
    : [{ x: 0, y: 0, w: bounds.width, h: bounds.height }];
  for (const slice of slices) {
    const tile = document.createElement('div');
    tile.className = 'swipe-back-native-image';
    tile.setAttribute('aria-hidden', 'true');
    const clip = `inset(${slice.y}px ${bounds.width - slice.x - slice.w}px ${bounds.height - slice.y - slice.h}px ${slice.x}px)`;
    tile.style.cssText = `position:absolute;inset:0;pointer-events:none;z-index:9999;background-image:url("${image}");background-size:${bounds.width}px ${bounds.height}px;background-position:0 0;clip-path:${clip}`;
    page.append(tile);
  }
}
