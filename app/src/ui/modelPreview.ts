// One still per live renderer. The key dies with the vehicle / viewer. Never
// copy an iframe, create a second WebGL context or persist a screen image.
const stills = new WeakMap<Element, ImageBitmap>();

export function saveModelPreview(source: Element, frame: ImageBitmap) {
  if (!source.isConnected || source.closest('[hidden]') || !frame.width || !frame.height ||
    frame.width * frame.height > 4_000_000) {
    frame.close();
    return;
  }
  stills.get(source)?.close();
  stills.set(source, frame);
}

export function copyModelPreview(source: HTMLElement, page: HTMLElement) {
  const selector = '.vehicle-surfaces:not([hidden]) [data-model-status=full]';
  const live = source.querySelector(selector)?.querySelector('iframe, canvas.imported-model');
  const slot = page.querySelector(selector)?.querySelector('iframe, canvas.imported-model');
  const frame = live && stills.get(live);
  if (!frame || !slot) return;
  const poster = document.createElement('canvas');
  poster.width = frame.width;
  poster.height = frame.height;
  if (slot instanceof HTMLCanvasElement) {
    poster.className = slot.className;
    poster.style.cssText = slot.style.cssText;
  } else poster.className = 'model-preview';
  poster.getContext('2d')?.drawImage(frame, 0, 0);
  slot.replaceWith(poster);
}
