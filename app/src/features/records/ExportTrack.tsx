import { vinTrackQuery } from './vinTrack';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { readSetting, saveSetting } from '../../data/localDatabase';
import { haTripTrack } from '../../data/ha/ledger';
import { localDay, type Trip } from '../../data/ha/measurements';
import { saveRecordsCsv, saveTripImage } from '../../platform/settings';
import { Seg, Sheet, SheetButtons, stamp, value } from '../../ui/components';
import { Icon } from '../../ui/Icon';
import { useModelContext } from '../context';
import { useAmapKey } from '../vehicle/AmapKey';
import { useMapStyle } from '../vehicle/AmapView';
import { useCachedAddressLookup } from '../vehicle/amapServices';
import { mapPoint } from '../vehicle/mapPoint';
import { demoPlace } from './RecordRow';
import { TrackMapError, posterMetrics, prepareTrack, trackCsv, trackImage, trackPointCount, withTrackSamples,
  type PosterField, type TrackData } from './trackExport';
import { useRecordTemperatures } from './useRecordTemperature';

function filename(time: number) {
  const date = new Date(time);
  const clock = [date.getHours(), date.getMinutes(), date.getSeconds()].map(n => String(n).padStart(2, '0')).join('');
  return 'leapmore-track-' + localDay(time).replaceAll('-', '') + '-' + clock;
}

type Choice = readonly [PosterField, string];
type PosterChoices = Partial<Record<PosterField, boolean>>;

// Missing samples on one trip must not uncheck a curve for the next trip.
function posterChoices(key: string): PosterChoices {
  const saved = readSetting<unknown>(key, {});
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === 'boolean'));
}

function posterGroups(trip: Trip, data: TrackData, hasAddresses: boolean) {
  const overview: Choice[] = [['summary', '里程与耗时'], ['time', '日期与时间'], ['map', '路线地图']];
  if (hasAddresses) overview.push(['addresses', '起终点地址']);
  const curves: Choice[] = [];
  for (const [key, label] of [['speed', '车速'], ['soc', '电量'], ['temperature', '电池温度']] as const) {
    if (Array.from(data[key].values()).some(v => v != null)) curves.push([key, label]);
  }
  return [
    { title: '基础信息', items: overview },
    { title: '行程数据', items: posterMetrics(trip, data).map(([id, label]) => [id, label] as const) },
    { title: '采样曲线', items: curves },
  ].filter(group => group.items.length);
}

export function ExportTrack({ trip, close }: { trip: Trip; close: () => void }) {
  const m = useModelContext();
  const { config, vin, connected } = m.ha;
  const id = trip.id.startsWith('ha-trip-') ? trip.id.slice(8) : '';
  const online = connected && m.usesHA && m.ha.autoSync;
  const permitted = m.canSee('mileage') && m.canSeeTripLocation(trip);
  // Never substitute the 120-point map thumbnail for a full track. A detail
  // view will normally have written the sample set to the local ledger already.
  const track = useQuery({
    queryKey: ['ha', 'export-track', config?.localScope, config?.url, vin, id, online],
    enabled: permitted && !!id && !!config && !config.hideLocation && !!vin && trip.pointCount !== 0,
    queryFn: ({ signal }) => haTripTrack(config!, vin, id, signal, 20_000, online ? 'saved-first' : 'saved-only', false),
    networkMode: 'offlineFirst', staleTime: 5 * 60_000, retry: false,
  });
  const temperatures = useRecordTemperatures(trip);
  const cached = useQuery(vinTrackQuery(permitted && !track.data?.length ? m.localTrack(trip) : undefined, trip, 'export'));
  const points = track.data?.length ? track.data : cached.data;
  const record = useMemo(() => withTrackSamples(trip, points, temperatures), [trip, points, temperatures]);
  const count = useMemo(() => trackPointCount(record), [record]);
  const [format, setFormat] = useState<'csv' | 'png'>('csv');
  const map = useAmapKey(format === 'png');
  const owner = m.mode === 'ha' ? config?.localScope : m.profileScope;
  const choiceKey = 'poster.fields.' + JSON.stringify([m.mode, owner]);
  const [choices, setChoices] = useState<PosterChoices>({});
  const [restored, setRestored] = useState(false);
  const data = useMemo(() => format === 'png' && permitted && count ? prepareTrack(record) : null,
    [format, permitted, count, record]);
  const cachedAddress = useCachedAddressLookup(!!data && !m.simulated);
  const endpoint = (end: boolean) => {
    const point = data?.route.at(end ? -1 : 0)?.point;
    if (!point || point.coordinate === 'unknown') return;
    return m.simulated ? demoPlace(trip, end) : cachedAddress?.(mapPoint(point));
  };
  const from = endpoint(false), to = endpoint(true);
  const addresses = from && to ? [from, to] as const : undefined;
  const groups = useMemo(() => data ? posterGroups(record, data, !!from && !!to) : [], [record, data, from, to]);
  const fields = new Set(groups.flatMap(group => group.items.map(([id]) => id))
    .filter(id => choices[id] ?? id !== 'addresses'));
  const { style } = useMapStyle();
  const [mapFailure, setMapFailure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const action = useRef<AbortController>();
  // IDs can repeat on another vehicle. Invalidate the old export synchronously
  // on a scope or permission change, including while staging a native file.
  useLayoutEffect(() => {
    setBusy(false);
    setIssue('');
    setMapFailure(false);
    const saved = posterChoices(choiceKey);
    setChoices(saved);
    setRestored(Object.keys(saved).length > 0);
    return () => {
      action.current?.abort();
      action.current = undefined;
    };
  }, [choiceKey, m.profileScope, m.tripScope, m.vehicleId, trip.id, permitted]);
  const loading = cached.isLoading || track.isLoading || !!id && m.ha.identifying && !vin;
  const disabled = !permitted || busy || loading || !count || (format === 'png' && (!fields.size || fields.has('map') && !map.ready));
  function remember(next: PosterChoices) {
    setMapFailure(false);
    setIssue('');
    setRestored(false);
    setChoices(next);
    try { saveSetting(choiceKey, next); } catch { /* Export still works without local storage. */ }
  }
  function changeFields(keys: PosterField[], checked: boolean) {
    const next = { ...choices };
    for (const key of keys) next[key] = checked;
    remember(next);
  }
  async function save(withMap = true) {
    if (disabled || action.current) return;
    action.current = new AbortController();
    const { signal } = action.current;
    setMapFailure(false);
    setIssue('');
    setBusy(true);
    try {
      const name = filename(format === 'png' && !fields.has('time') ? Date.now() : record.startedAt);
      const satellite = style === 'satellite';
      const image = format === 'png' ? await trackImage(record, withMap && fields.has('map') ? {
        appleMaps: map.appleMaps, key: map.useKeyForMap ? map.key : undefined, satellite, signal,
        illustrated: m.simulated && !map.key && !satellite,
      } : null, { fields, addresses: fields.has('addresses') ? addresses : undefined }) : null;
      if (signal.aborted) return;
      const saved = image ? await saveTripImage(name + '.png', image, signal) : await saveRecordsCsv(name + '.csv', trackCsv(record), signal);
      if (saved && !signal.aborted) {
        close();
        m.setToast(image ? '已导出轨迹长图' : '已导出轨迹 CSV');
      }
    } catch (error) {
      if (signal.aborted) return;
      setMapFailure(error instanceof TrackMapError);
      setIssue(error instanceof TrackMapError ? error.message : '无法导出轨迹，请重试或更换保存位置。');
    } finally {
      if (!signal.aborted) {
        action.current = undefined;
        setBusy(false);
      }
    }
  }
  function dismiss() { if (!busy) close(); }
  return <Sheet className="track-export-sheet" title="导出轨迹"
    sub={stamp(trip.startedAt) + ' · ' + value(trip.distanceKm, 1) + ' km'} close={dismiss} swipeToClose={!busy}>
    <Seg label="导出格式" current={format} choose={next => { setFormat(next); setIssue(''); setMapFailure(false); }}
      options={[[ 'csv', 'CSV 数据' ], [ 'png', 'PNG 长图' ]]} disabled={busy} />
    {data && !loading ? <>
      <div className="poster-options">{groups.map(({ title, items }, index) => {
        const all = items.every(([id]) => fields.has(id));
        return <div className="poster-group" role="group" aria-label={title} key={title}>
          <div className="poster-group-title"><strong>{title}</strong>
            {index === 0 ? <button type="button" className="link" disabled={busy} onClick={() => remember({})}>恢复默认</button> :
            <button type="button" className="link" disabled={busy} aria-label={(all ? '清空' : '全选') + title}
              onClick={() => changeFields(items.map(([id]) => id), !all)}>{all ? '清空' : '全选'}</button>}
          </div>
          <div className="poster-choices" data-pairs={items.length === 4 || undefined}>
            {items.map(([id, label]) => <button key={id} type="button" aria-pressed={fields.has(id)} disabled={busy}
              onClick={() => changeFields([id], !fields.has(id))}>
              <span aria-hidden="true">{fields.has(id) && <Icon name="check" size={12} />}</span>{label}
            </button>)}
          </div>
        </div>;
      })}</div>
      <p className="tiny muted" role="status">{restored && fields.size > 0 && '已沿用上次选择 · '}
        {!fields.size ? '请至少选择一项内容。' : fields.has('addresses') || fields.has('map') ?
        '图片含位置信息，分享前请确认。' : '图片不含地图和地址。'}</p>
    </> : <>
      <p className="small muted" role="status">{loading ? '正在读取轨迹…' : count ?
        count + ' 个定位点 · 包含采样时间、经纬度、坐标系和可用的车况数据。' :
        track.isError ? '轨迹读取失败，请检查连接后重试。' : '这段行程没有可导出的定位点。'}</p>
      {count > 0 && !loading && <p className="tiny muted">轨迹可能透露常用地点，请谨慎分享。</p>}
    </>}
    {issue && <p className="small error" role="alert">{issue}</p>}
    {mapFailure && <button type="button" className="btn ghost" disabled={disabled} onClick={() => void save(false)}>导出不含底图的长图</button>}
    <SheetButtons cancel={dismiss} action={() => void save()} label={busy ? '正在导出…' : format === 'csv' ? '导出 CSV' : '导出长图'} disabled={disabled} />
  </Sheet>;
}
