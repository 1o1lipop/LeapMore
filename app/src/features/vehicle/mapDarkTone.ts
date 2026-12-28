// AMap only ships a day raster. The app darkens it with a CSS filter applied
// to `.amap-tiles` (see `src/app.css`):
// - original palette: `invert(.86) hue-rotate(170deg) saturate(.75)`
// - soft palette: the SVG matrix `#amap-paper-dark` in `index.html`
// WebKit drops that descendant filter while an ancestor is translated, which
// makes the map flash to daylight during a tab swipe. Bake the exact same
// colour transform into the preview raster so the dark tone survives the
// gesture. Values are sRGB, matching the CSS filter pipeline (each step clamps
// before the next one runs; the SVG matrix clamps once at the end).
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
// `#amap-paper-dark` feColorMatrix (row-major, values + offset column).
const PAPER = [
  [0.68, -1.42, -0.1, 0.93],
  [0, -0.82, -0.08, 1.02],
  [0.1, -1.27, 0.27, 1.08],
];
const clamp = (value: number) => value < 0 ? 0 : value > 1 ? 1 : value;

export function darkenMapPixels(data: Uint8ClampedArray, soft = false) {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    if (soft) {
      for (let c = 0; c < 3; c++) {
        const [mr, mg, mb, offset] = PAPER[c];
        data[i + c] = Math.round(clamp(mr * r + mg * g + mb * b + offset) * 255);
      }
    } else {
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
    }
    data[i + 3] = 255;
  }
  return data;
}
