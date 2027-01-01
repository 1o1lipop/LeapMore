import roads from '../../data/roadIllustration.json';

// The demo and desktop widget share this schematic illustration, never a real route.
export function DemoRoads() {
  return <svg className="demo-roads" preserveAspectRatio="xMidYMid slice" aria-hidden="true" width="354" height="198" viewBox="0 0 354 198" fill="none">
    {roads.map(({ role, width, light, path }) => {
      const color = 'var(--map-' + role + ',' + light + ')';
      return <path key={role + width} d={path} fill={width ? 'none' : color}
        stroke={width ? color : undefined} strokeWidth={width} strokeLinejoin="round" strokeLinecap="round" />;
    })}
  </svg>;
}

// A pre-decoded raster backing for the home mini map. When the vehicle tab is
// restored from `hidden`, WebKit repaints this inline SVG's long road paths on
// the main thread (visible as a ~0.45s blank card). A cached data-URI image
// composites from the image cache on the first frame instead.
const rasterCache: Record<'light' | 'dark', string> = { light: '', dark: '' };
export function demoRoadsDataUri(dark: boolean) {
  const key = dark ? 'dark' : 'light';
  if (rasterCache[key]) return rasterCache[key];
  const paths = roads.map(({ width, light, dark: night, path }) => {
    const color = dark ? night : light;
    return `<path d="${path}" fill="${width ? 'none' : color}" stroke="${width ? color : 'none'}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="354" height="198" viewBox="0 0 354 198">${paths}</svg>`;
  return rasterCache[key] = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
