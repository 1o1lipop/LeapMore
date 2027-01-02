export const mapChoices = ['vector', 'satellite', 'dark', 'system'] as const;
export type MapChoice = typeof mapChoices[number];
export type MapStyle = Exclude<MapChoice, 'system'>;

export function resolveMapStyle(choice: MapChoice, appearance: 'dark' | 'light'): MapStyle {
  return choice === 'system' ? appearance === 'dark' ? 'dark' : 'vector' : choice;
}

// Match #amap-paper-dark in index.html in sRGB, also on WebViews without
// CanvasRenderingContext2D.filter. Apply before painting the pin.
export function darkenMapPixels(data: Uint8ClampedArray) {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    data[i] = .68 * r - 1.42 * g - .1 * b + .93 * 255;
    data[i + 1] = -.82 * g - .08 * b + 1.02 * 255;
    data[i + 2] = .1 * r - 1.27 * g + .27 * b + 1.08 * 255;
  }
}
