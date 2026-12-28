import { useEffect, useLayoutEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { requestCenter, staticMapUrl } from './mapSources';
import { project } from './amapProjection';
import { darkenMapPixels } from './mapDarkTone';

export type Viewport = { zoom: number; x: number; y: number; width: number; height: number };
const padding = 192;
const grid = 64;
const imageLimit = 1024;
// Request zoom 16 is the highest level at which scale=2 doubles the pixel density.
const maxImageZoom = 17;

function imagePlacement(image: Viewport, view: Viewport) {
  const scale = 2 ** (view.zoom - image.zoom);
  return { left: image.x * scale - view.x, top: image.y * scale - view.y,
    width: image.width * scale, height: image.height * scale };
}

function covers(image: ReturnType<typeof imagePlacement>, view: Viewport) {
  return image.left <= 0 && image.top <= 0 && image.left + image.width >= view.width && image.top + image.height >= view.height;
}

const imageKey = (image: Viewport) => `${image.zoom}/${image.x}/${image.y}/${image.width}/${image.height}`;

function imageSource(base64: string) {
  // CapacitorHttp returns array buffers base64-encoded. Sniff the magic bytes
  // so JPEG responses are not mislabelled as PNG.
  const head = atob(base64.slice(0, 8));
  const jpeg = head.charCodeAt(0) === 0xff && head.charCodeAt(1) === 0xd8;
  return (jpeg ? 'data:image/jpeg;base64,' : 'data:image/png;base64,') + base64;
}

// WebKit drops the dark CSS filter on tiles while the page is translated, so
// the home preview swaps the AMap raster for a pre-toned copy fetched through
// the native bridge. Falls back to the filtered <img> when that request fails.
async function bakedDarkMap(url: string, width: number, height: number, soft: boolean) {
  const reply = await CapacitorHttp.get({ url, responseType: 'arraybuffer', connectTimeout: 5000, readTimeout: 6000 });
  if (reply.status !== 200 || typeof reply.data !== 'string') throw new Error('地图暂不可用');
  const image = new Image();
  image.src = imageSource(reply.data);
  await image.decode();
  if (image.naturalWidth !== width || image.naturalHeight !== height) throw new Error('地图尺寸异常');
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('画布不可用');
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  darkenMapPixels(pixels.data, soft);
  context.putImageData(pixels, 0, 0);
  return canvas.toDataURL('image/jpeg', .88);
}

export function AmapWebMap({ apiKey, view, preview, dragging, fallback, dark = false, soft = false, onDarkBaked }: {
  apiKey: string; view: Viewport; preview: boolean; dragging: boolean; fallback: () => ReactNode;
  dark?: boolean; soft?: boolean; onDarkBaked?: (baked: boolean) => void;
}) {
  const [loaded, setLoaded] = useState<Viewport>();
  const [pending, setPending] = useState<Viewport>();
  const [retryAt, setRetryAt] = useState(0);
  const [baked, setBaked] = useState<{ key: string; url: string }>();
  const [bakeOff, setBakeOff] = useState(false);
  const bake = preview && dark && Capacitor.getPlatform() === 'ios' && !bakeOff;
  // Small zoom increases keep the same source level so the street labels get larger too.
  const zoom = Math.min(maxImageZoom, Math.round(view.zoom));
  const scale = 2 ** (zoom - view.zoom);
  const w = view.width * scale, h = view.height * scale;
  const width = Math.min(imageLimit, Math.ceil((w + padding) / grid) * grid);
  const height = Math.min(imageLimit, Math.ceil((h + padding) / grid) * grid);
  const centerX = view.x * scale + w / 2, centerY = view.y * scale + h / 2;
  const x = (width - w >= grid ? Math.round(centerX / grid) * grid : centerX) - width / 2;
  const y = (height - h >= grid ? Math.round(centerY / grid) * grid : centerY) - height / 2;
  const visible = !!loaded && Math.abs(loaded.zoom - view.zoom) <= 1 && covers(imagePlacement(loaded, view), view);
  const awaitingViewport = !visible || loaded?.zoom !== zoom;
  const canRequest = view.width > 0 && view.height > 0 && view.zoom - zoom <= .5 && w <= imageLimit && h <= imageLimit;
  const showFallback = !visible && (!canRequest || retryAt > 0 || (!preview && !!loaded));

  useEffect(() => {
    if (dragging || !canRequest || !awaitingViewport || pending || (preview && retryAt)) return;
    const timer = window.setTimeout(() => setPending({ zoom, x, y, width, height }), Math.max(300, retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [dragging, canRequest, awaitingViewport, pending, preview, retryAt, zoom, x, y, width, height]);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(retryLater, preview ? 4_000 : 12_000);
    return () => window.clearTimeout(timer);
  }, [pending, preview]);

  useEffect(() => {
    if (!pending || !bake) return;
    let active = true;
    const image = pending;
    setBaked(undefined);
    void bakedDarkMap(staticMapUrl(image, apiKey), image.width * 2, image.height * 2, soft).then(url => {
      if (!active) return;
      setBaked({ key: imageKey(image), url });
      setLoaded(image);
      setPending(undefined);
    }).catch(() => { if (active) setBakeOff(true); });
    return () => { active = false; };
  }, [pending, bake, soft, apiKey]);

  const toned = bake && !!loaded && !!baked && baked.key === imageKey(loaded);
  useLayoutEffect(() => { onDarkBaked?.(toned); }, [toned, onDarkBaked]);

  function retryLater() {
    setPending(undefined);
    setRetryAt(Date.now() + 60_000);
  }

  function placement(image: Viewport) {
    // Match the rounded request center and the SVG's fractional CSS dimensions.
    const { lat, lon } = requestCenter(image);
    const center = project(Number(lat), Number(lon), image.zoom);
    const box = imagePlacement({ ...image, x: center.x - image.width / 2, y: center.y - image.height / 2 }, view);
    if (preview) return box;
    return { left: 0, top: 0, width: image.width, height: image.height, transformOrigin: '0 0',
      transform: `translate3d(${box.left}px, ${box.top}px, 0) scale(${box.width / image.width})` };
  }

  return <>
    {showFallback && fallback()}
    {[loaded, pending].map(image => {
      if (!image) return null;
      const key = imageKey(image);
      if (bake) {
        if (image !== loaded || !baked || baked.key !== key) return null;
        return <img key={key} className="amap-key-image" src={baked.url} alt="" draggable={false}
          style={{ ...placement(image), visibility: visible ? 'visible' : 'hidden' }} />;
      }
      return <img key={key} className="amap-key-image" src={staticMapUrl(image, apiKey)} alt="" draggable={false} referrerPolicy="no-referrer"
        style={{ ...placement(image), visibility: image === loaded && visible ? 'visible' : 'hidden' }}
        onLoad={event => {
          if (image !== pending) return;
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (naturalWidth !== image.width * 2 || naturalHeight !== image.height * 2) { retryLater(); return; }
          // A response from before a drag must not replace a better frame.
          if (covers(imagePlacement(image, view), view)) setLoaded(image);
          setPending(undefined);
        }} onError={() => { if (image === pending) retryLater(); }} />;
    })}
  </>;
}
