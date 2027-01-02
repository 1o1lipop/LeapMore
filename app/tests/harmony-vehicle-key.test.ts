import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createHash, randomUUID, generateKeyPairSync } from 'node:crypto';
import { createRequire } from 'node:module';
import { buildKeyWorker } from '../scripts/quick-worker.mjs';
import type { KeyDriver, KeyHost, VehicleCipher } from '../native/harmony/KeyWorker';
import { authorizePhoneKey } from '../src/features/vehicle/keyAuthorization.ts';

// The simulated vehicle shares fixture material with the test phone. No
// network, Bluetooth devices, real tickets or user accounts are involved.
let create: (host: KeyHost) => KeyDriver;
before(async () => {
  const js = (await buildKeyWorker(false))[0].output[0].code;
  create = (await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))).createKeyDriver;
});
const native = process.env.LEAPMORE_TEST_NATIVE_CIPHER
  ? createRequire(import.meta.url)(process.env.LEAPMORE_TEST_NATIVE_CIPHER)
  : null;
const vin = 'TEST0000000000000';
const account = 'test';
const scope = 'backend:instance:device';
const mode = { autoLock: false, autoUnlock: false, zone: 'default' as const };
const access = { historyOnly: false, bluetoothStatus: true, keyRecovery: 'manual-v1' };
const car = {
  id: 'A',
  vin,
  shared: false,
  boundOwner: true,
  shareExpiresAt: 0,
  backendAccess: access,
  carType: 'C10',
  commandRights: ['110'],
  grants: { control: true },
};
const direct = { accountId: account, vin };
const paired = { accountId: scope, vin };
function lab(backend = false) {
  const values = new Map<string, string>();
  const keyName = 'vehicle-key-native-v1';
  const registration = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    .publicKey.export({ format: 'der', type: 'spki' })
    .toString('base64');
  const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
  const peer = createECDH('prime256v1').generateKeys().toString('base64');
  const activation = {
    account,
    installation: hash(Buffer.from(registration, 'base64')).slice(0, 32),
    address: '11:22:33:44:55:66',
    keyType: 0,
    ecdhPublicKey: peer,
    passwordCard: 'fixture-data'.repeat(9),
    plainText: 'a;b;c;d;e;f',
    signResult: 'YWJjZA==',
    protocolMinor: 9,
  };
  const cloud = { account: { userId: account }, deviceId: 'login', vehicles: [car] };
  const pairing = {
    accountScope: scope,
    deviceId: 'device',
    instanceId: 'instance',
    vehicles: [car],
    kind: 'server',
    token: 'fixture-token-12345678900',
    url: 'https://test.invalid',
  };
  const switchPair = () => {
    values.delete('leapmotor-session');
    values.set('leapmore-backend', JSON.stringify(pairing));
  };
  if (backend) switchPair();
  else values.set('leapmotor-session', JSON.stringify(cloud));
  const events: any[] = [];
  const packets: Uint8Array[] = [];
  const slots = new Set<string>();
  let receive!: (d: Uint8Array) => void;
  let lose!: () => void;
  let cipher!: VehicleCipher;
  let seen = '',
    redirect = false,
    rejectSettings = false,
    deny = false,
    refuseCar = false,
    expired = false,
    unknown = false;
  let header: number[] = [],
    deliveries = 0;
  let pendingAck: (() => void) | undefined;
  let sentLocks = 0;
  const rejects: number[] = [];
  let extended = false;
  const host: KeyHost = {
    foreground: () => true,
    uuid: () => randomUUID(),
    encode: (s) => new TextEncoder().encode(s),
    decode: (s) => new TextDecoder().decode(s),
    base64: (b) => Buffer.from(b).toString('base64'),
    bytes: (s) => new Uint8Array(Buffer.from(s, 'base64')),
    hash: async (b) => Uint8Array.from(createHash('sha256').update(b).digest()),
    cipher: (sm, vin, peer, card) => {
      cipher = native
        ? native(sm, vin, peer, card)
        : { prefix: new Uint8Array(69), transform: (_e: boolean, b: Uint8Array) => b.slice(), close() {} };
      return cipher;
    },
    read: async (name) => values.get(name) || '',
    save: async (value) => {
      if (value) values.set(keyName, value);
      else values.delete(keyName);
    },
    registration: async () => registration,
    redeem: async (target, _session, request) => {
      deliveries++;
      const proof = JSON.parse(request);
      assert.deepEqual(target, [scope, car.id, vin]);
      assert.equal(proof.vehicle_ref, car.id);
      const tag = hash(['LeapMore/C10/account', registration, vin, account].join('\n'));
      assert.equal(
        proof.previous,
        proof.purpose === 'enroll'
          ? '-'
          : hash(['LeapMore/C10/previous', proof.receipt_id, tag, vin, 'owner', 0].join('\n'))
      );
      return JSON.stringify({
        ...proof,
        vin: redirect ? 'TEST0000000000001' : vin,
        share_until: 0,
        shared: false,
        account_tag: tag,
        valid_until: until,
        expires_at: Date.now() + (expired ? -1 : 12000),
        ...(proof.purpose === 'enroll' && { activation }),
      });
    },
    status: async () => (deny ? '{"error":{"code":"forbidden"}}' : ''),
    background: async (on) => {
      if (on) slots.add('ble');
      else slots.delete('ble');
    },
    publish: (p, event, data) => {
      events.push({ p, event, ...data });
    },
    scan: async (id, found) => {
      seen = id;
      found([{ id: unknown ? 'local-device-A' : activation.address, name: 'Fixture', signal: -46 }]);
    },
    stopScan: async () => {},
    connect: async (id, _device, lost) => {
      assert.equal(id, seen);
      lose = lost;
    },
    discover: async () => {},
    subscribe: async (_id, rx) => {
      receive = rx;
    },
    write: async (_id, bytes) => {
      assert.ok(bytes.length <= 20);
      header.push(...bytes);
      const auth = header[1] === 0xae;
      const len = auth
        ? 4 + (header[2] | (header[3] << 8))
        : 6 + (header[2] | (header[3] << 8) | (header[4] << 16) | (header[5] << 24));
      if (header.length < len) return;
      assert.equal(header.length, len);
      const packet = Uint8Array.from(header);
      packets.push(packet);
      header = [];
      const data = host.bytes(host.decode(packet.slice(auth ? 73 : 6, auth ? -2 : undefined)));
      const plain = cipher.transform(false, data);
      if (auth) {
        assert.ok(host.decode(plain).includes(';test;'));
        if (refuseCar || rejects.length) {
          receive(Uint8Array.from([170, 172, 0, 0, 0, 1, 1, 0, 0, 0, rejects.shift() ?? 4]));
          return;
        }
        reply(extended ? '0;2;1.9.0;other;' : '0;2;1.9.0;');
      } else if (plain[9] === 3) reply(rejectSettings ? '2;3;9' : extended ? '2;00;3;other;' : '2;3;0;');
      else {
        sentLocks++;
        const action = plain[9];
        // Spurious area event and inverse lock state must not acknowledge the write.
        receive(Uint8Array.from([170, 172, 0, 0, 0, 3, 3, 0, 0, 0, 0, 1, action]));
        receive(Uint8Array.from([170, 172, 0, 0, 0, 2, 3, 0, 0, 0, 0, 1, 3 - action]));
        pendingAck = () => receive(Uint8Array.from([170, 172, 0, 0, 0, 2, 3, 0, 0, 0, 0, 1, action]));
      }
    },
    close: () => {
      header = [];
    },
  };
  function reply(text: string) {
    const b = host.encode(host.base64(cipher.transform(true, host.encode(text))));
    const joined = Uint8Array.from([170, 171, b.length, 0, 0, 0, ...b]);
    receive(joined.slice(0, 3));
    receive(joined.slice(3));
  }
  const driver = create(host);
  const grantId = randomUUID(),
    until = Date.now() + 120000;
  const target = { scope, vin, vehicleId: car.id, sessionId: randomUUID(), purpose: 'enroll' as const };
  const call = (m: string, opts: object = {}, isBackend = backend) =>
    driver.call(isBackend, m, { ...(isBackend ? { ...paired, grantId } : direct), ...opts }) as Promise<any>;
  const enrollment = {
    sessionId: randomUUID(),
    ...activation,
    ...mode,
    deviceId: 'login',
    sharedKey: false,
    modernCar: true,
  };
  const client = {
    bluetoothAuthorization: async (_car: string, req: object) => ({
      ...req,
      receipt_id: randomUUID(),
      valid_until: until,
      expires_at: Date.now() + 15000,
    }),
  };
  const issuer = {
    beginAuthorization: (arg: object) => call('beginAuthorization', arg, true),
    finishAuthorization: (arg: object) => call('finishAuthorization', arg, true),
    cancelAuthorization: async (arg: object) => {
      await call('cancelAuthorization', arg, true);
    },
    suspendAuthorization: async () => {},
  };
  const approve = (purpose: 'continue' | 'enroll' = 'enroll') =>
    authorizePhoneKey(
      issuer,
      client,
      car as any,
      { ...target, purpose, sessionId: randomUUID() },
      mode,
      { enroll: true, continue: true, paired: true, validUntil: until, grantId },
      new AbortController().signal,
      () => true
    );
  const connect = (props = {}) =>
    call('connectKey', { ...mode, sessionId: randomUUID(), usePairedKey: true, ...props });
  return {
    host,
    call,
    connect,
    approve,
    enrollment,
    values,
    driver,
    slots,
    events,
    packets,
    target,
    grantId,
    switchPair,
    deliveries: () => deliveries,
    lose: () => lose(),
    ack: () => pendingAck?.(),
    locks: () => sentLocks,
    rejectSettings: () => (rejectSettings = true),
    deny: () => (deny = true),
    refuse: () => (refuseCar = true),
    responseCodes: (...codes: number[]) => {
      rejects.push(...codes);
      extended = true;
    },
    expire: () => (expired = true),
    unknown: () => (unknown = true),
    redirect: () => (redirect = true),
    clear: async () => {
      driver.backgroundCancelled();
      await call('disableKey', { removeLocal: true }).catch(() => {});
    },
  };
}
const waitFor = async (test: () => boolean) => {
  for (let i = 0; i < 130; i++) {
    if (test()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail('missing simulated response');
};

test('Harmony key verifies the direct grant, auth, config, and matching manual lock reply', async (t) => {
  const f = lab();
  t.after(f.clear);
  await assert.rejects(f.call('enrollKey', { ...f.enrollment, deviceId: 'foreign' }));
  await assert.rejects(f.call('enrollKey', { ...f.enrollment, sharedKey: true }));
  const result = await f.call('enrollKey', f.enrollment);
  assert.equal(result.pending, true);
  assert.equal(f.packets.length, 0);
  const s = await f.connect({ autoLock: true });
  assert.equal(s.authenticated, true);
  assert.equal(s.locked, true);
  assert.ok(f.slots.has('ble'));
  await assert.rejects(f.call('setLock', { sessionId: randomUUID(), locked: false }));
  let done = false;
  const command = f.call('setLock', { sessionId: s.sessionId, locked: false }).then((v) => {
    done = true;
    return v;
  });
  await waitFor(() => f.locks() === 1);
  assert.equal(done, false);
  f.ack();
  assert.equal((await command).locked, false);
  assert.equal(f.locks(), 1);
  const cfg = await f.call('setKeyZone', { zone: 'near' });
  assert.equal(cfg.zone, 'near');
  assert.equal(cfg.zonePending, false);
  assert.doesNotMatch(
    JSON.stringify([s, cfg, await f.call('getKeyDiagnostics'), f.events]),
    /passwordCard|signResult|ecdhPublicKey|fixture-data/
  );
  f.lose();
  assert.equal((await f.call('getSession')).authenticated, false);
  await f.call('disableKey');
  assert.equal(f.slots.size, 0);
});
test('Harmony binds an opaque BLE identifier only after explicit selection and car confirmation', async (t) => {
  const f = lab();
  t.after(f.clear);
  f.unknown();
  await f.call('enrollKey', f.enrollment);
  const connected = f.connect();
  await waitFor(() => f.events.some((e) => e.event === 'keyCandidates'));
  const offer = f.events.find((e) => e.event === 'keyCandidates');
  assert.notEqual(offer.candidates[0].id, 'local-device-A');
  assert.equal(f.packets.length, 0);
  await assert.rejects(f.call('selectKeyDevice', { sessionId: randomUUID(), candidateId: offer.candidates[0].id }));
  await f.call('selectKeyDevice', { sessionId: offer.sessionId, candidateId: offer.candidates[0].id });
  assert.equal((await connected).authenticated, true);
});
test('Harmony rejects a failed handshake, and reports unconfirmed automatic settings separately', async (t) => {
  const f = lab();
  t.after(f.clear);
  await f.call('enrollKey', f.enrollment);
  f.refuse();
  await assert.rejects(f.connect());
  assert.equal((await f.call('getSession')).authenticated, false);
  const g = lab();
  t.after(g.clear);
  await g.call('enrollKey', g.enrollment);
  g.rejectSettings();
  const r = await g.connect({ autoUnlock: true });
  assert.equal(r.passiveKey.configurationPending, true);
  assert.equal(g.slots.size, 0);
});
test('Harmony paired installation uses one-time approval, native suspension, continuation, and revocation', async (t) => {
  const f = lab(true);
  t.after(f.clear);
  const pending = await f.approve();
  assert.equal(pending.grantId, f.grantId);
  assert.equal(pending.pending, true);
  assert.equal(f.deliveries(), 1);
  assert.equal((await f.connect()).passiveKey.pending, false);
  await f.call('disableKey');
  assert.equal((await f.call('getPassiveKey')).paused, true);
  await f.approve('continue');
  assert.equal(f.deliveries(), 2);
  await f.connect();
  f.deny();
  await f.driver.reconcile();
  assert.equal((await f.call('getPassiveKey')).paused, true);
  assert.equal((await f.call('getSession')).authenticated, false);
  assert.equal((await f.call('disableKey', { removeLocal: true })).removed, true);
});
test('Harmony rejects expired, misbound and cancelled issuer results, and rechecks local grants', async (t) => {
  for (const why of ['expire', 'redirect'] as const) {
    const f = lab(true);
    t.after(f.clear);
    f[why]();
    await assert.rejects(f.approve());
    assert.equal(f.values.has('vehicle-key-native-v1'), false);
  }
  const f = lab(true);
  t.after(f.clear);
  const req = await f.call('beginAuthorization', f.target);
  await f.call('cancelAuthorization', req);
  await assert.rejects(f.call('finishAuthorization', { ...f.target, ...req, ...mode, receiptId: randomUUID() }));
  assert.equal(f.deliveries(), 0);
  const g = lab();
  t.after(g.clear);
  await g.call('enrollKey', g.enrollment);
  await g.connect();
  g.switchPair();
  await g.driver.reconcile();
  assert.equal((await g.call('getPassiveKey', {}, true)).paused, true);
  await g.approve('continue');
  assert.equal((await g.call('getPassiveKey', {}, true)).pending, true);
  await g.call('disableKey', { removeLocal: true }, true);
});

test('Harmony reconnects the confirmed binding while locked without rewriting the asset or sending manual commands', async (t) => {
  const f = lab();
  t.after(f.clear);
  await f.call('enrollKey', f.enrollment);
  const session = await f.connect({ autoLock: true, autoUnlock: true });
  const save = f.host.save;
  let attempts = 0;
  f.host.save = async () => {
    attempts++;
    throw Error('locked');
  };
  try {
    f.driver.visibility(false);
    f.lose();
    await f.driver.reconcile();
    await waitFor(() => f.events.filter((e) => e.stage === 'configuring').length === 2);
    const next = await f.call('getSession');
    assert.equal(next.authenticated, true);
    assert.notEqual(next.sessionId, session.sessionId);
    assert.equal(attempts, 0);
    assert.equal(f.locks(), 0);
    assert.ok(f.slots.has('ble'));
    f.driver.backgroundCancelled();
    await f.driver.reconcile();
    assert.equal((await f.call('getPassiveKey')).running, false);
    assert.equal((await f.call('getSession')).authenticated, false);
  } finally {
    f.host.save = save;
    f.driver.visibility(true);
  }
});

test('Harmony invalidates a denied grant even if locked storage rejects the update, then persists it after unlock', async (t) => {
  const f = lab(true);
  t.after(f.clear);
  await f.approve();
  const s = await f.connect({ autoUnlock: true });
  const save = f.host.save;
  f.host.save = async () => {
    throw Error('locked');
  };
  try {
    f.driver.visibility(false);
    f.deny();
    await f.driver.reconcile();
    assert.equal(f.slots.size, 0);
    assert.equal((await f.call('getSession')).authenticated, false);
    assert.equal((await f.call('getPassiveKey')).paused, true);
  } finally {
    f.host.save = save;
    f.driver.visibility(true);
  }
  await f.driver.reconcile();
  assert.equal(JSON.parse(f.values.get('vehicle-key-native-v1')!).paused, true);
  assert.equal((await f.call('getPassiveKey')).enabled, false);
  await assert.rejects(f.call('setLock', { sessionId: s.sessionId, locked: false }));
  await assert.rejects(f.connect());
  assert.equal(f.locks(), 0);
});

test('Harmony retries only eligible authentication replies, remembers the confirmed profile, and accepts firmware suffixes', async (t) => {
  const f = lab();
  t.after(f.clear);
  await f.call('enrollKey', f.enrollment);
  f.responseCodes(17, 9);
  const result = await f.connect();
  assert.equal(result.authenticated, true);
  assert.equal(result.passiveKey.configurationPending, false);
  assert.equal(JSON.parse(f.values.get('vehicle-key-native-v1')!).protocolMinor, 8);
  assert.deepEqual(
    f.events.filter((e) => e.stage === 'authenticating').map((e) => e.attempt),
    [1, 2, 3]
  );
  assert.equal(f.packets.length, 4);
  assert.equal(f.locks(), 0);
  const g = lab();
  t.after(g.clear);
  await g.call('enrollKey', g.enrollment);
  g.responseCodes(9, 9);
  await assert.rejects(g.connect());
  assert.equal(g.packets.length, 2);
  assert.equal((await g.call('getSession')).authenticated, false);
  const log = (await g.call('getKeyDiagnostics')).runs[0];
  assert.equal(log.events.at(-1).step, 'REJECTED');
  assert.equal(log.events.at(-1).code, 9);
});
test('Harmony loss during a busy delay cancels the next authentication packet', async (t) => {
  const f = lab();
  t.after(f.clear);
  await f.call('enrollKey', f.enrollment);
  f.responseCodes(17);
  const task = f.connect();
  await waitFor(() => f.packets.length === 1);
  f.lose();
  await assert.rejects(task);
  assert.equal(f.packets.length, 1);
  assert.equal(f.locks(), 0);
});

test('Harmony releases the radio on ability teardown without deleting the confirmed enrollment', async () => {
  const f = lab();
  await f.call('enrollKey', f.enrollment);
  await f.connect({ autoLock: true });
  assert.equal(f.slots.size, 1);
  await f.driver.dispose();
  assert.equal(f.slots.size, 0);
  await assert.rejects(f.connect());
  const restored = create(f.host);
  try {
    const state = (await restored.call(false, 'getPassiveKey', direct)) as any;
    assert.equal(state.enabled, true);
    assert.equal(state.pending, false);
    assert.equal(state.running, false);
  } finally {
    await restored.dispose();
  }
});
