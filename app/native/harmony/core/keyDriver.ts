import type { KeyDriver, KeyHost, Nearby } from '../KeyWorker';
import {
  begin,
  directEnrollment,
  expires,
  finish,
  localKey,
  revoked,
  uuid,
  verify,
  visible,
  type Args,
  type Credential,
} from './keyGrant';
import { requireKey, settings, VehicleRejected, VehicleWire, type Mode } from './vehicleWire';

type Run = { at: number; automatic: boolean; events: { step: string; ms: number; code?: number }[] };
type Link = {
  id: string;
  key: Credential;
  run: Run;
  wire?: VehicleWire;
  ready: boolean;
  locked: boolean | null;
  waiting?: (error: Error) => void;
  pick?: (id: string) => void;
  busy?: boolean;
  minor?: 8 | 9;
};
const off = { enabled: false, paused: false, pending: false, running: false };
const automatic = (k?: Credential) =>
  !!k && !k.pending && !k.paused && !k.configurationPending && (k.autoUnlock || k.autoLock);

// Owned by the application, not by a route. At most one vehicle, pending
// approval and GATT session per installation. No PIN or network-lock fallback.
export function createKeyDriver(host: KeyHost): KeyDriver {
  let saved: Credential | undefined;
  let disposed = false;
  let loaded = false;
  let link: Link | undefined;
  let runs: Run[] = [];
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  let reviewTimer: ReturnType<typeof setTimeout> | undefined;
  let pending: Awaited<ReturnType<typeof begin>> | undefined;
  let writing = Promise.resolve();
  let pendingPause: Credential | undefined;
  let taskChange = Promise.resolve();
  let authorizing = false,
    stopped = false,
    background = false;
  let foreground = host.foreground();
  let failed = false;
  const matches = (k: Credential, paired: boolean, arg: Args) =>
    !!k.lease === paired && k.vin === arg.vin && visible(k) === arg.accountId;
  const same = (s: Link) => link === s && saved === s.key && !s.key.paused && expires(s.key) > Date.now();
  const emit = () => {
    if (disposed) return;
    host.publish(false, 'sessionChanged', {});
    host.publish(true, 'sessionChanged', {});
  };
  const trace = (s: Link, step: string, code?: number) => {
    if (s.run.events.length < 32) s.run.events.push({ step, ms: Math.max(0, Date.now() - s.run.at), code });
  };
  async function load() {
    await writing;
    requireKey(!disposed);
    if (loaded) return;
    const value = await host.read(localKey);
    requireKey(!disposed);
    if (loaded) return;
    saved = value ? JSON.parse(value) : undefined;
    loaded = true;
    review();
  }
  async function store(
    old: Credential | undefined,
    value: Credential | undefined,
    current: () => boolean = () => true
  ) {
    const job = writing.then(async () => {
      requireKey(old === saved && current());
      await host.save(value ? JSON.stringify(value) : '');
      // Revocation may have superseded this write while the vault was open.
      requireKey(old === saved);
      if (!current()) {
        await host.save(old ? JSON.stringify(old) : '');
        throw new Error('蓝牙操作已取消。');
      }
      saved = value;
      pendingPause = undefined;
    });
    writing = job.catch(() => {});
    await job;
    review();
  }
  function task(on: boolean) {
    taskChange = taskChange.then(async () => {
      if (on === background || (on && (stopped || !automatic(saved)))) return;
      try {
        await host.background(on);
        background = on;
      } catch {
        if (on) failed = true;
      }
    });
    return taskChange;
  }
  function review() {
    clearTimeout(reviewTimer);
    if (!disposed && saved && !saved.paused) {
      reviewTimer = setTimeout(
        () => void reconcile(true).catch(() => review()),
        Math.min(300000, Math.max(1, expires(saved) - Date.now()))
      );
    }
  }
  function reconnect(delay = 15000) {
    clearTimeout(scheduled);
    const k = saved;
    if (!automatic(k) || stopped || link || !k || (!foreground && !background)) return;
    scheduled = setTimeout(() => {
      if (saved !== k || !automatic(k) || stopped || link || pending) return;
      void connect(k, host.uuid(), settings(k), true, false).catch(() => {});
    }, delay);
  }
  function end(s?: Link, retry = false) {
    if (!s || link !== s) return;
    link = undefined;
    s.waiting?.(new Error('蓝牙连接已中断。'));
    s.wire?.close();
    host.close(s.id);
    if (retry) {
      failed = true;
      trace(s, 'LINK_LOST');
      reconnect();
    }
    emit();
  }
  async function pause(k: Credential, remove = false) {
    if (saved !== k) return;
    // Fail closed synchronously. A locked phone can deny a secure asset
    // update until the app next comes to the foreground.
    const paused = (saved = { ...k, paused: true });
    pending = undefined;
    clearTimeout(scheduled);
    clearTimeout(reviewTimer);
    end(link);
    const stop = task(false);
    try {
      await store(paused, remove ? undefined : paused);
      if (remove) runs = [];
    } catch (err) {
      if (saved === paused) pendingPause = paused;
      if (remove) throw err;
    } finally {
      await stop;
      emit();
    }
  }
  async function reconcile(network = false) {
    await load();
    const k = saved;
    if (!k) return;
    if (k.paused) {
      if (foreground && pendingPause === k) await store(k, k);
      return;
    }
    try {
      await verify(host, k);
    } catch {
      // A locked vault can be temporarily unreadable. Never use an unverified
      // binding; retain the credential for revalidation after unlock.
      if (saved === k) {
        end(link);
        await task(false);
        if (foreground || expires(k) <= Date.now()) await pause(k);
      }
      review();
      return;
    }
    if (saved !== k) return;
    if (network && k.lease && (await revoked(host, k).catch(() => false))) {
      await pause(k);
      return;
    }
    if (saved !== k) return;
    if (automatic(k) && !stopped) {
      if (foreground && !background) await task(true);
      if (!link) reconnect(250);
    }
    review();
  }
  function state(k: Credential) {
    return {
      enabled: !k.paused,
      paused: k.paused,
      pending: !k.paused && k.pending,
      ...settings(k),
      ...(k.lease && { grantId: k.lease.grantId, validUntil: k.lease.validUntil }),
      firstDiscovery: !k.peripheral,
      running: automatic(k) ? background : !!link,
      connectionIssue: failed && !link,
      configurationPending: !k.paused && !!k.configurationPending,
      zonePending: k.zone !== k.appliedZone,
    };
  }
  const view = (k: Credential) => {
    const s = link;
    const id = { vin: k.vin, accountId: visible(k) };
    if (!s?.ready || !same(s) || s.key !== k) return { ...id, connected: false, authenticated: false, features: [] };
    return {
      ...id,
      sessionId: s.id,
      connected: true,
      authenticated: true,
      features: ['key'],
      locked: s.locked,
      passiveKey: state(k),
    };
  };
  async function phase<T>(s: Link, stage: string, step: string, ms: number, work: () => Promise<T>, attempt?: number) {
    requireKey(same(s));
    trace(s, step);
    host.publish(!!s.key.lease, 'keyProgress', { sessionId: s.id, stage, attempt });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const lost = new Promise<never>((_, reject) => {
        s.waiting = reject;
        timer = setTimeout(
          () => reject(new Error('等待车辆超时，请在车旁重试。')),
          Math.max(0, Math.min(ms, expires(s.key) - Date.now()))
        );
      });
      const result = await Promise.race([lost, work()]);
      requireKey(same(s));
      return result;
    } catch (error) {
      if (link === s && !(error instanceof VehicleRejected)) {
        const failure =
          error instanceof Error && error.message.includes('超时')
            ? 'EXPIRED'
            : stage === 'scanning'
              ? 'SCAN_FAILED'
              : stage === 'discovering'
                ? 'SERVICE_FAILED'
                : stage === 'subscribing'
                  ? 'SUBSCRIBE_FAILED'
                  : stage === 'authenticating'
                    ? 'INVALID_RESPONSE'
                    : 'STOPPED';
        trace(s, failure);
      }
      throw error;
    } finally {
      s.waiting = undefined;
      clearTimeout(timer);
    }
  }
  async function find(s: Link, rescan: boolean) {
    const candidates = new Map<string, Nearby>();
    const known = !rescan && (s.key.peripheral || s.key.address);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let exact: Nearby | undefined;
    try {
      await phase(
        s,
        'scanning',
        'SCAN',
        11000,
        () =>
          new Promise<void>((resolve, reject) => {
            host
              .scan(s.id, (devices) => {
                if (!same(s)) return;
                for (const d of devices) {
                  if (!d.id) continue;
                  if (known && d.id.toUpperCase() === known.toUpperCase()) {
                    exact = d;
                    resolve();
                    return;
                  }
                  if (s.run.automatic || candidates.size >= 12) continue;
                  candidates.set(d.id, d);
                  if (!timer) timer = setTimeout(resolve, 2000);
                }
              })
              .catch(reject);
          })
      );
    } finally {
      clearTimeout(timer);
      await host.stopScan(s.id).catch(() => {});
    }
    if (exact) return exact;
    // Harmony may supply a private device identifier. Never infer a match
    // from signal strength or silently use the first compatible vehicle.
    requireKey(!s.run.automatic && foreground && candidates.size, '未发现已绑定的车辆蓝牙。');
    const options = [...candidates.values()].map((d, i) => ({ token: host.uuid(), d, index: i + 1 }));
    try {
      return await phase(
        s,
        'choosing',
        'FOUND',
        60000,
        () =>
          new Promise<Nearby>((resolve, reject) => {
            s.pick = (id) => {
              const chosen = options.find((v) => v.token === id);
              if (!chosen || !foreground) reject(new Error('设备列表已失效。'));
              else resolve(chosen.d);
            };
            host.publish(!!s.key.lease, 'keyCandidates', {
              sessionId: s.id,
              candidates: options.map(({ token, d, index }) => ({
                id: token,
                ordinal: index,
                name: d.name.replace(/[\u0000-\u001F\u007F]/g, '').slice(0, 48) || '附近车辆 ' + index,
                signal: d.signal,
                minor: d.minor,
              })),
            });
          })
      );
    } finally {
      s.pick = undefined;
    }
  }
  async function connect(k: Credential, id: string, mode: Mode, auto: boolean, rescan: boolean) {
    requireKey(saved === k && uuid(id) && !k.paused && (!auto || automatic(k)) && !pending && !authorizing);
    if (!auto) {
      requireKey(foreground);
      stopped = false;
    }
    requireKey(!link?.busy, '上一条蓝牙操作尚未结束。');
    clearTimeout(scheduled);
    if (link) end(link);
    const s: Link = { key: k, id, ready: false, locked: null, run: { at: Date.now(), automatic: auto, events: [] } };
    link = s;
    runs = [s.run, ...runs.slice(0, 5)];
    failed = false;
    try {
      await phase(s, 'starting', 'BEGIN', 10000, () => verify(host, k));
      const device = await find(s, rescan);
      s.minor = k.protocolMinor ?? (device.minor === 8 ? 8 : 9);
      await phase(s, 'connecting', 'CONNECT', 15000, () => host.connect(id, device.id, () => end(s, true)));
      trace(s, 'CONNECTED');
      await phase(s, 'discovering', 'SERVICES', 11000, () => host.discover(id));
      const next = { ...k, ...mode, protocolMinor: s.minor };
      const wire = new VehicleWire(host, id, next, (locked) => {
        if (!same(s) || !s.ready) return;
        s.locked = locked;
        host.publish(!!k.lease, 'lockStateChanged', {});
      });
      s.wire = wire;
      await phase(s, 'subscribing', 'SUBSCRIBE', 8000, () =>
        host.subscribe(id, (packet) => {
          if (!same(s)) return;
          try {
            wire.receive(packet);
          } catch {
            end(s, true);
          }
        })
      );
      // Retry only the authentication handshake, never a lock action. The
      // same bounded busy/parameter negotiation is used on the other phones.
      let busy = 0,
        alternate = false;
      for (let attempt = 1; ; attempt++) {
        requireKey(same(s));
        await verify(host, k);
        try {
          s.locked = await phase(s, 'authenticating', 'AUTH', 14500, () => wire.authenticate(next), attempt);
          break;
        } catch (error) {
          if (!(error instanceof VehicleRejected) || !same(s)) throw error;
          let delay = 0;
          if (error.code === 17 && busy < 2) {
            busy++;
            delay = busy === 1 ? 1200 : 800;
          } else if (error.code === 9 && !alternate) alternate = true;
          else throw error;
          trace(s, 'AUTH_RETRY', error.code);
          if (error.code === 9 || busy === 2) next.protocolMinor = s.minor = next.protocolMinor === 9 ? 8 : 9;
          if (delay) await new Promise<void>((resolve) => setTimeout(resolve, delay));
        }
      }
      trace(s, 'AUTHENTICATED');
      await verify(host, k);
      let confirmed = false;
      try {
        await phase(s, 'configuring', 'CONFIG', 9500, () => wire.configure(next, s.minor));
        confirmed = true;
      } catch (error) {
        if (!same(s)) throw error;
      }
      trace(s, confirmed ? 'CONFIGURED' : 'CONFIG_PENDING');
      await verify(host, k);
      // A passive reconnect uses the binding that was already confirmed by
      // the user. It must not need to rewrite a protected asset while locked.
      if (auto && !confirmed) throw new Error('车辆暂未确认感应设置。');
      const value = auto
        ? k
        : {
            ...next,
            peripheral: device.id,
            pending: false,
            configurationPending: !confirmed,
            appliedZone: confirmed ? next.zone : k.appliedZone,
          };
      if (!auto) {
        try {
          await store(k, value, () => same(s));
        } catch (error) {
          trace(s, 'SAVE_FAILED');
          throw error;
        }
      }
      s.key = value;
      requireKey(same(s));
      s.ready = true;
      trace(s, 'READY');
      await task(automatic(value));
      requireKey(same(s));
      emit();
      return view(value);
    } catch (e) {
      if (link === s) {
        if (e instanceof VehicleRejected) {
          trace(s, 'REJECTED', e.code);
          failed = stopped = true;
          end(s);
          await task(false);
        } else end(s, true);
      }
      throw e;
    }
  }
  async function authorize(method: string, arg: Args): Promise<object> {
    if (method === 'registration') return { publicKey: await host.registration(true) };
    if (method === 'cancelAuthorization') {
      if (pending?.sessionId === arg.sessionId) pending = undefined;
      return {};
    }
    if (method === 'suspendAuthorization') {
      const k = saved;
      if (
        k?.lease &&
        k.lease.scope === arg.scope &&
        k.vin === arg.vin &&
        k.ref === arg.vehicleId &&
        k.lease.grantId === arg.grantId
      )
        await pause(k);
      return {};
    }
    requireKey(!authorizing && !link && foreground);
    if (pending && Date.now() - pending.started >= 60000) pending = undefined;
    authorizing = true;
    try {
      if (method === 'beginAuthorization') {
        requireKey(!pending);
        const req = await begin(host, arg, saved);
        requireKey(req.original === saved && foreground);
        pending = req;
        return { requestId: req.requestId, sessionId: req.sessionId, purpose: req.purpose };
      }
      const req = pending;
      requireKey(method === 'finishAuthorization' && req && req.original === saved);
      const current = () => pending === req && foreground && Date.now() < req.started + 60000;
      const k = await finish(host, req, arg, current);
      await store(req.original, k, current);
      pending = undefined;
      stopped = false;
      failed = false;
      runs = [];
      emit();
      return {
        scope: req.scope,
        vehicleId: req.vehicleId,
        vin: k.vin,
        sessionId: req.sessionId,
        purpose: req.purpose,
        ...settings(k),
        enabled: true,
        paused: false,
        pending: true,
        firstDiscovery: !k.peripheral,
        running: false,
        grantId: k.lease!.grantId,
        validUntil: k.lease!.validUntil,
      };
    } finally {
      authorizing = false;
    }
  }
  return {
    async dispose() {
      disposed = true;
      foreground = false;
      stopped = true;
      pending = undefined;
      clearTimeout(scheduled);
      clearTimeout(reviewTimer);
      end(link);
      await task(false);
      await writing;
      saved = pendingPause = undefined;
      runs = [];
    },
    reconcile: () => reconcile(true),
    visibility: (visible) => {
      if (disposed) return;
      foreground = visible;
      if (!visible) {
        pending = undefined;
        if (link && !link.run.automatic && !link.ready) end(link);
      } else void reconcile(true).catch(() => {});
    },
    backgroundCancelled: () => {
      background = false;
      stopped = true;
      clearTimeout(scheduled);
      end(link);
      emit();
    },
    async call(paired, method, input) {
      const arg = input as Args;
      await load();
      if (
        paired &&
        [
          'registration',
          'beginAuthorization',
          'finishAuthorization',
          'cancelAuthorization',
          'suspendAuthorization',
        ].includes(method)
      )
        return authorize(method, arg);
      let k = saved;
      if (method === 'disconnectKey' || method === 'selectKeyDevice') {
        const s = link;
        if (!s || !!s.key.lease !== paired || s.id !== arg.sessionId) {
          requireKey(method === 'disconnectKey');
          return {};
        }
        if (method === 'selectKeyDevice') {
          requireKey(s.pick && foreground);
          s.pick(arg.candidateId);
        } else if (!s.ready || !automatic(s.key)) end(s);
        return {};
      }
      if (method === 'pausedKeyStatus') {
        if (!k) return { status: 'none' };
        const raw = await host.read('leapmore-backend');
        const list = raw && JSON.parse(raw);
        const target = list?.vehicles?.find((v: { id: string }) => v.id === arg.vehicleId);
        return {
          status:
            target?.vin === k.vin && arg.scope === list.accountScope ? (k.pending ? 'pending' : 'paused') : 'none',
        };
      }
      if (method === 'enrollKey') {
        requireKey(
          !paired && !pending && !authorizing && !link && (!k || (matches(k, false, arg) && k.paused)),
          '请先确认原机钥匙状态，避免覆盖已有记录。'
        );
        const next = await directEnrollment(host, arg);
        await store(k, next, () => foreground);
        runs = [];
        failed = false;
        stopped = false;
        emit();
        return { accountId: next.account, vin: next.vin, ...state(next) };
      }
      if (method === 'getPassiveKey' || method === 'getSession' || method === 'getKeyDiagnostics') {
        if (!k || !matches(k, paired, arg)) {
          if (method === 'getPassiveKey' && paired && k?.paused && k.vin === arg.vin)
            return { ...off, paused: true, ...settings(k) };
          if (method === 'getKeyDiagnostics') return { runs: [] };
          return method === 'getPassiveKey' ? off : { connected: false, authenticated: false, features: [] };
        }
        if (!k.paused) {
          try {
            await verify(host, k);
          } catch {
            await pause(k);
            k = saved;
          }
        }
        if (!k || !matches(k, paired, arg) || saved !== k) return off;
        if (method === 'getKeyDiagnostics') return { runs };
        return method === 'getPassiveKey' ? state(k) : view(k);
      }
      if (method === 'setKeyZone' && !k && !paired) return off;
      requireKey(k && matches(k, paired, arg) && (!paired || arg.grantId === k.lease?.grantId) && foreground);
      if (method === 'disableKey') {
        if (paired && arg.removeLocal === true) {
          const raw = await host.read('leapmore-backend');
          const car = JSON.parse(raw).vehicles.find((row: { id: string }) => row.id === k?.ref);
          requireKey(car?.vin === k.vin && car.backendAccess?.keyRecovery === 'manual-v1');
        }
        const remove = !paired || arg.removeLocal === true;
        await pause(k, remove);
        return { ...off, paused: !remove, removed: remove };
      }
      await verify(host, k);
      requireKey(k === saved);
      if (method === 'connectKey') {
        requireKey(arg.usePairedKey === true);
        return connect(k, arg.sessionId, settings({ ...arg, zone: k.zone }), false, arg.rescan === true);
      }
      const s = link;
      if (method === 'setKeyZone') {
        requireKey(!s || (s.ready && !s.busy));
        const value = { ...k, ...settings({ ...k, zone: arg.zone }) };
        if (s) s.busy = true;
        try {
          if (s?.wire && same(s)) {
            await s.wire.configure(value, s.minor);
            await verify(host, k);
            requireKey(same(s));
            value.appliedZone = value.zone;
            value.configurationPending = false;
          }
          await store(k, value, () => !s || same(s));
          if (s) s.key = value;
          emit();
          return state(value);
        } finally {
          if (s) s.busy = false;
        }
      }
      requireKey(
        method === 'setLock' &&
          s?.ready &&
          !s.busy &&
          same(s) &&
          s.wire &&
          arg.sessionId === s.id &&
          typeof arg.locked === 'boolean'
      );
      s.busy = true;
      try {
        await s.wire.lock(arg.locked);
        await verify(host, k);
        requireKey(same(s) && s.locked === arg.locked);
        return { vin: k.vin, accountId: visible(k), sessionId: s.id, locked: s.locked };
      } catch (e) {
        end(s);
        throw e;
      } finally {
        s.busy = false;
      }
    },
  };
}
