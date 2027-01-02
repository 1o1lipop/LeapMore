import { useMemo } from 'react';
import type { Trip, Charge } from '../../data/ha/measurements';
import { displayedChargeFee } from '../../data/tariff';
import { clock, value } from '../../ui/components';
import { Icon } from '../../ui/Icon';
import { useModelContext } from '../context';
import type { MapStyle } from '../vehicle/AmapView';
import { ChargeThumbnail } from './ChargeThumbnail';
import { ChargePlace } from './ChargePlace';
import { TripThumbnail } from './TripThumbnail';
import { chargeMinutes } from './RecordSummary';
import { costText } from './Expenses';
import { SwipeRecord } from './SwipeRecord';

export const recordViews = [['simple', '列表', 'listView'], ['thumbnail', '缩略图', 'thumbView'], ['cards', '卡片', 'cardView']] as const;
export type RecordView = typeof recordViews[number][0];

export const chargeTypeLabel = { ac: '慢充', dc: '快充', mixed: '多种类型', unknown: '类型未知' };

export function demoPlace(row: Charge | Trip, end = false) {
  if ('type' in row) return row.type === 'dc' ? '公共快充站' : '交流充电区';
  return end ? '园区停车区' : '社区停车区';
}

function TripPlaces({ places, card }: { places: readonly [string, string]; card: boolean }) {
  return <span className="record-places">
    <span title={places[0]}><bdi dir="ltr">{places[0]}</bdi></span>
    {!card && <span aria-hidden="true">→</span>}
    <span className="sr-only">至</span>
    <span title={places[1]}><bdi dir="ltr">{places[1]}</bdi></span>
  </span>;
}

export function RecordRow({ row, view, mapStyle, places, onDelete, onExport }: {
  row: Trip | Charge; view: RecordView; mapStyle: MapStyle; onDelete?: () => void;
  places?: readonly [string, string]; onExport?: () => void;
}) {
  const { simulated, canSee, chargeFees, tariff, source, recordsViaBackend } = useModelContext();
  const trip = 'distanceKm' in row;
  const previewTrips = useMemo(() => trip ? [row] : [], [trip, row]);
  const card = view === 'cards';
  const simple = view === 'simple';
  const thumbnail = view === 'thumbnail';
  const manual = !trip ? chargeFees.get(row) : undefined;
  const rate = !trip ? chargeFees.rate.get(row) : undefined;
  const fee = !trip && displayedChargeFee(row, tariff, manual, rate);
  const cost = fee && <span className="record-amount charge-estimate num">
    <small>{manual !== undefined ? '实付' : '预估'}</small> {costText(fee.amount)}
    {rate !== undefined && <span role="img" aria-label="本次电价已手动调整"><Icon name="edit" size={12} /></span>}</span>;
  const duration = value(trip ? row.durationMin : chargeMinutes(row)) + ' 分钟';
  const status = trip ? row.reconstructed ? '里程补记' : !row.complete ? '片段' : '' : row.partial ? '片段' : '';
  const location = canSee('location') && (trip ? row.route.length : row.position);
  const place = trip && (places ? <TripPlaces places={places} card={card} /> : value(row.efficiency, 1) + ' kWh/100km');
  const station = !trip && location && (!simulated || !simple) ?
    <ChargePlace point={row.position} card={card} label={simulated ? demoPlace(row) : undefined} /> : null;
  const visual = simple ? <Icon name={trip ? 'route' : 'plug'} size={21} /> : trip ?
    <TripThumbnail trips={previewTrips} mapStyle={mapStyle} /> : <ChargeThumbnail charge={row} card={card} />;
  const amount = <span className="record-amount num">
    {card && !trip && <span className="sr-only">充入</span>}
    {value(trip ? row.distanceKm : row.kwh, 1)} <small>{trip ? 'km' : 'kWh'}</small>
  </span>;
  function caption() {
    if (simple) return trip ? duration : chargeTypeLabel[row.type] + ' · ' + duration;
    if (card) return <>{duration} · {trip ? <span>{value(row.energyKwh, 1)} kWh</span> : cost}</>;
    if (trip) return place;
    return <>{station}{station && <span aria-hidden="true">·</span>}<span>{duration}</span></>;
  }
  return <SwipeRecord className={'trip-row' + (card ? ' trip-card' : simple ? '' : ' trip-row-with-map')}
    to={(trip ? '/trips/' : '/charges/') + encodeURIComponent(row.id)} onDelete={onDelete} onExport={onExport}>
    {!card && <span className="record-visual">{visual}</span>}
    <span className="trip-main">
      <span className="trip-time num">{clock(row.startedAt)} – {!trip && row.active ? '充电中' : clock(row.endedAt)}
        {!trip && !simple && <span className="charge-kind" data-type={row.type} title={chargeTypeLabel[row.type]}>
          {row.type === 'mixed' ? '混合' : row.type === 'unknown' ? '未知' : chargeTypeLabel[row.type]}
        </span>}
        {trip && thumbnail && status && <span className="record-status" title={status}>{row.reconstructed ? '补记' : status}</span>}
      </span>
      {card && amount}
      {card && <span className="record-location">{trip ? place : station}</span>}
      <small className="record-caption">
        {caption()}{status && !(trip && thumbnail) && <span className="record-status"> · {status}</span>}
        {trip && (!simulated || source === 'hybrid') && row.source &&
          <span className={simple ? 'record-source' : 'record-source sr-only'}> · {row.source === 'replay' ? '本机历史' : row.source === 'ha' ? recordsViaBackend ? '后端' : 'HA' : row.source === 'live' ? '零跑云' : '手机'}</span>}
      </small>
      {simple && station}
    </span>
    {card ? <span className="record-visual">{visual}</span> :
      <span className="record-tail">{amount}{!trip ? cost : !simple && <small>{duration}</small>}</span>}
    {simple && <Icon name="chevron" size={15} />}
  </SwipeRecord>;
}
