import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { appleMap } from '../../platform/appleMap';
import widgetPalette from '../../data/widgetPalette.json';
import { mapTiles } from './mapSources';
import { project } from './amapProjection';
import { tintWidgetMap, widgetRgb } from './widgetMapTint';

async function decode(encoded: string) {
  const image = new Image();
  image.src = 'data:image/png;base64,' + encoded;
  await image.decode();
  return image;
}

// The desktop receives the pin and streets as a single image. Keep these
// fractions in sync with native rendering when cropping to a launcher size.
export const widgetMapAnchor = { x: .74, y: .60 };
// Bump when raster tone or resolution changes so a surviving WebView drops its cached AMap.
export const widgetMapRevision = 8;

// Publish one 3x raster with the same anchor fractions as native rendering.
// The launcher doesn't need coordinates, a Key or a network connection.
export async function widgetMapSnapshot(lat: number, lon: number, apple: boolean, dark: boolean) {
  const canvas = document.createElement('canvas');
  const factor = 3;
  const width = canvas.width = 320 * factor, height = canvas.height = 252 * factor;
  const ctx = canvas.getContext('2d')!;
  const x = Math.round(width * widgetMapAnchor.x), y = Math.round(height * widgetMapAnchor.y);
  const ios = Capacitor.getPlatform() === 'ios';
  const zoom = 18;
  if (apple) {
    // MapKit renders options.scale = 2 (2 source pixels per zoom-18 point).
    // Drawing at factor / 2 canvas pixels per point keeps the previous
    // geographic frame while giving 3x device density from the native pixels.
    // Apple MapKit already renders a native dark/light basemap, so keep its own
    // theme instead of re-toning it. Only AMap's day-only tiles need tinting.
    const shot = await appleMap.snapshot({ lat, lon, zoom, width: 1152, height: 768, satellite: false, dark });
    const image = await decode(shot.image);
    const density = factor / 2;
    const dx = shot.x * density - x, dy = shot.y * density - y;
    if (dx < 0 || dy < 0 || dx + width > shot.width * density || dy + height > shot.height * density) throw Error('地图范围不足');
    ctx.drawImage(image, -dx, -dy, shot.width * density, shot.height * density);
  } else {
    // AMap vector tiles cap at zoom 18. Painting one canvas pixel per world
    // pixel (factor at 3x) frames a ~190 m window, matching the zoom the old
    // 2x snapshots showed; factor / 4 covered ~760 m and the pin looked lost
    // among whole neighbourhoods inside the widget.
    // mapTiles works in world pixels (see AmapView), so keep the origin in that
    // space and only scale when painting: scaling the origin itself requested
    // the wrong tiles and left gaps between them (the raster looked like an
    // empty checkerboard inside the widget).
    const density = factor;
    const center = project(lat, lon, zoom);
    const tiles = mapTiles('vector', zoom, center.x - x / density, center.y - y / density,
      width / density, height / density);
    await Promise.all(tiles.map(async tile => {
      const reply = await CapacitorHttp.get({ url: tile.src, responseType: 'arraybuffer', connectTimeout: 5000, readTimeout: 6000 });
      if (reply.status !== 200 || typeof reply.data !== 'string') throw new Error('地图暂不可用');
      ctx.drawImage(await decode(reply.data), tile.left * density, tile.top * density, 256 * density, 256 * density);
    }));
  }
  if (ios && !apple && dark) {
    const pixels = ctx.getImageData(0, 0, width, height);
    tintWidgetMap(pixels.data, widgetRgb(widgetPalette.dark.overview), true);
    ctx.putImageData(pixels, 0, 0);
  }
  for (const [radius, color] of [[36, '#1766ca33'], [21, '#ffffff'], [14, '#1166d6']] as const) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  return canvas.toDataURL('image/jpeg', .92).split(',')[1];
}
