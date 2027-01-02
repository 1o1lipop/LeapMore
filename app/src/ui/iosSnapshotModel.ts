// The iOS page-transition preview overlays a DOM clone with a native
// WKSnapshotConfiguration bitmap so WebGL content (the 3D car) survives.
// WebKit occasionally drops the WebGL/iframe layer from that snapshot, so the
// car disappears during a push/pop and reappears only after the live page
// returns. Detect an empty car region, refuse to cache the broken bitmap, and
// patch the transition with the last good car crop.
export type Rect = { x: number; y: number; w: number; h: number };
export type ModelCheck = { carOk: boolean; darkRatio: number; edgeRatio: number; carTile?: string; carRect?: Rect };

// Clip the hero rect to the visible viewport. The home `.home-model` slot starts
// above the screen (negative y), so cropping at y=0 without remembering the
// clipped area shifted the cached tile up by that offset and pasted the hero
// text a second time during the back transition.
export function visibleCropRect(rect: Rect, viewportWidth: number, viewportHeight: number): Rect | null {
  const x = Math.max(0, rect.x), y = Math.max(0, rect.y);
  const right = Math.min(viewportWidth, rect.x + rect.w), bottom = Math.min(viewportHeight, rect.y + rect.h);
  if (right - x <= 0 || bottom - y <= 0) return null;
  return { x, y, w: right - x, h: bottom - y };
}

// Sample only the middle of the hero where the car sits, away from the range
// headline above and the shortcut buttons below.
function sampleRect(rect: Rect) {
  return { x: rect.x + rect.w * .15, y: rect.y + rect.h * .28, w: rect.w * .7, h: rect.h * .52 };
}

export function inspectModelPixels(data: Uint8ClampedArray, width: number, height: number, rect: Rect) {
  const area = sampleRect(rect);
  const x0 = Math.max(0, Math.floor(area.x)), y0 = Math.max(0, Math.floor(area.y));
  const x1 = Math.min(width - 1, Math.ceil(area.x + area.w)), y1 = Math.min(height - 1, Math.ceil(area.y + area.h));
  if (x1 - x0 < 8 || y1 - y0 < 8) return { darkRatio: 0, edgeRatio: 0 };
  let dark = 0, edge = 0, count = 0;
  const luma = (i: number) => 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const l = luma(i);
      if (l < 110) dark++;
      if (x + 1 < x1 && Math.abs(l - luma(i + 4)) > 28) edge++;
      if (y + 1 < y1 && Math.abs(l - luma(i + width * 4)) > 28) edge++;
      count++;
    }
  }
  return { darkRatio: dark / count, edgeRatio: edge / (count * 2) };
}

// Locate the visible hero model in viewport CSS coordinates. Hidden routes
// (e.g. the home surface while the charging page is open) must be skipped.
export function visibleModelRect(root: ParentNode = document): Rect | null {
  for (const node of root.querySelectorAll<HTMLElement>('.home-model, .c3d-stage')) {
    if (node.closest('[hidden], .vehicle-surfaces[data-view="off"], .swipe-back-snapshot')) continue;
    if (node.dataset.modelStatus === 'loading' || node.dataset.modelStatus === 'unavailable') continue;
    const box = node.getBoundingClientRect();
    if (box.width > 40 && box.height > 40) {
      return { x: box.left, y: box.top, w: box.width, h: box.height };
    }
  }
  return null;
}

// `viewport` is the live layout size in CSS points; the snapshot bitmap may be
// 2x/3x that size, so scale the hero rect into bitmap pixels rather than
// assuming a 1:1 mapping.
export function analyseSnapshotImage(image: HTMLImageElement, rect?: Rect | null, viewport?: { width: number; height: number }): ModelCheck {
  if (!rect || rect.w <= 0 || rect.h <= 0 || !image.naturalWidth || !image.naturalHeight ||
    !viewport || viewport.width <= 0 || viewport.height <= 0) {
    return { carOk: true, darkRatio: 0, edgeRatio: 0 };
  }
  const kx = image.naturalWidth / viewport.width;
  const ky = image.naturalHeight / viewport.height;
  const scale = Math.min(1, 240 / image.naturalWidth);
  const w = Math.max(1, Math.round(image.naturalWidth * scale));
  const h = Math.max(1, Math.round(image.naturalHeight * scale));
  const probe = document.createElement('canvas');
  probe.width = w;
  probe.height = h;
  const context = probe.getContext('2d');
  if (!context) return { carOk: true, darkRatio: 0, edgeRatio: 0 };
  context.drawImage(image, 0, 0, w, h);
  const pixels = context.getImageData(0, 0, w, h).data;
  const sx = rect.x * (w / viewport.width), sy = rect.y * (h / viewport.height);
  const sw = rect.w * (w / viewport.width), sh = rect.h * (h / viewport.height);
  const { darkRatio, edgeRatio } = inspectModelPixels(pixels, w, h, { x: sx, y: sy, w: sw, h: sh });
  // Dark (black) paint fills a large part of the region; a light paint still
  // produces crisp body/window edges against the smooth sky gradient.
  const carOk = darkRatio >= .02 || edgeRatio >= .015;
  let carTile: string | undefined;
  let carRect: Rect | undefined;
  if (carOk) {
    const region = visibleCropRect(rect, viewport.width, viewport.height);
    if (region) {
      const cx = Math.max(0, Math.floor(region.x * kx)), cy = Math.max(0, Math.floor(region.y * ky));
      const cw = Math.min(image.naturalWidth - cx, Math.ceil(region.w * kx));
      const ch = Math.min(image.naturalHeight - cy, Math.ceil(region.h * ky));
      if (cw > 8 && ch > 8) {
        const crop = document.createElement('canvas');
        crop.width = cw;
        crop.height = ch;
        const cropContext = crop.getContext('2d');
        if (cropContext) {
          cropContext.drawImage(image, cx, cy, cw, ch, 0, 0, cw, ch);
          carTile = crop.toDataURL('image/jpeg', .86);
          carRect = { x: cx / kx, y: cy / ky, w: cw / kx, h: ch / ky };
        }
      }
    }
  }
  return { carOk, darkRatio, edgeRatio, carTile, carRect };
}

// A native bitmap bakes the whole page layout at capture time. Home now keeps
// its layout alive while covered (the vehicle surfaces stay mounted), and the
// driving notice / status row can appear or disappear while another page is
// open. Reusing an older bitmap then paints a page whose cards sit tens of
// pixels away from the live DOM, which read as the whole home jumping down on
// leave and up on return. Stamp a few layout anchors and only reuse a bitmap
// (or car crop) whose layout still matches.
export function pageLayoutStamp(viewport?: HTMLElement | null): string {
  const view = viewport ?? document.querySelector<HTMLElement>('.app-view');
  const scroll = view?.scrollTop ?? 0;
  const part = (selector: string) => {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el || el.closest('.swipe-back-snapshot')) return '-';
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return '-';
    return `${Math.round(r.top + scroll)}:${Math.round(r.height)}`;
  };
  return [part('.vehicle-surfaces'), part('.home .hero'), part('.home-cards'), part('.home-entries'), part('.page')].join('|');
}

// The car crop only depends on the hero/model slot, not on cards below it, so
// a notice appearing under the hero must not discard a perfectly aligned crop.
export function modelLayoutStamp(viewport?: HTMLElement | null): string {
  const view = viewport ?? document.querySelector<HTMLElement>('.app-view');
  const scroll = view?.scrollTop ?? 0;
  const rect = visibleModelRect();
  if (!rect) return '-';
  return `${Math.round(rect.x)}:${Math.round(rect.y + scroll)}:${Math.round(rect.w)}:${Math.round(rect.h)}`;
}

type GoodCar = { tile: string; rect: Rect; scope: string; width: number; route: string; stamp?: string };
// Keep one crop per route. Captures taken while another page is open (charging,
// climate, ...) must never overwrite the home crop: an empty or unrelated
// region analysed there would otherwise make the home return patch disappear.
const goodCars = new Map<string, GoodCar>();
const maxGoodCars = 8;

export function rememberGoodCar(check: ModelCheck, rect: Rect | null, scope: string, viewportWidth: number, route: string, stamp?: string) {
  if (!rect || !check.carOk || !check.carTile) return;
  const area = check.carRect ?? rect;
  goodCars.delete(route);
  goodCars.set(route, { tile: check.carTile, rect: { ...area }, scope, width: viewportWidth, route, stamp });
  while (goodCars.size > maxGoodCars) {
    const oldest = goodCars.keys().next().value;
    if (oldest === undefined) break;
    goodCars.delete(oldest);
  }
}

// Sub-pixel layout shifts between capture and return (a settling hero, a
// rounding difference at 3x) must not discard the patch; the crop is still in
// the right place. Genuine layout changes still reject it. On the first frames
// of a return the model may still report `loading`, so there is no live rect to
// measure: the same-route/theme/width crop is still the right bridge until the
// WebGL canvas paints, and rejecting it exposed a ~250ms blank car.
function sameStamp(captured: string, current: string) {
  if (captured === current || current === '-') return true;
  if (captured === '-') return false;
  const a = captured.split(':').map(Number), b = current.split(':').map(Number);
  if (a.length !== 4 || b.length !== 4 || a.some(value => !Number.isFinite(value)) || b.some(value => !Number.isFinite(value))) return false;
  return a.every((value, index) => Math.abs(value - b[index]) <= 3);
}

// A crop taken on the Appearance page (which includes its HUD and hero frame)
// must never be pasted onto a Mine-page transition preview. Scope the cached
// patch to the route it was captured from, and to the layout it was cropped at.
export function goodCarPatch(scope: string, viewportWidth: number, route: string, stamp?: string): { tile: string; rect: Rect } | undefined {
  const goodCar = goodCars.get(route);
  if (!goodCar || goodCar.scope !== scope || goodCar.width !== viewportWidth || goodCar.route !== route) return undefined;
  if (stamp !== undefined && goodCar.stamp !== undefined && !sameStamp(goodCar.stamp, stamp)) return undefined;
  return { tile: goodCar.tile, rect: goodCar.rect };
}

export function applyModelPatch(page: HTMLElement, tile: string, rect: Rect, className = 'swipe-back-car-patch') {
  if (!tile || rect.w <= 0 || rect.h <= 0 || page.querySelector('.' + className)) return;
  const patch = document.createElement('div');
  patch.className = className;
  patch.setAttribute('aria-hidden', 'true');
  patch.style.cssText = `position:absolute;left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px;` +
    `background-image:url("${tile}");background-size:100% 100%;pointer-events:none;z-index:10000;`;
  page.append(patch);
}

// Patch a live hero element directly (`.home-model` is already positioned via
// `.vehicle-scene`), so the return transition can cover a WebGL frame that has
// not repainted yet without depending on the app-view's positioning context.
export function applyModelInset(host: HTMLElement, tile: string, rect: Rect, className = 'page-return-car-patch') {
  if (!tile || rect.w <= 0 || rect.h <= 0 || host.querySelector('.' + className)) return;
  // Place the tile at the exact viewport area it was cropped from instead of
  // stretching it over the whole host: the host starts above the screen, so an
  // inset:0 paste moved the hero text up and doubled it over the live page.
  const box = host.getBoundingClientRect();
  const patch = document.createElement('div');
  patch.className = className;
  patch.setAttribute('aria-hidden', 'true');
  patch.style.cssText = `position:absolute;left:${rect.x - box.left}px;top:${rect.y - box.top}px;` +
    `width:${rect.w}px;height:${rect.h}px;background-image:url("${tile}");background-size:100% 100%;pointer-events:none;z-index:10000;`;
  host.append(patch);
}

export function removeModelPatch(page: ParentNode, className = 'swipe-back-car-patch') {
  page.querySelectorAll('.' + className).forEach(node => node.remove());
}
