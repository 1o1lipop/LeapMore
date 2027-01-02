import { kmBetween, type MetricSample, type Point, type TrackSample, type Trip } from '../../data/ha/measurements.ts';
import { tripSampleGap, tripSampleMetrics } from '../../data/tripSampleMetrics.ts';
import { tripSocUsed } from '../../data/vehicleEnergy.ts';

// The caller supplies one authorized trip and its full-resolution HA samples.
// Keep the source coordinates: the interactive map has already converted WGS84.
export function withTrackSamples(trip: Trip, track?: TrackSample[], temperatures?: MetricSample[]): Trip {
  const batteryTemperatures = temperatures ?? trip.batteryTemperatures;
  if (!track?.length) return { ...trip, batteryTemperatures };
  const route: Point[] = [], speeds: Trip['speeds'] = [], socSamples: MetricSample[] = [];
  let missingPosition = false;
  for (const { at, position, value, soc } of track) {
    if (position) {
      route.push(missingPosition ? { ...position, gapBefore: true } : position);
      missingPosition = false;
    } else missingPosition = true;
    if (value != null) speeds.push({ at, value });
    if (soc != null) socSamples.push({ at, value: soc });
  }
  return { ...trip, route, speeds, socSamples: [...(trip.socSamples ?? []), ...socSamples], batteryTemperatures };
}

function sampleTime(trip: Trip, at: number) {
  return Number.isSafeInteger(at) && at >= 0 && at < 253402300800000 &&
    at >= trip.startedAt && (trip.endedAt === null || at <= trip.endedAt);
}

function usable(trip: Trip, point: Point) {
  return point && sampleTime(trip, point.at) && Number.isFinite(point.lat) && Number.isFinite(point.lon) &&
    Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180 && (point.lat !== 0 || point.lon !== 0) &&
    (point.coordinate === 'gcj02' || point.coordinate === 'wgs84' || point.coordinate === 'unknown');
}

export function trackPointCount(trip: Trip): number {
  let count = 0;
  for (const point of trip.route) if (usable(trip, point)) count++;
  return count;
}

function readings(trip: Trip, samples: MetricSample[] | undefined, min = -Infinity, max = Infinity) {
  const byTime = new Map<number, number | null>();
  for (const { at, value } of samples ?? []) {
    if (!sampleTime(trip, at)) continue;
    if (value != null && Number.isFinite(value) && value >= min && value <= max) byTime.set(at, value);
    else if (!byTime.has(at)) byTime.set(at, null);
  }
  return byTime;
}

export function prepareTrack(trip: Trip) {
  const speed = readings(trip, trip.speeds, 0);
  const soc = readings(trip, trip.socSamples, 0, 100);
  for (const [at, value] of [[trip.startedAt, trip.socStart], [trip.endedAt, trip.socEnd]] as const) {
    if (at !== null && sampleTime(trip, at) && soc.get(at) == null && value != null && Number.isFinite(value) && value >= 0 && value <= 100) {
      soc.set(at, value);
    }
  }
  const temperature = readings(trip, trip.batteryTemperatures);
  const points: Point[] = [];
  let broken = false;
  for (const point of trip.route) {
    if (!usable(trip, point)) { broken = true; continue; }
    points.push(broken ? { ...point, gapBefore: true } : point);
    broken = false;
  }
  points.sort((a, b) => a.at - b.at);
  let distanceKm = 0;
  const route = points.map((point, i) => {
    const previous = points[i - 1];
    const step = previous ? kmBetween(previous, point) : 0;
    const gap = i > 0 && (!!point.gapBefore || point.coordinate !== previous.coordinate ||
      point.at - previous.at > tripSampleGap || step > 2);
    if (!gap) distanceKm += step;
    return { point, gap, distanceKm, speed: speed.get(point.at) ?? null };
  });
  return { route, speed, soc, temperature };
}

export type TrackData = ReturnType<typeof prepareTrack>;

// The chooser and the bitmap use the same filtered samples and units.
export function posterMetrics(trip: Trip, data: TrackData) {
  const samples = Array.from(data.speed, ([at, value]) => ({ at, value })).sort((a, b) => a.at - b.at);
  const { highestSpeed, stoppedMs, rangeStart, rangeEnd, achievement } = tripSampleMetrics(trip, samples);
  const start = data.soc.get(trip.startedAt);
  const end = trip.endedAt == null ? null : data.soc.get(trip.endedAt);
  const estimated = trip.source === 'live' || trip.energyBasis === 'soc';
  const metrics = [
    ['average', '平均速度', trip.avgSpeedKmh, 'km/h', 1],
    ['peak', '最高速度', highestSpeed, 'km/h', 1],
    ['stopped', '零速时长', stoppedMs == null ? null : stoppedMs / 60_000, '分钟', 1],
    ['energy', estimated ? '估算耗电' : '行程耗电', trip.energyKwh, 'kWh', 1],
    ['efficiency', '百公里电耗', trip.efficiency, 'kWh', 1],
    ['used', '消耗电量', tripSocUsed(start, end), '%', 1],
    ['startSoc', '起始电量', start, '%', 1],
    ['endSoc', '结束电量', end, '%', 1],
    ['points', '轨迹点数', data.route.length, '个', 0],
    ['startRange', '起始续航', rangeStart, 'km', 0],
    ['endRange', '结束续航', rangeEnd, 'km', 0],
    ['achievement', '续航达成率', achievement, '%', 1],
  ] as const;
  return metrics.filter(([, , value]) => value != null && Number.isFinite(value));
}

export type PosterField = 'summary' | 'time' | 'map' | 'addresses' | 'speed' | 'soc' | 'temperature' |
  ReturnType<typeof posterMetrics>[number][0];
export type PosterOptions = { fields: ReadonlySet<PosterField>; addresses?: readonly [string, string] };

export function trackCsv(trip: Trip): string {
  const { route, soc, temperature } = prepareTrack(trip);
  // Only emit finite numbers, fixed-format ISO timestamps and whitelisted enums.
  // Do not serialize arbitrary object fields, addresses, user labels or account IDs.
  const lines = ['timestamp_utc,timestamp_ms,latitude,longitude,coordinate_system,speed_kmh,soc_percent,battery_temperature_c,gps_distance_km,gap_before'];
  for (const { point, gap, distanceKm, speed } of route) {
    const { at, lat, lon, coordinate } = point;
    lines.push([new Date(at).toISOString(), at, lat, lon, coordinate, speed,
      soc.get(at), temperature.get(at), distanceKm.toFixed(4), gap ? 1 : 0].join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

export type TrackMapOptions = {
  appleMaps: boolean; key?: string; satellite: boolean; illustrated: boolean; signal?: AbortSignal;
};
export class TrackMapError extends Error {}

export async function trackImage(trip: Trip, map: TrackMapOptions | null = { appleMaps: false, satellite: false, illustrated: false },
  options?: PosterOptions): Promise<Blob> {
  map?.signal?.throwIfAborted();
  const data = prepareTrack(trip);
  if (!data.route.length) throw new Error('暂无可导出的轨迹点。');
  const { drawTrackPoster } = await import('./trackPoster.ts');
  map?.signal?.throwIfAborted();
  return drawTrackPoster(trip, data, map ?? undefined, options);
}
