import md5 from 'blueimp-md5';
import 'core-js/web/url';
import 'core-js/web/url-search-params';
import {
  LiveVehicleClient,
  CloudSessionExpired,
  renewVehicleCredentials,
  vehicleCredentialsRejected,
  vehicleRenewalDue,
  type LiveVehicles,
} from '../../../src/data/cloud/LiveClient';
import { RepeatedReportParking, cloudFrame } from '../../../src/data/cloud/records';
import { VehiclePolling, CloudRateLimited } from '../../../src/data/cloud/polling';
import { backendRecordingState, type BackendState } from '../../../src/data/backend/protocol';
import { isC10 } from '../../../src/data/powertrain';
import { defaultStateIdentity, stateIdentityKey } from '../../../src/data/cloud/stateIdentity';
import { environment } from '../../quick/harmony';
import type { Frame } from '../../../src/data/ha/measurements';
import type { Vehicle } from '../../../src/data/types';
import type { RecorderBinding, RecorderSession, NativeReport } from '../../../src/platform/recorder';
import type { RecorderHost, NativeRecorder } from '../RecorderWorker';

declare let recorderHost: Pick<RecorderHost, 'http'>;
declare let recorderEnv: ReturnType<typeof environment>;
type Input = {
  scope: string;
  binding: RecorderBinding;
  queue: string;
  reason?: string;
  id: string;
  active: boolean;
  frames: Frame[];
  cursor: number;
  refresh?: boolean;
  manual?: boolean;
};
type Stats = {
  sessions: RecorderSession[];
  queue?: string;
  paused?: string;
  lastSuccess?: number;
  lastReport?: number;
  lastWrite?: number;
};
type Active = {
  binding: RecorderBinding;
  scope: string;
  stats: Stats;
  log: RecorderSession;
  last?: NativeReport;
  poll: VehiclePolling;
  park: RepeatedReportParking;
  timer?: ReturnType<typeof setTimeout>;
  reading?: Promise<void>;
  view?: string;
  noViews?: boolean;
  client?: LiveVehicleClient;
  credentials?: string;
  checkedAt: number;
  vehicle?: Vehicle;
};
class Paused extends Error {}

const scopeId = (s: string) => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s);
function validBinding(scope: string, b: RecorderBinding) {
  if (!b || !b.device || !b.account || !b.vehicle || !b.vin || typeof b.location !== 'boolean') return false;
  const key = b.account + ':' + b.vehicle;
  return md5(key) === scope && b.queue === md5(JSON.stringify([key, b.vin.trim().toUpperCase()]));
}
function usable(vehicle: Vehicle | undefined, binding: RecorderBinding) {
  return (
    vehicle?.id === binding.vehicle &&
    vehicle.vin?.toUpperCase() === binding.vin.toUpperCase() &&
    (!vehicle.shared ||
      (vehicle.grants?.mileage === true && (!vehicle.shareExpiresAt || vehicle.shareExpiresAt > Date.now())))
  );
}

// This host never has access to an operation password or any BLE credential.
export function createRecorder(host: RecorderHost): NativeRecorder {
  recorderHost = { http: (raw) => host.http(raw) };
  recorderEnv = environment(host);
  let active: Active | undefined;
  let disposed = false;
  let jobs = Promise.resolve();
  const serial = <T>(work: () => Promise<T>) => {
    const result = jobs.then(work);
    jobs = result.then(
      () => {},
      () => {}
    );
    return result;
  };
  function stats(scope: string): Stats {
    return active?.scope === scope ? active.stats : JSON.parse(host.load(scope) || '{"sessions":[]}');
  }
  function check(s: Active) {
    if (disposed || s !== active) throw new Paused('scope-change');
  }
  async function stop(reason: string, expected = active) {
    const s = active;
    if (!s || s !== expected) return;
    active = undefined;
    clearTimeout(s.timer);
    s.log.reason = reason;
    s.log.stoppedAt = Date.now();
    if (!['scope-change', 'timeout', 'process'].includes(reason)) s.stats.paused = reason;
    try {
      await host.save(s.scope, JSON.stringify(s.stats));
    } finally {
      await host.background(false).catch(() => {});
      if (!disposed) host.publish('status', { scope: s.scope, running: false, reason });
    }
  }
  async function paired(s: Active): Promise<BackendState> {
    const b = s.binding;
    const session = await host.read('leapmore-backend');
    check(s);
    if (!session) throw new Paused('unauthorized');
    const connection = JSON.parse(session);
    if (connection.accountScope !== b.account || connection.deviceId !== b.device) throw new Paused('binding');
    const car = connection.vehicles.find((v: Vehicle) => v.id === b.vehicle);
    if (!usable(car, b) || car.grants?.mileage !== true) throw new Paused('revoked');
    s.vehicle = car;
    const view = !s.noViews && s.view;
    const raw = await host.backend(
      [b.account, b.vehicle, b.vin],
      session,
      JSON.stringify({
        operation: 'state',
        params: { vehicle_ref: b.vehicle, refresh: !view, ...(view && { view_id: view }) },
      })
    );
    check(s);
    if (session !== (await host.read('leapmore-backend'))) throw new Error('changed');
    const reply = JSON.parse(raw);
    const code = reply.error?.code;
    if (view && (code === 'invalid_format' || code === 'unsupported')) {
      s.noViews = true;
      return paired(s);
    }
    if (['ha_auth', 'studio_auth', 'upstream_auth', 'unauthorized'].includes(code)) throw new Paused(code);
    if (['forbidden', 'history_only', 'vehicle_unavailable'].includes(code) || reply.result?.mileageAllowed === false)
      throw new Paused('revoked');
    if (code === 'rate_limited') throw new CloudRateLimited();
    return backendRecordingState(reply.result, b.vehicle, b.location && car.grants.location === true);
  }
  async function direct(s: Active) {
    const b = s.binding;
    let raw = await host.read('leapmotor-session');
    check(s);
    if (!raw) throw new Paused('auth');
    let creds = JSON.parse(raw) as LiveVehicles;
    if (creds.account?.userId !== b.account || creds.deviceId !== b.device) throw new Paused('binding');
    const stored = creds.vehicles?.find((v) => v.id === b.vehicle);
    if (stored && !usable(stored, b)) throw new Paused('revoked');
    const save = async (part: Partial<LiveVehicles>) => {
      check(s);
      const next = { ...creds, ...part };
      const encoded = JSON.stringify(next);
      if (!(await host.replace(raw, encoded))) throw new Error('changed');
      raw = encoded;
      creds = next;
      return true;
    };
    const renew = async () => {
      const car = await renewVehicleCredentials(creds, (account) => save({ account }));
      if (car) await save({ car });
    };
    async function read(renewed = false) {
      check(s);
      if (!s.client || s.credentials !== raw) {
        s.credentials = raw;
        s.client = new LiveVehicleClient(creds.car, creds.account, b.device, [], async (vin) =>
          (await host.read(await stateIdentityKey(b.account, vin))) === 'false' ? 'vehicle' : defaultStateIdentity
        );
        s.checkedAt = 0;
      }
      if (!s.vehicle || Date.now() - s.checkedAt >= 60_000) {
        const list = await s.client.getVehicles(6000);
        check(s);
        s.vehicle = list.find((v) => v.id === b.vehicle);
        s.checkedAt = Date.now();
      }
      if (!usable(s.vehicle, b)) throw new Paused('revoked');
      const report = await s.client.getState(b.vehicle, 6000, renewed);
      check(s);
      // App sign-out, permission changes or a foreground credential refresh
      // can overtake the network response. Discard such a response.
      if (raw !== (await host.read('leapmotor-session'))) throw new Error('changed');
      if (report.vehicleId !== b.vehicle || !usable(s.vehicle, b)) throw new Paused('revoked');
      return b.location &&
        (!s.vehicle!.shared || s.vehicle!.grants?.location === true) &&
        (!stored?.shared || stored.grants?.location === true)
        ? report
        : { ...report, latitude: null, longitude: null };
    }
    if (vehicleRenewalDue(creds.car, 30_000)) await renew();
    try {
      return await read();
    } catch (e) {
      if (!vehicleCredentialsRejected(e)) throw e;
      await renew();
      return read(true);
    }
  }
  function schedule(s: Active, delay: number) {
    if (active !== s) return;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => void poll(s), delay);
  }
  function poll(s: Active): Promise<void> {
    if (s.reading) return s.reading;
    if (s !== active) return Promise.resolve();
    clearTimeout(s.timer);
    const run = async () => {
      const now = Date.now(),
        { log, stats, binding } = s;
      const gap = now - (log.lastTickAt ?? now);
      if (gap > (log.maxGapMs || 0)) {
        log.maxGapMs = gap;
        log.maxGapEndedAt = now;
      }
      log.lastTickAt = now;
      log.ticks++;
      const hour = Math.floor(now / 3600000) * 3600000;
      if (log.hours.at(-1)?.at !== hour) log.hours = [...log.hours.slice(-47), { at: hour, ticks: 0 }];
      const row = log.hours.at(-1)!;
      row.ticks++;
      try {
        s.poll.beforeRequest(now);
        const state = await (binding.account.startsWith('backend:') ? paired(s) : direct(s));
        check(s);
        const received = Date.now();
        s.poll.observe(state, received);
        const delay = s.poll.delay(received, !!s.view);
        const report = { queue: binding.queue, state, received, delay, payload: {}, t03: false };
        stats.lastSuccess = received;
        row.replies = (row.replies ?? 0) + 1;
        const frame = cloudFrame(
          state,
          binding.location,
          received,
          delay,
          s.vehicle?.declaredPowertrain,
          isC10(s.vehicle)
        );
        const parking = frame && s.park.observe(frame, received);
        if (!frame || state.freshness !== 'fresh') row.invalidTime = (row.invalidTime ?? 0) + 1;
        else if (!parking && frame.at <= (stats.lastReport ?? 0)) row.repeat = (row.repeat ?? 0) + 1;
        else {
          // A clear or a vehicle switch must not race a pending database
          // write. Network requests themselves never block the serial queue.
          await serial(async () => {
            check(s);
            await host.append(binding.queue, [JSON.stringify(parking || frame)]);
          });
          check(s);
          stats.lastReport = frame.at;
          stats.lastWrite = Date.now();
          row.committed = (row.committed ?? 0) + 1;
        }
        s.last = report;
        host.publish('sample', { scope: s.scope, report });
        log.delayMs = delay;
      } catch (e) {
        if (s !== active) return;
        if (e instanceof Paused || e instanceof CloudSessionExpired) {
          await serial(() => stop(e instanceof Paused ? e.message : 'auth', s));
          return;
        }
        log.lastFailureAt = Date.now();
        log.lastFailure = e instanceof CloudRateLimited ? 'rate' : 'read';
        if (e instanceof CloudRateLimited) s.poll.rateLimit();
        log.delayMs = s.poll.limited() ? s.poll.delay() : 30_000;
      }
      await serial(async () => {
        if (s === active) await host.save(s.scope, JSON.stringify(s.stats));
      });
    };
    s.reading = run()
      .catch(() => {
        s.log.delayMs = 30_000;
      })
      .finally(() => {
        s.reading = undefined;
        schedule(s, s.log.delayMs);
      });
    return s.reading;
  }
  async function start(scope: string, binding: RecorderBinding) {
    if (disposed) throw new Error('inactive');
    if (!validBinding(scope, binding)) throw new Error('binding');
    if (active?.scope === scope && JSON.stringify(binding) === JSON.stringify(active.binding)) return;
    await stop('scope-change');
    const state = stats(scope);
    if (state.queue !== binding.queue) {
      state.queue = binding.queue;
      state.lastReport = state.lastSuccess = state.lastWrite = undefined;
      state.sessions = [];
    }
    state.paused = undefined;
    const log: RecorderSession = { startedAt: Date.now(), ticks: 0, hours: [], delayMs: 6000 };
    const previous = state.sessions.at(-1);
    if (previous && !previous.stoppedAt) {
      previous.stoppedAt = previous.lastTickAt || previous.startedAt;
      previous.reason = 'process';
    }
    state.sessions = [...state.sessions.slice(-7), log];
    await host.background(true);
    try {
      await host.save(scope, JSON.stringify(state));
    } catch (error) {
      await host.background(false);
      throw error;
    }
    active = {
      scope,
      binding,
      log,
      stats: state,
      poll: new VehiclePolling(),
      park: new RepeatedReportParking(),
      checkedAt: 0,
    };
    if (disposed) return;
    host.publish('status', { scope, running: true, reason: '' });
    void poll(active);
  }
  return {
    dispose() {
      disposed = true;
      return serial(() => stop('process'));
    },
    interrupted: (user) => serial(() => stop(user ? 'notification' : 'timeout')),
    async call(method: string, input: object) {
      if (disposed) throw new Error('inactive');
      const arg = input as Input;
      const { scope, binding, queue } = arg;
      if (method === 'stop') {
        await serial(() => stop(arg.reason === 'scope-change' ? arg.reason : 'user'));
        return {};
      }
      // Android used a separate pre-VIN journal. This port never wrote that format.
      if (method === 'clear') return {};
      if (!scopeId(scope)) throw new Error('scope');
      switch (method) {
        case 'start':
          await serial(() => start(scope, binding));
          break;
        case 'reconcile':
          if (!validBinding(scope, binding)) throw new Error('scope');
          await serial(async () => {
            if (active && (active.scope !== scope || JSON.stringify(binding) !== JSON.stringify(active.binding)))
              await stop('scope-change');
          });
          break;
        case 'getDiagnostics': {
          const s = active?.scope === scope ? active : undefined;
          return { ...stats(scope), running: !!s, pending: s ? await host.count(s.binding.queue) : 0 };
        }
        case 'setView': {
          const s = active;
          if (s?.scope !== scope || s.binding.queue !== queue || !arg.id) break;
          if (arg.active) {
            s.view = arg.id;
            if (!s.reading && !s.poll.limited())
              schedule(s, Math.max(50, 6000 - (Date.now() - (s.log.lastTickAt || 0))));
          } else if (s.view === arg.id) s.view = undefined;
          break;
        }
        case 'read': {
          const s = active;
          if (s?.scope !== scope || s.binding.queue !== queue) return { owned: false };
          if (arg.refresh && s.reading) await s.reading;
          else if (arg.refresh && !s.poll.limited() && (arg.manual || !s.last || Date.now() - s.last.received >= 5000))
            await poll(s);
          return s === active ? { owned: true, report: s.last } : { owned: false };
        }
        case 'stage':
          if (
            !Array.isArray(arg.frames) ||
            !arg.frames.every((f) => f && Number.isFinite(f.at) && Array.isArray(f.changed) && f.data)
          )
            throw new Error('frames');
          await serial(() =>
            host.append(
              scope,
              arg.frames.map((frame) => JSON.stringify(frame))
            )
          );
          break;
        case 'batch':
          return host.batch(scope);
        case 'ack':
          if (!Number.isSafeInteger(arg.cursor) || arg.cursor <= 0) throw new Error('cursor');
          await host.ack(scope, arg.cursor);
          break;
        case 'clearScope':
          await serial(async () => {
            if (active?.binding.queue === scope) await stop('scope-change');
            await host.clear(scope);
          });
          break;
        default:
          throw new Error('method');
      }
      return {};
    },
  };
}
