/**
 * Roof LiDAR detection from an official 45° vehicle render.
 *
 * B10 renders exist in two angles:
 * - the side-front render (2025 style) shows the LiDAR as a small step on the
 *   top contour of the roof;
 * - the higher angle render (2027 style) keeps the contour smooth, but the
 *   black LiDAR pod shows up as a dark block right under the roof line.
 *
 * The classifier only answers when it can read the image reliably; otherwise it
 * returns null so callers can fall back to the trim based rule.
 */
export type RoofLidar = boolean | null;

const MAX_SIDE = 640;
const NORM_WIDTH = 600;
const STORE_KEY = 'leapmore.lidarVision.v1';
const memory = new Map<string, Promise<RoofLidar>>();

function readStore(): Record<string, boolean> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeStore(url: string, value: boolean) {
  try {
    const data = readStore();
    data[url] = value;
    const keys = Object.keys(data);
    for (const key of keys.slice(0, Math.max(0, keys.length - 40))) delete data[key];
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
  } catch {
    // Storage can be unavailable (private mode / quota); memory cache still works.
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image'));
    img.src = url;
  });
}

function cornerColor(data: Uint8ClampedArray, width: number, height: number) {
  const size = 5;
  const channels: number[][] = [[], [], []];
  for (const [ox, oy] of [[0, 0], [width - size, 0], [0, height - size], [width - size, height - size]]) {
    for (let y = oy; y < oy + size; y++) {
      for (let x = ox; x < ox + size; x++) {
        const i = (y * width + x) * 4;
        channels[0]!.push(data[i]!);
        channels[1]!.push(data[i + 1]!);
        channels[2]!.push(data[i + 2]!);
      }
    }
  }
  return channels.map(list => list.sort((a, b) => a - b)[list.length >> 1]!) as [number, number, number];
}

function movingAverage(src: Float64Array, win: number) {
  const out = new Float64Array(src.length);
  const half = win >> 1;
  for (let i = 0; i < src.length; i++) {
    let sum = 0;
    for (let j = i - half; j <= i + half; j++) sum += src[j < 0 ? 0 : j >= src.length ? src.length - 1 : j]!;
    out[i] = sum / win;
  }
  return out;
}

function analyze(img: HTMLImageElement): RoofLidar {
  const naturalW = img.naturalWidth, naturalH = img.naturalHeight;
  if (naturalW < 160 || naturalH < 100) return null;
  const scale = Math.min(1, MAX_SIDE / Math.max(naturalW, naturalH));
  const cw = Math.max(1, Math.round(naturalW * scale));
  const ch = Math.max(1, Math.round(naturalH * scale));
  const work = document.createElement('canvas');
  work.width = cw; work.height = ch;
  const wx = work.getContext('2d', { willReadFrequently: true });
  if (!wx) return null;
  wx.drawImage(img, 0, 0, cw, ch);
  let pixels: ImageData;
  try { pixels = wx.getImageData(0, 0, cw, ch); } catch { return null; }
  const data = pixels.data;

  // Transparent product renders expose the car through alpha; photos and JPEG
  // renders need a background colour taken from the image corners.
  let transparentSamples = 0, samples = 0;
  for (let i = 3; i < data.length; i += 28) { samples++; if (data[i]! < 128) transparentSamples++; }
  if (!samples) return null;
  const alphaBackground = transparentSamples / samples > 0.05;
  const bg = alphaBackground ? null : cornerColor(data, cw, ch);
  const foreground = (i: number) => alphaBackground
    ? data[i + 3]! > 128
    : bg !== null && Math.abs(data[i]! - bg[0]) + Math.abs(data[i + 1]! - bg[1]) + Math.abs(data[i + 2]! - bg[2]) > 45;

  let x0 = cw, x1 = -1, y0 = ch, y1 = -1;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (!foreground((y * cw + x) * 4)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const W = x1 - x0 + 1, H = y1 - y0 + 1;
  if (x1 < 0 || W < cw * 0.25 || W < 100 || H < ch * 0.1) return null;
  const aspect = H / W;
  if (aspect < 0.18 || aspect > 0.85) return null;

  // Normalise the car bounding box to 600 px wide so thresholds are size independent.
  const nw = NORM_WIDTH, nh = Math.max(1, Math.round(H * nw / W));
  const norm = document.createElement('canvas');
  norm.width = nw; norm.height = nh;
  const nx = norm.getContext('2d', { willReadFrequently: true });
  if (!nx) return null;
  nx.drawImage(work, x0, y0, W, H, 0, 0, nw, nh);
  let normalized: ImageData;
  try { normalized = nx.getImageData(0, 0, nw, nh); } catch { return null; }
  const nd = normalized.data;

  const isCar = (x: number, y: number) => {
    const i = (y * nw + x) * 4;
    return alphaBackground ? nd[i + 3]! > 128
      : bg !== null && Math.abs(nd[i]! - bg[0]) + Math.abs(nd[i + 1]! - bg[1]) + Math.abs(nd[i + 2]! - bg[2]) > 45;
  };
  const lum = (x: number, y: number) => {
    const i = (y * nw + x) * 4;
    return 0.299 * nd[i]! + 0.587 * nd[i + 1]! + 0.114 * nd[i + 2]!;
  };

  const top = new Int16Array(nw).fill(-1);
  for (let x = 0; x < nw; x++) {
    for (let y = 0; y < nh; y++) {
      if (isCar(x, y)) { top[x] = y; break; }
    }
  }
  let missing = 0;
  for (let x = 0; x < nw; x++) if (top[x]! < 0) missing++;
  if (missing > nw * 0.12) return null;
  for (let x = 1; x < nw; x++) {
    if (top[x]! >= 0 && top[x - 1]! >= 0 && Math.abs(top[x]! - top[x - 1]!) > 150) return null;
  }
  // Fill rare empty columns from neighbours before smoothing.
  for (let x = 0; x < nw; x++) {
    if (top[x]! >= 0) continue;
    let l = x - 1; while (l >= 0 && top[l]! < 0) l--;
    let r = x + 1; while (r < nw && top[r]! < 0) r++;
    top[x] = l >= 0 ? top[l]! : r < nw ? top[r]! : 0;
  }

  const contour = new Float64Array(nw);
  for (let x = 0; x < nw; x++) contour[x] = top[x]!;
  const baseline = movingAverage(contour, 60);
  const residual = new Float64Array(nw);
  for (let x = 0; x < nw; x++) residual[x] = baseline[x]! - contour[x]!;
  const smooth = movingAverage(residual, 5);

  // 1. Side-front style: the LiDAR pod forms a short, sharp step on the roof line.
  const ROI_START = Math.round(nw * 0.32), ROI_END = Math.round(nw * 0.58);
  let maxPeak = 0;
  for (let x = ROI_START; x < ROI_END; x++) if (smooth[x]! > maxPeak) maxPeak = smooth[x]!;
  for (let i = ROI_START + 1; i < ROI_END - 1; i++) {
    const value = smooth[i]!;
    if (value < 2.5 || value < smooth[i - 1]! || value < smooth[i + 1]!) continue;
    const half = value / 2;
    let l = i; while (l > ROI_START && smooth[l]! > half) l--;
    let r = i; while (r < ROI_END - 1 && smooth[r]! > half) r++;
    const width = r - l;
    if (width >= 6 && width <= 35) return true;
  }

  // 2. Higher angle style: look for the dark LiDAR pod sitting right under the
  //    roof line between the windscreen top and the roof centre.
  const roofSamples: number[] = [];
  for (let x = 210; x <= 330; x += 3) {
    const t = top[x]!;
    for (let dy = 2; dy <= 8; dy++) {
      const y = t + dy;
      if (y >= nh || !isCar(x, y)) continue;
      roofSamples.push(lum(x, y));
    }
  }
  if (!roofSamples.length) return null;
  roofSamples.sort((a, b) => a - b);
  const roofLum = roofSamples[roofSamples.length >> 1]!;

  let darkColumns = 0, columns = 0;
  for (let x = 240; x < 312; x++) {
    columns++;
    const t = top[x]!;
    let run = 0;
    for (let dy = 2; dy <= 45; dy++) {
      const y = t + dy;
      if (y >= nh) break;
      if (isCar(x, y) && lum(x, y) < 85) {
        run++;
        if (run >= 3) {
          if (dy - 2 < 15) darkColumns++;
          break;
        }
      } else run = 0;
    }
  }
  const darkFraction = darkColumns / columns;

  if (aspect >= 0.44 || roofLum >= 168) {
    if (darkFraction >= 0.32) return true;
    if (darkFraction <= 0.24) return false;
    return null;
  }
  return maxPeak <= 2.5 ? false : null;
}

export function detectRoofLidar(url: string): Promise<RoofLidar> {
  if (!url || !/^(https?:|data:image\/)/i.test(url)) return Promise.resolve(null);
  const saved = readStore()[url];
  if (typeof saved === 'boolean') return Promise.resolve(saved);
  const cached = memory.get(url);
  if (cached) return cached;
  const job = loadImage(url)
    .then(img => analyze(img))
    .catch(() => null as RoofLidar)
    .then(result => {
      if (typeof result === 'boolean') writeStore(url, result);
      return result;
    });
  memory.set(url, job);
  if (memory.size > 24) memory.delete(memory.keys().next().value!);
  return job;
}
