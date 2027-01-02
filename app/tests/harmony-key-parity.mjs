// Offline interoperability test. Run with the same backend checkout and Python
// environment as test:pair. Only the OS APIs and vehicle/cloud are simulated.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  createHash,
  randomUUID,
  createECDH,
  generateKeyPairSync,
  sign,
  createDecipheriv,
  privateDecrypt,
} from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { buildKeyWorker } from '../scripts/quick-worker.mjs';
import { authorizePhoneKey } from '../src/features/vehicle/keyAuthorization.ts';

const backend = process.env.LEAPMORE_SERVICE_ROOT;
assert.ok(backend, 'Set LEAPMORE_SERVICE_ROOT to the local test checkout');
const keyWorker = (await buildKeyWorker(false))[0].output[0].code;
const { createKeyDriver } = await import('data:text/javascript;base64,' + Buffer.from(keyWorker).toString('base64'));
const native =
  process.env.LEAPMORE_TEST_NATIVE_CIPHER && createRequire(import.meta.url)(process.env.LEAPMORE_TEST_NATIVE_CIPHER);

function ark(name, modules) {
  const exports = {};
  const source = readFileSync('native/harmony/' + name + '.ets', 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(code, { exports, require: (id) => modules[id] ?? {} });
  return exports;
}
const bytes = (s) => Uint8Array.from(Buffer.from(s, 'base64'));
const base64 = (b) => Buffer.from(b).toString('base64');
const encode = (s) => new TextEncoder().encode(s);
const util = {
  TextEncoder: class {
    encodeInto(s) {
      return encode(s);
    }
  },
  TextDecoder: { create: () => ({ decodeToString: (b) => new TextDecoder().decode(b) }) },
  Base64Helper: class {
    encodeToStringSync = base64;
    decodeSync = bytes;
  },
};
const der = (key) => Uint8Array.from(key.export({ format: 'der', type: 'spki' }));
let device,
  materialCleared = 0,
  recipientCleared = 0;
const huks = {
  HuksTag: {},
  HuksKeyAlg: {},
  HuksKeySize: {},
  HuksKeyPurpose: {},
  HuksKeyDigest: {},
  hasKeyItem: async () => !!device,
  generateKeyItem: async () => {
    device = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  },
  exportKeyItem: async () => ({ outData: der(device.publicKey) }),
  initSession: async () => ({ handle: 1 }),
  finishSession: async (_, input) => ({ outData: sign('sha256', input.inData, device.privateKey) }),
  abortSession: async () => {},
};
const cryptoFramework = {
  CryptoMode: { DECRYPT_MODE: 1 },
  createAsyKeyGenerator(name) {
    assert.equal(name, 'RSA2048');
    return {
      generateKeyPair: async () => {
        const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
        return {
          pubKey: { getEncoded: () => ({ data: der(publicKey) }) },
          priKey: {
            privateKey,
            clearMem() {
              recipientCleared++;
            },
          },
        };
      },
    };
  },
  createSymKeyGenerator(name) {
    assert.equal(name, 'AES256');
    return {
      convertKey: async ({ data }) => ({
        data,
        clearMem() {
          materialCleared++;
        },
      }),
    };
  },
  createCipher(name) {
    let key, params;
    return {
      init: async (mode, k, p) => {
        assert.equal(mode, 1);
        key = k;
        params = p;
      },
      doFinal: async ({ data }) => {
        if (name === 'RSA2048|PKCS1_OAEP|SHA256|MGF1_SHA256')
          return { data: privateDecrypt({ key: key.privateKey, oaepHash: 'sha256' }, data) };
        assert.equal(name, 'AES256|GCM|NoPadding');
        const cipher = createDecipheriv('aes-256-gcm', key.data, params.iv.data);
        cipher.setAAD(params.aad.data);
        cipher.setAuthTag(params.authTag.data);
        return { data: Buffer.concat([cipher.update(data), cipher.final()]) };
      },
    };
  },
};
const scope = 'backend:installation:phone-A',
  id = 'test-car',
  vin = 'TEST0000000000000';
const car = {
  id,
  vin,
  carType: 'C10',
  shared: true,
  boundOwner: false,
  shareExpiresAt: 0,
  grants: { control: true },
  commandRights: ['110'],
  backendAccess: { historyOnly: false, bluetoothStatus: true, keyValidity: 'vehicle-v1', keyRecovery: 'manual-v1' },
};
const token = 'test-only-device-authority-01';
const raw = JSON.stringify({
  vehicles: [car],
  token,
  kind: 'server',
  accountScope: scope,
  deviceId: 'phone-A',
  instanceId: 'installation',
  url: 'https://test.invalid',
});
const values = new Map([['leapmore-backend', raw]]);
const vault = { get: async (k) => values.get(k) };
const service = spawn(process.env.LEAPMORE_PYTHON || 'python3', ['-B', resolve('tests/harmony-key-issuer.py')], {
  cwd: backend,
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
});
const closed = once(service, 'close');
const replies = createInterface({ input: service.stdout })[Symbol.asyncIterator]();
const send = (data) => service.stdin.write(JSON.stringify(data) + '\n');
async function rpc(operation, params) {
  send({ operation, params });
  const next = await replies.next();
  assert.equal(next.done, false, 'backend exited');
  return JSON.parse(next.value);
}
const rcp = {
  Request: class {
    constructor(address, method, headers, body) {
      Object.assign(this, { address, method, headers, body });
    }
  },
  createSession: ({ requestConfiguration }) => ({
    close() {},
    fetch: async (req) => {
      assert.equal(requestConfiguration.transfer.autoRedirect, false);
      assert.equal(req.method, 'POST');
      assert.equal(req.headers.Authorization, 'Bearer ' + token);
      const root = 'https://test.invalid/api/v1/';
      assert.ok(req.address.startsWith(root));
      const reply = await rpc(req.address.slice(root.length), JSON.parse(req.body));
      if (reply.result?.sealed) assert.deepEqual(Object.keys(reply.result), ['sealed']);
      return { statusCode: 200, body: encode(JSON.stringify(reply)).buffer };
    },
  }),
};
const kits = {
  '@kit.ArkTS': { util, url: { URL: { parseURL: (s) => new URL(s) } } },
  '@kit.CryptoArchitectureKit': { cryptoFramework },
  '@kit.UniversalKeystoreKit': { huks },
  '@kit.RemoteCommunicationKit': { rcp },
};
const transport = ark('WidgetBackend', kits);
const { KeyIssuer } = ark('KeyIssuer', { ...kits, '../widget/WidgetBackend': transport });
const issuer = new KeyIssuer(vault);
const host = {
  foreground: () => true,
  uuid: randomUUID,
  encode,
  base64,
  bytes,
  hash: async (b) => new Uint8Array(createHash('sha256').update(b).digest()),
  cipher: native || (() => ({ close() {} })),
  background: async () => {},
  publish: () => {},
  read: async (k) => values.get(k) || '',
  save: async (v) => values.set('vehicle-key-native-v1', v),
  registration: (c) => issuer.registration(c),
  redeem: (...a) => issuer.redeem(...a),
  status: (...a) => issuer.status(...a),
};
const keys = createKeyDriver(host);
const call = (method, params = {}) => keys.call(true, method, { accountId: scope, vin, ...params });
const bridge = Object.fromEntries(
  ['beginAuthorization', 'finishAuthorization', 'cancelAuthorization', 'suspendAuthorization'].map((k) => [
    k,
    (args) => call(k, args),
  ])
);
try {
  const { publicKey } = await call('registration');
  send({ publicKey, peer: createECDH('prime256v1').generateKeys('base64') });
  for (const purpose of ['enroll', 'continue']) {
    const status = JSON.parse(await issuer.status([scope, id, vin], raw));
    assert.ok(status.result, JSON.stringify(status.error));
    const { grant_id: grantId, valid_until: validUntil } = status.result;
    const client = {
      bluetoothAuthorization: async (ref, request) => {
        const reply = await rpc('bluetooth/authorize', {
          vehicle_ref: ref,
          ...request,
          validity: 'vehicle-v1',
          ...(purpose === 'enroll' && { discovery: 'corebluetooth-v1' }),
        });
        assert.ok(reply.result, JSON.stringify(reply.error));
        return reply.result;
      },
    };
    const result = await authorizePhoneKey(
      bridge,
      client,
      car,
      { scope, vehicleId: id, vin, sessionId: randomUUID(), purpose },
      { autoLock: false, autoUnlock: false, zone: 'default' },
      { enroll: purpose === 'enroll', continue: true, paired: true, grantId, validUntil },
      new AbortController().signal,
      () => true
    );
    assert.equal(result.pending, true);
    assert.doesNotMatch(JSON.stringify(result), /activation|secret|synthetic|passwordCard|plainText|ecdhPublicKey/);
    assert.equal((await call('getPassiveKey')).enabled, true);
    if (purpose === 'enroll') await call('disableKey', { grantId });
  }
  assert.equal(materialCleared, 2);
  assert.equal(recipientCleared, 2);
  assert.deepEqual((await rpc('test/revoke', {})).result, ['prepare', 'enroll']);
  await keys.reconcile();
  assert.equal((await call('getPassiveKey')).paused, true);
  console.log(
    'PASS Harmony KeyWorker + KeyIssuer + WidgetBackend with Python AppService, registration, sealed enrollment, continuation and revocation'
  );
} finally {
  service.stdin.end();
  await call('disableKey', { grantId: (await call('getPassiveKey')).grantId }).catch(() => {});
  const [code] = await closed;
  assert.equal(code, 0);
}
