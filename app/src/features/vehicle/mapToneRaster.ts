import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { toneMapPixels, type MapTone } from './mapDarkTone';

// WebKit on iOS drops a `url(#svg)` or descendant CSS filter as soon as the
// map tile layer is promoted / moved (detail page open, back to home, tab
// swipe). The map then falls back to the warm AMap day raster — and keeps it
// for every other tile layer in the same document. Bake the exact colour
// transform into the raster instead so the tone never depends on a live CSS
// filter. Android and the web build keep the CSS filter pipeline.
export const bakeMapTone = () => Capacitor.getPlatform() === 'ios';

export function mapToneFor(mapStyle: 'vector' | 'satellite' | 'dark', soft: boolean): MapTone {
  if (mapStyle === 'satellite') return 'none';
  if (mapStyle === 'dark') return soft ? 'paper-dark' : 'night';
  return soft ? 'paper-light' : 'none';
}

export type TonedImage = { url: string; width: number; height: number };
const limit = 64;
const cache = new Map<string, Promise<TonedImage>>();

function imageSource(base64: string) {
  // CapacitorHttp returns array buffers base64-encoded. Sniff the magic bytes
  // so JPEG responses are not mislabelled as PNG.
  const head = atob(base64.slice(0, 8));
  const jpeg = head.charCodeAt(0) === 0xff && head.charCodeAt(1) === 0xd8;
  const webp = head.slice(0, 4) === 'RIFF' && head.slice(8, 12) === 'WEBP';
  return (jpeg ? 'data:image/jpeg;base64,' : webp ? 'data:image/webp;base64,' : 'data:image/png;base64,') + base64;
}

async function fetchImage(url: string) {
  let source = '', blobUrl = '';
  try {
    const reply = await CapacitorHttp.get({ url, responseType: 'arraybuffer', connectTimeout: 5000, readTimeout: 6000 });
    if (reply.status === 200 && typeof reply.data === 'string') source = imageSource(reply.data);
  } catch {}
  if (!source) {
    // Web fallback: AMap serves `access-control-allow-origin: *` on both map
    // tiles and the static map endpoint.
    const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('地图暂不可用');
    blobUrl = URL.createObjectURL(await response.blob());
    source = blobUrl;
  }
  const image = new Image();
  image.referrerPolicy = 'no-referrer';
  image.src = source;
  try { await image.decode(); }
  catch (error) { if (blobUrl) URL.revokeObjectURL(blobUrl); throw error; }
  return { image, release: () => { if (blobUrl) URL.revokeObjectURL(blobUrl); } };
}

async function rasterize(url: string, tone: MapTone, format: 'jpeg' | 'png'): Promise<TonedImage> {
  const { image, release } = await fetchImage(url);
  try {
    const width = image.naturalWidth, height = image.naturalHeight;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('画布不可用');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, width, height);
    toneMapPixels(pixels.data, tone);
    context.putImageData(pixels, 0, 0);
    const url2 = format === 'png' ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', .88);
    return { url: url2, width, height };
  } finally { release(); }
}

const pendingFor = (url: string, tone: MapTone, format: 'jpeg' | 'png') => {
  const key = tone + '|' + format + '|' + url;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const pending = rasterize(url, tone, format).catch(error => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, pending);
  if (cache.size > limit) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return pending;
};

// Returns the retoned copy of a raster (AMap tile or static map). Resolves to
// a data URL plus its natural size so callers can validate the response.
export function tonedMapImage(url: string, tone: MapTone, format: 'jpeg' | 'png' = 'jpeg') {
  if (tone === 'none') return Promise.resolve({ url, width: 0, height: 0 });
  return pendingFor(url, tone, format);
}
