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
  if (page.querySelector('img.swipe-back-native-image')) return;
  const overlay = document.createElement('img');
  overlay.className = 'swipe-back-native-image';
  overlay.src = image;
  overlay.alt = '';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:fill;pointer-events:none;z-index:9999';
  page.append(overlay);
}
