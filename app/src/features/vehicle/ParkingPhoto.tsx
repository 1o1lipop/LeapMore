import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Sheet } from '../../ui/components';
import { useModelContext } from '../context';
import { Icon } from '../../ui/Icon';
import { imageSource } from '../../data/backend/protocol';
import { cloud3DQueryKey } from '../../data/cloud/modelCache';
import type { Cloud3DResult } from '../../data/cloud/cloud3d';
import { useCloudTrimHint, useMarketTrimHint, useSelectedMarket, useVehicleScene } from '../appearance/VehicleModel';
import { detectRoofLidar } from './lidarVision';
import type { RoofLidar } from './lidarVision';
import garage from './garage.svg';

const B10_MODEL = /(?:^|[^a-z0-9])b10(?:$|[^0-9])/i;
const LIDAR_TRIM = /激光雷达|lidar/i;
const NAMED_TRIM = /[\u4e00-\u9fff]|max|pro|plus|ultra/i;
const DEMO_TRIMS: Record<string, string> = { 'demo-b10': '510悦享版' };

/** Currently only B10 is adapted; every other model keeps its parking photos. */
export function parkingPhotoAvailable(trim: string, model = '') {
  if (!B10_MODEL.test(model)) return true;
  const value = trim.trim();
  if (!value) return true;
  if (LIDAR_TRIM.test(value)) return true;
  return !NAMED_TRIM.test(value);
}

function useRoofLidarVision(url: string) {
  const [state, setState] = useState<{ url: string; value: boolean | null }>();
  useEffect(() => {
    if (!url) return;
    let alive = true;
    const timer = setTimeout(() => {
      void detectRoofLidar(url).then(value => { if (alive) setState({ url, value }); });
    }, 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [url]);
  return state && state.url === url ? state.value : undefined;
}

function useLidarContext() {
  const m = useModelContext();
  const scene = useVehicleScene();
  const market = useSelectedMarket();
  const marketHint = useMarketTrimHint();
  const cloudHint = useCloudTrimHint();
  const cloud = useQuery<Cloud3DResult>({
    queryKey: cloud3DQueryKey(m.cloudKey),
    queryFn: () => Promise.reject(new Error('仅读取已缓存的 3D 车模参数')),
    enabled: false, staleTime: Infinity,
  });
  const cloudTrim = cloud.data?.params ? new URLSearchParams(cloud.data.params).get('trim') ?? '' : '';
  const demoTrim = m.simulated ? DEMO_TRIMS[m.vehicleId] ?? '' : '';
  // In 2D mode the shown car picture is the market selection, so its trim wins.
  // In 3D mode only the real vehicle (3D manifest / demo car) counts; a trim
  // saved from the 2D market picker must not keep photos for a non-LiDAR car.
  const trim = scene === '2d'
    ? market?.trim || marketHint || demoTrim || cloudTrim || cloudHint
    : demoTrim || cloudTrim || cloudHint;
  const modelText = [m.vehicle?.model, m.vehicle?.carType].filter(Boolean).join(' ');
  const b10 = B10_MODEL.test(modelText);
  const mediaDenied = m.mode === 'backend' && m.vehicle?.backendAccess?.media === false;
  // 2D mode shows the selected market picture; 3D mode shows the real car, so
  // read its official exterior picture to look for a roof LiDAR.
  const marketImage = scene === '2d' && market?.image ? market.image : '';
  const readPicture = b10 && !mediaDenied && !marketImage && !m.simulated && !m.expired &&
    !!m.client && !!m.vehicleId && !!m.vehicle?.vin && !!m.cloudKey;
  const manifest = useQuery({
    queryKey: ['cloud', 'picture-manifest', m.cloudKey, m.vehicle?.vin],
    enabled: readPicture,
    queryFn: ctx => m.backendClient ? m.backendClient.getPictureManifest(m.vehicleId, ctx.signal) : m.client!.getPictureManifest(m.vehicleId),
    retry: false, staleTime: 600_000,
  });
  const visionUrl = b10 && !mediaDenied ? marketImage || manifest.data?.urls?.[0] || '' : '';
  const vision = useRoofLidarVision(visionUrl);
  return { b10, trim, modelText, vision };
}

/** true: LiDAR trim; false: explicitly non-LiDAR; null: not known yet. */
export function useVehicleLidar(): RoofLidar {
  const { b10, trim, vision } = useLidarContext();
  if (b10 && typeof vision === 'boolean') return vision;
  const value = trim.trim();
  if (LIDAR_TRIM.test(value)) return true;
  if (b10 && value && NAMED_TRIM.test(value)) return false;
  return null;
}

/** Only an explicitly non-LiDAR vehicle removes parking photos; unknown keeps them. */
export function useParkingPhotoAvailable() {
  const { b10, trim, modelText, vision } = useLidarContext();
  if (b10 && typeof vision === 'boolean') return vision;
  return parkingPhotoAvailable(trim, modelText);
}

export function ParkingPhoto({ close }: { close: () => void }) {
  const m = useModelContext();
  const mediaDenied = m.mode === 'backend' && m.vehicle?.backendAccess?.media === false;
  const allowed = !mediaDenied && m.canSee('location');
  const photo = useQuery({
    queryKey: ['cloud', 'parking-photo', m.profileScope, m.vehicleId],
    queryFn: () => m.client!.getParkingPhoto(m.vehicleId),
    enabled: !!m.client && allowed, retry: false, gcTime: 0,
  });
  const [ratio, setRatio] = useState<number>();
  const [failed, setFailed] = useState('');
  const [zoom, setZoom] = useState(false);
  const view = useRef<HTMLDivElement>(null);
  const url = photo.data?.url;
  const remote = (m.backendClient ? imageSource(url) : url?.startsWith('https://')) ? url : '';
  const source = allowed ? remote || (m.simulated ? garage : '') : '';
  const visible = source && failed !== source;
  const title = m.simulated ? 'B1 层 · C 区 036 号' : m.name;
  const zoomLabel = zoom ? '还原' : '放大';

  useLayoutEffect(() => {
    const el = view.current;
    if (!el) return;
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
  }, [zoom, ratio]);

  return <Sheet close={close} title="驻车照片" showClose className="parking-photo-sheet">
    {visible ? <>
      <div className="parking-view" ref={view} data-zoom={zoom || undefined}
        style={ratio ? { aspectRatio: String(ratio), maxWidth: (62 * ratio) + 'vh' } : undefined}>
        <button type="button" aria-label={zoomLabel + '驻车照片'} aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
          <img alt={m.simulated ? '模拟停车场，B1 层 C 区 036 号' : '车辆驻车照片'}
            src={source} referrerPolicy="no-referrer" onError={() => setFailed(source)}
            onLoad={({ currentTarget: img }) => {
              if (img.naturalWidth && img.naturalHeight) setRatio(img.naturalWidth / img.naturalHeight);
            }} />
        </button>
      </div>
      <div className="parking-heading"><h3>{title}</h3>
        <button type="button" className="iconbtn" aria-label={zoomLabel} onClick={() => setZoom(!zoom)}><Icon name={zoom ? 'minus' : 'plus'} size={21} /></button></div>
      {m.simulated && <p className="parking-description">世纪公园 · 模拟停车场景</p>}
    </> : <p className="confirm-desc" role="status">{mediaDenied ? '后端未授权车图和媒体。' : !allowed ? '车辆定位未授权。' : photo.isFetching ? '正在读取驻车照片…'
      : failed || photo.isError ? '驻车照片暂时无法加载。' : '当前数据源暂无驻车照片。'}</p>}
  </Sheet>;
}
