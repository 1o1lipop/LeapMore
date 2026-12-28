export type Rgb = [number, number, number];

export function widgetRgb(hex: string): Rgb {
  const value = hex.replace('#', '');
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

// Native iOS widgets fade the map into the card's overview color. AMap only
// provides a day raster, so keep it untouched in light mode (streets, blocks
// and labels stay readable). In dark mode, collapse every land parcel to the
// exact overview color, keep white roads slightly lighter and turn dark map
// ink into readable light labels. That preserves location detail without
// leaving a lighter rectangle on the card.
export function tintWidgetMap(data: Uint8ClampedArray, base: Rgb, dark: boolean) {
  if (!dark) return data;
  const roadThreshold = .982;
  const roadLift = 1800;
  const inkThreshold = .85;
  const inkLift = 260;
  for (let i = 0; i < data.length; i += 4) {
    const light = (.299 * data[i] + .587 * data[i + 1] + .114 * data[i + 2]) / 255;
    const roads = Math.max(0, light - roadThreshold) * roadLift;
    const ink = Math.max(0, inkThreshold - light) * inkLift;
    const lift = Math.max(roads, ink);
    data[i] = Math.min(255, Math.round(base[0] + lift * .9));
    data[i + 1] = Math.min(255, Math.round(base[1] + lift * .98));
    data[i + 2] = Math.min(255, Math.round(base[2] + lift * 1.12));
    data[i + 3] = 255;
  }
  return data;
}
