// AMap only ships a warm day raster. The app retones it in two ways:
// - CSS filters on `.amap-tiles` (see `src/app.css`):
//   * original palette dark: `invert(.86) hue-rotate(170deg) saturate(.75)`
//   * soft palette light / dark: the SVG matrices in `index.html`
// - pixel transforms baked into the raster (below), used on iOS where WebKit
//   drops a descendant CSS/SVG filter while layers are moved or promoted.
// Both paths must produce identical sRGB values. The CSS filter pipeline
// clamps after every function; an SVG matrix clamps once at the end.
const COS = Math.cos(170 * Math.PI / 180);
const SIN = Math.sin(170 * Math.PI / 180);
const HUE = [
  [0.213 + COS * 0.787 - SIN * 0.213, 0.715 - COS * 0.715 - SIN * 0.715, 0.072 - COS * 0.072 + SIN * 0.928],
  [0.213 - COS * 0.213 + SIN * 0.143, 0.715 + COS * 0.285 + SIN * 0.140, 0.072 - COS * 0.072 - SIN * 0.283],
  [0.213 - COS * 0.213 - SIN * 0.787, 0.715 - COS * 0.715 + SIN * 0.715, 0.072 + COS * 0.928 + SIN * 0.072],
];
const SATURATE = 0.75;
const SAT = [
  [0.213 + 0.787 * SATURATE, 0.715 - 0.715 * SATURATE, 0.072 - 0.072 * SATURATE],
  [0.213 - 0.213 * SATURATE, 0.715 + 0.285 * SATURATE, 0.072 - 0.072 * SATURATE],
  [0.213 - 0.213 * SATURATE, 0.715 - 0.715 * SATURATE, 0.072 + 0.928 * SATURATE],
];
// `#amap-paper-light` / `#amap-paper-dark` feColorMatrix (row-major, values + offset column).
const PAPER_LIGHT = [
  [1.39, -0.53, 0.20, -0.095],
  [0.12, 0.99, -0.04, -0.079],
  [0.27, 0.12, 0.69, -0.052],
];
const PAPER_DARK = [
  [0.68, -1.42, -0.1, 0.93],
  [0, -0.82, -0.08, 1.02],
  [0.1, -1.27, 0.27, 1.08],
];
const clamp = (value: number) => value < 0 ? 0 : value > 1 ? 1 : value;
export type MapTone = 'none' | 'paper-light' | 'paper-dark' | 'night';

function applyMatrix(data: Uint8ClampedArray, matrix: number[][]) {
  const [rr, rg, rb, ro] = matrix[0];
  const [gr, gg, gb, go] = matrix[1];
  const [br, bg, bb, bo] = matrix[2];
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    data[i] = Math.round(clamp(rr * r + rg * g + rb * b + ro) * 255);
    data[i + 1] = Math.round(clamp(gr * r + gg * g + gb * b + go) * 255);
    data[i + 2] = Math.round(clamp(br * r + bg * g + bb * b + bo) * 255);
    data[i + 3] = 255;
  }
}

export function toneMapPixels(data: Uint8ClampedArray, tone: MapTone) {
  if (tone === 'none') return data;
  if (tone === 'paper-light') { applyMatrix(data, PAPER_LIGHT); return data; }
  if (tone === 'paper-dark') { applyMatrix(data, PAPER_DARK); return data; }
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    // invert(.86): c' = c * (1 - 2a) + a
    const r0 = clamp(r * -0.72 + 0.86);
    const g0 = clamp(g * -0.72 + 0.86);
    const b0 = clamp(b * -0.72 + 0.86);
    // hue-rotate(170deg)
    const r1 = clamp(HUE[0][0] * r0 + HUE[0][1] * g0 + HUE[0][2] * b0);
    const g1 = clamp(HUE[1][0] * r0 + HUE[1][1] * g0 + HUE[1][2] * b0);
    const b1 = clamp(HUE[2][0] * r0 + HUE[2][1] * g0 + HUE[2][2] * b0);
    // saturate(.75)
    data[i] = Math.round(clamp(SAT[0][0] * r1 + SAT[0][1] * g1 + SAT[0][2] * b1) * 255);
    data[i + 1] = Math.round(clamp(SAT[1][0] * r1 + SAT[1][1] * g1 + SAT[1][2] * b1) * 255);
    data[i + 2] = Math.round(clamp(SAT[2][0] * r1 + SAT[2][1] * g1 + SAT[2][2] * b1) * 255);
    data[i + 3] = 255;
  }
  return data;
}

// Kept for callers and tests that only distinguish the two dark palettes.
export function darkenMapPixels(data: Uint8ClampedArray, soft = false) {
  return toneMapPixels(data, soft ? 'paper-dark' : 'night');
}
