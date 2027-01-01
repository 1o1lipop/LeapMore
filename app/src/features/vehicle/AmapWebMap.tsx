import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { requestCenter, staticMapUrl } from './mapSources';
import { project } from './amapProjection';
import type { MapTone } from './mapDarkTone';
import { bakeMapTone, tonedMapImage } from './mapToneRaster';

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

// On iOS the tone is baked into the raster (see mapToneRaster.ts) instead of a
// live CSS filter, which WebKit drops when the tile layer is promoted or moved.
// `tone: 'none'` (original day palette) keeps the plain AMap image.
export function AmapWebMap({ apiKey, view, preview, dragging, fallback, tone }: {
  apiKey: string; view: Viewport; preview: boolean; dragging: boolean; fallback: () => ReactNode; tone: MapTone;
}) {
  const [loaded, setLoaded] = useState<Viewport>();
  // A cached preview bitmap keeps its original tone until the new tone is baked;
  // otherwise switching theme leaves the mini map light on a dark detail page.
  const [loadedTone, setLoadedTone] = useState<MapTone>(tone);
  const [pending, setPending] = useState<Viewport>();
  const [retryAt, setRetryAt] = useState(0);
  const [baked, setBaked] = useState<{ key: string; url: string }>();
  const [bakeOff, setBakeOff] = useState(false);
  const toneWanted = tone !== 'none' && bakeMapTone();
  const bake = toneWanted && !bakeOff;
  // Small zoom increases keep the same source level so the street labels get larger too.
  const zoom = Math.min(maxImageZoom, Math.round(view.zoom));
  const scale = 2 ** (zoom - view.zoom);
  const w = view.width * scale, h = view.height * scale;
  const width = Math.min(imageLimit, Math.ceil((w + padding) / grid) * grid);
  const height = Math.min(imageLimit, Math.ceil((h + padding) / grid) * grid);
  const centerX = view.x * scale + w / 2, centerY = view.y * scale + h / 2;
  const x = (width - w >= grid ? Math.round(centerX / grid) * grid : centerX) - width / 2;
  const y = (height - h >= grid ? Math.round(centerY / grid) * grid : centerY) - height / 2;
  const toneMismatch = !!loaded && loadedTone !== tone;
  const visible = !!loaded && !toneMismatch && Math.abs(loaded.zoom - view.zoom) <= 1 && covers(imagePlacement(loaded, view), view);
  const awaitingViewport = !visible || loaded?.zoom !== zoom;
  const canRequest = view.width > 0 && view.height > 0 && view.zoom - zoom <= .5 && w <= imageLimit && h <= imageLimit;
  // When the toned copy cannot be produced on iOS, show the toned tile grid
  // instead of falling back to a live filter that WebKit may ignore.
  const showFallback = (toneMismatch && !bake) ||
    (!visible && (!canRequest || retryAt > 0 || (!preview && !!loaded))) || (toneWanted && bakeOff);

  useEffect(() => {
    if (dragging || !canRequest || !awaitingViewport || pending || (preview && retryAt) || (toneWanted && bakeOff)) return;
    const timer = window.setTimeout(() => setPending({ zoom, x, y, width, height }), Math.max(300, retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [dragging, canRequest, awaitingViewport, pending, preview, retryAt, toneWanted, bakeOff, zoom, x, y, width, height]);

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
    void tonedMapImage(staticMapUrl(image, apiKey), tone, 'jpeg').then(reply => {
      if (reply.width !== image.width * 2 || reply.height !== image.height * 2) throw new Error('地图尺寸异常');
      if (!active) return;
      setBaked({ key: imageKey(image), url: reply.url });
      setLoaded(image);
      setLoadedTone(tone);
      setPending(undefined);
    }).catch(() => { if (active) setBakeOff(true); });
    return () => { active = false; };
  }, [pending, bake, tone, apiKey]);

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
    {toneWanted && bakeOff ? null : [loaded, pending].map(image => {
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
          if (covers(imagePlacement(image, view), view)) { setLoaded(image); setLoadedTone(tone); }
          setPending(undefined);
        }} onError={() => { if (image === pending) retryLater(); }} />;
    })}
  </>;
}
