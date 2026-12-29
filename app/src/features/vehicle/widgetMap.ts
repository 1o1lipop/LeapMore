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
export const widgetMapRevision = 5;

// Publish one 2x raster with the same anchor fractions as native rendering.
// The launcher doesn't need coordinates, a Key or a network connection.
export async function widgetMapSnapshot(lat: number, lon: number, apple: boolean, dark: boolean) {
  const canvas = document.createElement('canvas');
  const width = canvas.width = 640, height = canvas.height = 504;
  const factor = 2;
  const ctx = canvas.getContext('2d')!;
  const x = Math.round(width * widgetMapAnchor.x), y = Math.round(height * widgetMapAnchor.y);
  const ios = Capacitor.getPlatform() === 'ios';
  if (apple) {
    // Same geographic bounds as zoom 16 / 512x336 at double the point density.
    // MapKit renders options.scale = 2, so copy its full-resolution pixels into
    // the 2x canvas instead of downsampling them.
    // Apple MapKit already renders a native dark/light basemap, so keep its own
    // theme instead of re-toning it. Only AMap's day-only tiles need tinting.
    const shot = await appleMap.snapshot({ lat, lon, zoom: 17, width: 1024, height: 672, satellite: false, dark });
    const image = await decode(shot.image);
    const dx = shot.x * factor - x, dy = shot.y * factor - y;
    if (dx < 0 || dy < 0 || dx + width > shot.width * factor || dy + height > shot.height * factor) throw Error('地图范围不足');
    ctx.drawImage(image, -dx, -dy, shot.width * factor, shot.height * factor);
  } else {
    const center = project(lat, lon, 17);
    const tiles = mapTiles('vector', 17, Math.round(center.x) - x, Math.round(center.y) - y, width - 1, height - 1);
    await Promise.all(tiles.map(async tile => {
      const reply = await CapacitorHttp.get({ url: tile.src, responseType: 'arraybuffer', connectTimeout: 5000, readTimeout: 6000 });
      if (reply.status !== 200 || typeof reply.data !== 'string') throw new Error('地图暂不可用');
      ctx.drawImage(await decode(reply.data), tile.left, tile.top, 256, 256);
    }));
  }
  if (ios && !apple && dark) {
    const pixels = ctx.getImageData(0, 0, width, height);
    tintWidgetMap(pixels.data, widgetRgb(widgetPalette.dark.overview), true);
    ctx.putImageData(pixels, 0, 0);
  }
  for (const [radius, color] of [[34, '#1766ca33'], [20, '#ffffff'], [14, '#1166d6']] as const) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  return canvas.toDataURL('image/jpeg', .92).split(',')[1];
}
