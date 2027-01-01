import { memo, useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useModelContext, useVehicleRefreshing } from '../context';
import { ControlNotice } from './commands';
import { VehicleShortcuts, useVehicleControls } from './controls';
import { HomeFleet } from './HomeFleet';
import { VehicleControl } from './VehicleControl';
import { clock, stamp, value } from '../../ui/components';
import { ChildPageLink } from '../../ui/pageNavigation';
import { Icon } from '../../ui/Icon';
import { PullToRefresh } from '../../ui/PullToRefresh';
import { ChargePool, chargeLevel, useChargeDetails } from './ChargeDisplay';
import { chargeDetailRows } from './chargeDetail';
import { isToday } from './homeSummary';
import { mapPoint } from './Location';
import { ParkingPhoto, useParkingPhotoAvailable, useVehicleLidar } from './ParkingPhoto';
import { VehicleMap, homeMapAnchor, useMapStyle } from './AmapView';
import { useAmapKey } from './AmapKey';
import { useChargingConfig, usePreheatSchedules } from './chargeSchedules';
import { SentryIndicator } from './Sentry';

import { HomeClimate } from './HomeClimate';
import { TireRangeSheet } from './Tires';
import { tireRows } from '../../data/tirePressure';
import { statNumber } from '../records/PeriodMetric';
import { useMileageOverview } from '../records/useMileageOverview';

function Battery({ percent, charging }: { percent: number | null; charging: boolean }) {
  return <span aria-hidden="true" className="home-battery" data-charging={charging || undefined}>
    <i style={{ width: chargeLevel(percent) + '%' }} />
    {charging && <Icon name="bolt" size={10} />}
  </span>;
}

const socLevel = (soc: number | null) => soc === null ? undefined : soc <= 20 ? 'low' : soc <= 60 ? 'mid' : 'high';

const RangeSummary = memo(function RangeSummary({ range, soc, reev, fuel, charging }: {
  range: number | null; soc: number | null; reev: boolean; fuel: number | null; charging: boolean;
}) {
  return <Link className="home-range" to="/charging" aria-description="查看充电管理">
    <span className="energy-val"><span className="sr-only">续航</span>{value(range)}<i>km</i></span>
    <span className="soc-line" data-level={socLevel(soc)}>
      <Battery percent={soc} charging={charging} />
      <span><span className="sr-only">电量</span>{value(soc)}{soc !== null && '%'}</span>
    </span>
    {reev && <span className="fuel-line">
      <Icon name="fuelDrop" size={16} />
      <span><span className="sr-only">油量</span>{value(fuel)}{fuel !== null && '%'}</span>
    </span>}
  </Link>;
});

function RefreshVehicle({ active }: { active: boolean }) {
  const { refresh } = useModelContext();
  const refreshing = useVehicleRefreshing();
  return <PullToRefresh enabled={active} label="刷新车况" refreshing={refreshing} onRefresh={() => refresh(true)} />;
}

function TireTile({ tires, range }: {
  tires: readonly (number | null)[]; range: { min: number; max: number };
}) {
  const [open, setOpen] = useState(false);
  const rows = tireRows(tires);
  const state = (reading: number | null) => reading === null ? undefined : reading < range.min ? 'low' : reading > range.max ? 'high' : undefined;
  const label = rows.flat().map(cell => cell.label + ' ' + (cell.value === null ? '未上报' : value(cell.value) + ' kPa')).join('，');
  const alert = rows.flat().some(cell => state(cell.value));
  const corner = (position: { label: string; value: number | null }, className: string) =>
    <span className={'tire-corner ' + className} key={position.label}>
      <b data-pressure-state={state(position.value)}>{position.value === null ? '—' : value(position.value)}</b>
      <small>kPa</small>
    </span>;
  return <>
    <button type="button" className="entry tire-entry" aria-label={'四轮胎压：' + label}
      aria-description={alert ? '胎压异常' : '设置胎压提醒范围'} data-pressure-alert={alert || undefined}
      aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <span className="tire-quad" aria-hidden="true">
        {corner(rows[0][0], 'tl')}
        {corner(rows[0][1], 'tr')}
        <svg className="tire-car-icon" viewBox="0 0 56 100" aria-hidden="true">
          <rect className="tire-car-wheel" x="4" y="18" width="6.5" height="17" rx="3.2" />
          <rect className="tire-car-wheel" x="45.5" y="18" width="6.5" height="17" rx="3.2" />
          <rect className="tire-car-wheel" x="4" y="65" width="6.5" height="17" rx="3.2" />
          <rect className="tire-car-wheel" x="45.5" y="65" width="6.5" height="17" rx="3.2" />
          <path className="tire-car-body" d="M28 5C39 5 45 11 46.5 22L47.5 77C47.8 88 41 95 28 95S8.2 88 8.5 77L9.5 22C11 11 17 5 28 5Z" />
          <path className="tire-car-glass" d="M15.5 25Q28 18.5 40.5 25L38 40Q28 37 18 40Z" />
          <rect className="tire-car-glass" x="18" y="44" width="20" height="27" rx="6" />
          <path className="tire-car-line" d="M16 80H40M11 30V70M45 30V70" />
        </svg>
        {corner(rows[1][0], 'bl')}
        {corner(rows[1][1], 'br')}
      </span>
    </button>
    {open && <TireRangeSheet close={() => setOpen(false)} />}
  </>;
}

function MileageStrip({ active }: { active: boolean }) {
  const { mileage, totalKm, totalPending, sinceChargeKm, sinceChargePending } = useMileageOverview(active);
  const { current } = useModelContext();
  const { live, power, elapsed, added, volts, amps } = useChargeDetails();
  const temp = current.batteryTemperature?.celsius ?? null;
  // The detail row is driven purely by the plug state: shown while plugged in
  // (including charging), hidden and back to the plain strip when unplugged or
  // once charging is complete. There is no tap toggle any more.
  const pluggedIn = current.charging === 'charging' || current.charging === 'plugged';
  if (!mileage) return null;
  const open = pluggedIn;
  const rows = chargeDetailRows({ volts, amps, elapsed, added });
  return <div className={'home-mileage-wrap' + (open ? ' is-open' : '')}>
    {open && <aside id="home-charge-detail" className="charge-detail" role="region" aria-label="充电详情">
      <dl className="charge-detail-grid" data-count={rows.length}>
        {rows.map(row => <div key={row.label}>
          <dt>{row.label}</dt>
          <dd><b>{row.value}</b>{row.unit && <i>{row.unit}</i>}</dd>
        </div>)}
      </dl>
    </aside>}
    <section className="home-mileage" aria-label="里程与充电概览"
      aria-busy={totalPending || sinceChargePending || undefined}>
      <div className="mileage-cell">
        <span className="mileage-label">总里程</span>
        <span className="mileage-value"><b>{totalKm === null ? '—' : statNumber(totalKm, 0)}</b>{totalKm !== null && <i>km</i>}</span>
      </div>
      <div className="mileage-cell">
        <span className="mileage-label">充电功率</span>
        {power !== null
          ? <span className="mileage-value"><b>{value(power, 1)}</b><i>kW</i></span>
          : <span className="mileage-value"><b>—</b></span>}
      </div>
      <div className="mileage-cell">
        <span className="mileage-label">电池最低温</span>
        <span className="mileage-value"><b>{temp === null ? '—' : value(temp, 1)}</b><i>°C</i></span>
      </div>
      <div className="mileage-cell">
        <span className="mileage-label">充电后行驶</span>
        <span className="mileage-value"><b>{sinceChargeKm === null ? '—' : statNumber(sinceChargeKm, 1)}</b>{sinceChargeKm !== null && <i>km</i>}</span>
      </div>
    </section>
  </div>;
}

// Home itself stays mounted (hidden) across tabs and child pages. Keep the
// mini map DOM and its decoded tiles alive for the whole vehicle session so
// returning to Home never re-requests the static map or flashes an empty card.
// HomeMap stays mounted for the whole vehicle session so its decoded map tiles
// survive tab switches. Memoising it on position alone would freeze the map's
// tone at the first paint: a later theme, map-style, palette or AMap-key change
// would never reach AmapView, leaving the mini map light while the location
// detail page renders dark. Carry a visual key so those changes re-render the
// mini map without unmounting it.
const HomeMap = memo(function HomeMap({ active, lat, lon, illustrated, visualKey }: { active: boolean; lat: number; lon: number; illustrated: boolean; visualKey: string }) {
  const [mounted, setMounted] = useState(active);
  useEffect(() => { if (active) setMounted(true); }, [active]);
  if (!mounted) return null;
  return <div className="home-mini-map" data-map-visual={visualKey}><VehicleMap active={active} lat={lat} lon={lon} height="100%" preview illustrated={illustrated} /></div>;
});

export function Home({ active, modelSlot, basicState, driveReview }: {
  driveReview?: { scene: string; setBackground: (scene: string) => void; setMode: (mode: '3d') => void };
  active: boolean; modelSlot: RefObject<HTMLDivElement>; basicState: boolean;
}) {
  const model = useModelContext();
  const c = useVehicleControls();
  const { style: mapStyle, choice: mapChoice } = useMapStyle();
  const { key: amapKey, useKeyForMap, palette } = useAmapKey();
  const miniMapVisualKey = JSON.stringify([mapStyle, mapChoice, amapKey ? 1 : 0, useKeyForMap, palette]);
  const chargePlan = useChargingConfig(active);
  const { schedules: preheat } = usePreheatSchedules(active);
  const scheduled = model.canSee('control') && ((model.simulated ? c.settings.schedule : chargePlan.data?.enabled) || preheat.data?.some(plan => plan.enabled));
  const v = model.current;
  const [params, updateParams] = useSearchParams();
  function controls(open: boolean) {
    const next = new URLSearchParams(params);
    if (open) next.set('panel', 'control');
    else next.delete('panel');
    updateParams(next, { replace: true });
  }
  const [picture, showPicture] = useState(false);
  const parkingPhoto = useParkingPhotoAvailable();
  // LiDAR cars keep the plain locate label; other cars honk and flash.
  const lidar = useVehicleLidar() === true;
  useEffect(() => {
    if (!active || !parkingPhoto) showPicture(false);
  }, [active, parkingPhoto]);
  const point = v.location && v.location.coordinate !== 'unknown' ? mapPoint(v.location) : null;
  const level = chargeLevel(v.soc);
  const reev = v.powertrain === 'reev';
  const offline = model.scenario === 'offline';
  const updateTime = model.simulated ? (model.debug.updated ? clock(model.debug.updated) : '20:35') :
    isToday(v.at, Date.now()) ? clock(v.at) : stamp(v.at);
  const stateLabel = offline ? (model.simulated ? '车辆离线' : '连接中断') :
    v.driving == null ? '状态未知' : v.driving ? '行驶中' : '已驻车';
  const updateLabel = offline && model.simulated ? '缓存车况' :
    v.at || model.simulated ? (offline ? '上次车况 · ' : '') + updateTime :
    model.mode === 'backend' && model.cloudDiagnostics.stateStatus === 'pending' ? '正在读取车况' : '暂无车况';
  const recoveryLabel = '正在重新读取车况' + (v.at ? ' · 上次更新 ' + updateTime : '');
  return <div className="home">
    <RefreshVehicle active={active} />
    <div className="hero" data-reev={reev || undefined} data-basic-state={basicState || undefined}>
      <header className="hero-top">
        <div className="hero-title">
          <HomeFleet key={model.profileScope + ':' + model.vehicleId} active={active} />
          {c.sentryActive && <span className="hero-sentry"><SentryIndicator /></span>}
          {model.scenario === 'pending' && <span className="pending-lock pill pending">待车端确认</span>}
        </div>
      </header>
      <div className="hero-metrics">
        <RangeSummary range={v.range} soc={v.soc} reev={reev} fuel={v.fuel} charging={v.charging === 'charging'} />
      </div>
      <div className="home-model-slot" ref={modelSlot} aria-hidden="true" />
      {basicState && <section className="card backend-readings" aria-label="基础车况">
        <div className="backend-readings-head"><b>基础车况</b><ChildPageLink className="link" to="/vehicle-access">车图未授权</ChildPageLink></div>
        <dl>
          <div><dt>车窗</dt><dd>{v.windowOpen == null ? '—' : v.windowOpen ? '未关' : '已关'}</dd></div>
          <div><dt>后备箱</dt><dd>{v.trunkOpen == null ? '—' : v.trunkOpen ? '开启' : '已关'}</dd></div>
          <div><dt>空调</dt><dd>{v.climateOn == null ? '—' : v.climateOn ? '开启' : '关闭'}</dd></div>
          <div><dt>车内温度</dt><dd>{v.inside == null ? '—' : value(v.inside, 1) + '°C'}</dd></div>
        </dl>
      </section>}
      <div className="hero-status-row">
        <div className="sub" role="status">
          <span className="hero-state">
            <span data-driving={(!offline && v.driving) || undefined}>{stateLabel}</span>
            <span className="lock-state" data-unlocked={c.locked === false || undefined}>
              {c.locked !== null && <Icon name={c.locked ? 'doorLock' : 'doorUnlock'} size={14} />}
              <span className={c.locked === null ? undefined : 'sr-only'}>{c.locked === null ? '锁状态未知' : c.locked ? '车门已锁' : '车门未锁'}</span>
            </span>
          </span>
          <span className="hero-charge">{c.chargeLabel === '状态未知' ? '插枪未知' : c.chargeLabel}</span>
          <span className="update-time">{model.stateRecovering ? recoveryLabel : updateLabel}</span>
        </div>
      </div>
      <VehicleShortcuts visible={active} />
    </div>
    <div className="home-cards">
      {__LEAPMORE_DRIVE_REVIEW__ && model.demo && driveReview && <section className="card" aria-label="模拟行驶"
        style={{ display: 'grid', gap: 8, padding: 12 }}>
        <div className="seg">
          {(__LEAPMORE_LOCAL_LAFA5__ ? ['C10', 'B10', 'Lafa5'] : ['C10', 'B10']).map(car => <button key={car} className={model.vehicle?.model === car ? 'on' : ''}
            onClick={() => { driveReview.setMode('3d'); model.setVehicleId('demo-' + car.toLowerCase()); }}>{car}</button>)}
          {Object.entries({ winter: '雪地', summer: '沙地', day: '白天' }).map(([id, name]) =>
            <button key={id} className={driveReview.scene === id ? 'on' : ''}
              onClick={() => driveReview.setBackground(id)}>{name}</button>)}
        </div>
        <div className="seg" aria-label="模拟车速">
          {[0, 10, 48, 100].map(speed => <button key={speed} className={v.speedKmh === speed ? 'on' : ''}
            onClick={() => model.setDebug(state => ({ ...state, driving: speed > 0, speedKmh: speed || undefined,
              scenario: 'normal', charging: 'unplugged' }))}>{speed ? speed + ' km/h' : '驻车'}</button>)}
        </div>
      </section>}
      {!(model.stateRecovering && model.scenario === 'offline') && <ControlNotice />}
      <div className="grid2">
        <HomeClimate active={active} />
        {model.canSee('location') ? <div className="card map-card">
          <Link to="/location" className="home-map-link" aria-label="查看车辆位置">
            {point ? <HomeMap active={active} lat={point.lat} lon={point.lon}
              illustrated={model.simulated} visualKey={miniMapVisualKey} /> : active && <div className="map-bg" />}
            <span className="home-map-title">车辆位置</span>
            {!point && <span className="map-missing">暂无定位</span>}
            {point && <span className="map-pin" aria-hidden="true" style={{ left: 100 * homeMapAnchor.x + '%', top: 100 * homeMapAnchor.y + '%' }}><Icon name="carFill" size={19} /></span>}
          </Link>
          <div className="map-pills tile-actions">{parkingPhoto && <button className="map-pill" aria-label="驻车照片" onClick={() => showPicture(true)}><span><Icon name="camera" size={18} />照片</span></button>}
            {model.cabin.action(120) && <button className="map-pill" aria-label={lidar ? '寻车' : '鸣笛寻车'} disabled={!!c.reason('find')} onClick={c.find}><span><Icon name="carHorn" size={18} />{lidar ? '寻车' : '鸣笛寻车'}</span></button>}
          </div></div> :
          <div className="card grant-card"><div className="confirm-ic"><Icon name="locate" /></div><b>车辆定位未授权</b>
            <ChildPageLink className="link" to="/vehicle-access">查看车辆授权</ChildPageLink>{model.cabin.action(120) && <button className="map-pill" disabled={!!c.reason('find')} onClick={c.find}>鸣笛寻车</button>}</div>}
      </div>
      <div className="home-entries" role="group" aria-label="车辆工具">
        <Link className="entry charge-pool" to="/charging" data-live={v.charging === 'charging'}
          data-fill={!level ? 'empty' : level === 100 ? 'full' : 'partial'}
          data-scheduled={scheduled || undefined} aria-description={scheduled ? '已开启充电或电池预热预约' : undefined}>
          <ChargePool level={level} />
          <Icon name="plug" size={23} /><span className="entry-title">充电管理</span>
        </Link>
        <TireTile tires={v.tires} range={model.tireRange} />
        <button type="button" className="entry control-entry" aria-haspopup="dialog" onClick={() => controls(true)}>
          <Icon name="climatePresets" size={23} /><span className="entry-title">车辆控制</span>
        </button>
        <MileageStrip active={active} />
      </div>
      {model.mode === 'ha' && <div className="home-caption"><Link className="link" to="/login">登录零跑查看实时车况</Link></div>}
    </div>
    {active && params.get('panel') === 'control' && <VehicleControl close={() => controls(false)} />}
    {active && parkingPhoto && picture && <ParkingPhoto key={model.profileScope + ':' + model.vehicleId} close={() => showPicture(false)} />}
  </div>;
}
