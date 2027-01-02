import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, createCipheriv, randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { buildRecorderWorker } from '../scripts/quick-worker.mjs';
import type { RecorderHost, NativeRecorder } from '../native/harmony/RecorderWorker';
import { recordingJournalScope, recordingScope } from '../src/data/recordingDiagnostics.ts';
import type { Frame } from '../src/data/ha/measurements.ts';

let create: (host: RecorderHost) => NativeRecorder;
before(async () => {
  const source = (await buildRecorderWorker(false))[0].output[0].code;
  create = (await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))).createRecorder;
});

function fixture(paired = false, location = true) {
  const account = paired ? 'backend:fixture:device' : 'owner';
  const vin = 'TESTCAR0000000001';
  const key = account + ':A';
  const scope = recordingScope(key);
  const queue = recordingJournalScope(key, vin);
  const binding = { queue, account, device: 'device', vehicle: 'A', vin, location };
  const entries: { id: number; queue: string; frame: Frame }[] = [];
  const sessions = new Map<string, string>();
  let cursor = 0;
  const events: any[] = [];
  const now = Date.now();
  const car = { id: 'A', vin, grants: { mileage: true, location: true, control: false } };
  const session = JSON.stringify({
    account: { userId: account, token: 'sample', expiresAt: now + 600000 },
    car: {
      userId: 'test-service',
      accessToken: 'fixture'.repeat(12),
      hkdfKeyHex: 'ab'.repeat(16),
      expiresAt: now + 600000,
    },
    deviceId: 'device',
    accountScope: account,
    vehicles: [car],
  });
  let at = now;
  const readings = {
    vehicleId: 'A',
    mileageAllowed: true,
    locationAllowed: true,
    controlAllowed: false,
    freshness: 'fresh',
    soc: 52,
    odometer: 100,
    charging: 'unplugged',
    latitude: 31,
    longitude: 121,
    tirePressureKpa: [],
    gear: 3,
    isDriving: true,
    speedKmh: 25,
    chargingPowerKw: 0,
  };
  const host: RecorderHost = {
    digest: async (d) => Uint8Array.from(createHash('sha256').update(d).digest()),
    sign: async (k, d) => Uint8Array.from(createHmac('sha256', k).update(d).digest()),
    encrypt: async (k, iv, d) => {
      const c = createCipheriv('aes-128-cbc', k, iv);
      return Buffer.concat([c.update(d), c.final()]);
    },
    random: (size) => randomBytes(size),
    encode: (x) => new TextEncoder().encode(x),
    toBase64: (data) => Buffer.from(data).toString('base64'),
    fromBase64: (x) => Buffer.from(x, 'base64'),
    read: async (name) => (name.startsWith('state-identity:') ? '' : session),
    replace: async () => false,
    http: async (raw) => {
      const path = new URL(JSON.parse(raw).url).pathname;
      const data = path.endsWith('/vehicle/list')
        ? { bindcars: [{ vin, carId: 'A', seriesName: 'C10' }] }
        : path.endsWith('/getCarRoute')
          ? { vin, appCenter: 'https://appgateway.leapmotor.com', appRegion: 'https://appgateway.leapmotor.com' }
          : { vin, collectTimeMs: at, signalMap: { sts: at, 1010: 3, 1319: 42, 1149: 0, 3: 31, 2: 121 } };
      return JSON.stringify({ status: 200, body: JSON.stringify({ code: 0, data }) });
    },
    backend: async (target, stored, body) => {
      assert.deepEqual(target, [account, 'A', vin]);
      assert.equal(stored, session);
      assert.equal(JSON.parse(body).operation, 'state');
      return JSON.stringify({ result: { ...readings, updatedAt: at, reportedAt: at } });
    },
    background: async () => {},
    publish: (event, data) => events.push({ event, ...data }),
    append: async (queue, rows) => {
      for (const row of rows) entries.push({ queue, id: ++cursor, frame: JSON.parse(row) });
    },
    batch: async (queue) => {
      const rows = entries.filter((row) => row.queue === queue);
      return { cursor: rows.at(-1)?.id ?? 0, rows: rows.map((row) => ({ frame: row.frame })) };
    },
    count: async (queue) => entries.filter((e) => e.queue === queue).length,
    ack: async (queue, id) => {
      for (let n = entries.length - 1; n >= 0; n--)
        if (entries[n].queue === queue && entries[n].id <= id) entries.splice(n, 1);
    },
    clear: async (queue) => host.ack(queue, cursor),
    load: (id) => sessions.get(id) ?? '',
    save: async (id, data) => {
      sessions.set(id, data);
    },
  };
  const service = create(host);
  const call = (method: string, extra: object = {}) =>
    service.call(method, { scope, queue, binding, ...extra }) as Promise<any>;
  const sample = async () => {
    at += 1000;
    return (await call('read', { refresh: true, manual: true })).report;
  };
  const ready = async () => {
    await call('start');
    await call('read', { refresh: true });
  };
  return { host, entries, readings, scope, queue, binding, events, call, service, ready, sample, sessions };
}

test('Harmony native cloud collector uses the bound account and commits before publishing, without location when denied', async (t) => {
  const f = fixture(false, false);
  t.after(() => f.call('stop'));
  await f.ready();
  assert.deepEqual(
    f.events.map((v) => v.event),
    ['status', 'sample']
  );
  assert.equal(f.entries.length, 1);
  const report = f.events[1].report;
  assert.equal(report.state.vehicleId, 'A');
  assert.equal(report.state.latitude, null);
  assert.equal(f.entries[0].frame.data.position, null);
  assert.equal(report.delay, 6000);
  assert.equal((await f.call('read', { queue: 'other' })).owned, false);
  await f.call('read', { refresh: true, manual: true });
  assert.equal(f.entries.length, 1);
  await f.call('stop');
  assert.equal((await f.call('getDiagnostics')).paused, 'user');
  assert.doesNotMatch(JSON.stringify([...f.sessions.values()]), /TESTCAR|owner|device|latitude|fixture/);
});

test('Harmony driving, charging, revocation and a durable scoped journal across WebView loss', async (t) => {
  const f = fixture(true);
  t.after(() => f.call('stop'));
  await f.ready();
  assert.equal(f.entries[0]?.frame.data.position?.lat, 31);
  Object.assign(f.readings, {
    charging: 'charging',
    isDriving: false,
    gear: 0,
    speedKmh: 0,
    chargingPowerKw: 34,
    soc: 54,
  });
  const sample = await f.sample();
  assert.equal(sample.delay, 60000);
  assert.equal(f.entries[1].frame.data.charge, 'charging');
  assert.equal(f.entries[1].frame.data.power, 34);
  f.readings.locationAllowed = false;
  assert.equal((await f.sample()).state.longitude, null);
  assert.equal(f.entries[2].frame.data.position, null);
  const pending = await f.call('batch', { scope: f.queue });
  assert.equal(pending.rows.length, 3);
  await f.call('stage', { scope: f.queue, frames: [{ at: Date.now(), data: {}, changed: [], tripBoundary: 'ended' }] });
  await f.service.interrupted(false);
  assert.equal((await f.call('getDiagnostics')).sessions.at(-1).reason, 'timeout');
  const restarted = create(f.host);
  await restarted.call('ack', { scope: recordingScope('other'), cursor: pending.cursor });
  assert.equal(f.entries.length, 4);
  await restarted.call('ack', { scope: f.queue, cursor: pending.cursor });
  assert.equal(f.entries.length, 1);
  await restarted.call('clearScope', { scope: f.queue });
  assert.equal(f.entries.length, 0);
  await f.ready();
  f.readings.mileageAllowed = false;
  await f.sample();
  assert.equal((await f.call('getDiagnostics')).paused, 'revoked');
  assert.equal(f.events.at(-1).running, false);
});

test('Harmony drops late samples on scope change, honors notification dismissal and handles denied service start', async () => {
  const f = fixture(true);
  await assert.rejects(f.call('start', { binding: { ...f.binding, vin: 'other' } }));
  const resume = f.host.background;
  f.host.background = async () => {
    throw new Error('denied');
  };
  await assert.rejects(f.call('start'));
  assert.equal((await f.call('getDiagnostics')).running, false);
  f.host.background = resume;
  const original = f.host.backend;
  let resolve!: () => void;
  const gate = new Promise<void>((r) => {
    resolve = r;
  });
  f.host.backend = async (...args) => {
    await gate;
    return original(...args);
  };
  await f.call('start');
  await f.call('stop', { reason: 'scope-change' });
  resolve();
  await wait(20);
  assert.equal(f.entries.length, 0);
  f.host.backend = original;
  await f.ready();
  await f.service.interrupted(true);
  assert.equal((await f.call('getDiagnostics')).paused, 'notification');
});

test('Harmony serializes deletion with a pending database insert and does not republish a cleared journal', async () => {
  const f = fixture(true);
  let entered!: () => void, release!: () => void;
  const writing = new Promise<void>((r) => {
    entered = r;
  });
  const resume = new Promise<void>((r) => {
    release = r;
  });
  const original = f.host.append;
  f.host.append = async (...args) => {
    entered();
    await resume;
    await original(...args);
  };
  await f.call('start');
  await writing;
  const clear = f.call('clearScope', { scope: f.queue });
  await wait(10);
  release();
  await clear;
  assert.equal(f.entries.length, 0);
  assert.equal((await f.call('getDiagnostics')).running, false);
  await wait(20);
  assert.equal(f.entries.length, 0);
});
test('Harmony rejects late telemetry after logout and retries with a current account on the next poll', async (t) => {
  for (const paired of [true, false]) {
    const f = fixture(paired);
    t.after(() => f.call('stop'));
    const read = f.host.read;
    let revoked = false;
    f.host.read = (name) => (revoked ? Promise.resolve('') : read(name));
    const backend = f.host.backend;
    f.host.backend = async (...args) => {
      const reply = await backend(...args);
      revoked = true;
      return reply;
    };
    const http = f.host.http;
    f.host.http = async (raw) => {
      const reply = await http(raw);
      if (reply.includes('signalMap')) revoked = true;
      return reply;
    };
    await f.ready();
    assert.equal(revoked, true);
    assert.equal(f.entries.length, 0);
    assert.equal(
      f.events.some((item) => item.event === 'sample'),
      false
    );
    f.host.read = read;
    f.host.backend = backend;
    f.host.http = http;
    await f.sample();
    assert.equal(f.entries.length, 1);
    await f.call('stop');
  }
});

test('Harmony ability teardown closes only the current recorder and leaves the journal resumable', async (t) => {
  const f = fixture(true);
  const switches: boolean[] = [];
  f.host.background = async (on) => {
    switches.push(on);
  };
  await f.ready();
  await f.service.dispose();
  assert.deepEqual(switches, [true, false]);
  await assert.rejects(f.call('start'));
  const restored = create(f.host);
  t.after(() => restored.dispose());
  const stats = (await restored.call('getDiagnostics', { scope: f.scope })) as any;
  assert.equal(stats.paused, undefined);
  assert.equal(stats.sessions.at(-1).reason, 'process');
  await restored.call('start', { scope: f.scope, binding: f.binding });
  await restored.call('read', { scope: f.scope, queue: f.queue, refresh: true });
  assert.deepEqual(switches, [true, false, true]);
  assert.equal(f.entries.length, 1);
});
