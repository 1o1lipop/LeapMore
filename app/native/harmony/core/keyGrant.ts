import type { KeyHost } from '../KeyWorker';
import type { Vehicle } from '../../../src/data/types';
import { bluetoothKeyIssue } from '../../../src/data/cloud/bluetoothAccess';
import { open, requireKey, settings, type Material, type Mode } from './vehicleWire';

type Pair = { scope: string; ref: string; binding: string; installation: string };
type Lease = Pair & { grantId: string; issuedAt: number; validUntil: number };
export type Credential = Material & {
  ref: string;
  shareUntil?: number;
  lease?: Lease;
  peripheral?: string;
  pending: boolean;
  paused: boolean;
  appliedZone?: Mode['zone'];
  configurationPending?: boolean;
};
export type Target = {
  scope: string;
  vin: string;
  vehicleId: string;
  sessionId: string;
  purpose: 'enroll' | 'continue';
};
type Approval = Target & { started: number; requestId: string; setup: Pair; original?: Credential };
type Envelope = {
  activation?: Material & { installation: string };
  account_tag: string;
  grant_id: string;
  shared: boolean;
  share_until: number;
  purpose: string;
  vehicle_ref: string;
  request_id: string;
  receipt_id: string;
  vin: string;
  expires_at: number;
  valid_until: number;
};
export type Args = Material &
  Target & {
    deviceId: string;
    accountId: string;
    sharedKey?: boolean;
    modernCar: boolean;
    receiptId: string;
    requestId: string;
    grantId: string;
    validUntil: number;
    candidateId: string;
    usePairedKey?: boolean;
    rescan?: boolean;
    removeLocal?: boolean;
    locked: boolean;
  };
export const localKey = 'vehicle-key-native-v1';
export const uuid = (id: unknown) =>
  typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
export const visible = (key: Credential) => key.lease?.scope ?? key.account;
export const expires = (key: Credential) =>
  Math.min(key.lease?.validUntil ?? Number.MAX_SAFE_INTEGER, key.shareUntil || Number.MAX_SAFE_INTEGER);
const noExpiry = 253402300799000;
const hash = async (host: KeyHost, data: Uint8Array) =>
  Array.from(await host.hash(data), (x) => x.toString(16).padStart(2, '0')).join('');
function carIn(vehicles: Vehicle[], vin: string) {
  requireKey(typeof vin === 'string' && /^[A-HJ-NPR-Z0-9]{17}$/.test(vin) && Array.isArray(vehicles));
  const matches = vehicles.filter((row) => row.vin === vin);
  const car = matches[0];
  requireKey(
    matches.length === 1 &&
      !!car.id &&
      vehicles.filter((v) => v.id === car.id).length === 1 &&
      !bluetoothKeyIssue(car) &&
      (car.shared === true
        ? car.boundOwner === false && Number.isSafeInteger(car.shareExpiresAt)
        : (car.shared === false || car.shared === undefined) && car.boundOwner === true)
  );
  return car;
}
function material(
  input: Material
): Pick<
  Material,
  | 'keyType'
  | 'ecdhPublicKey'
  | 'passwordCard'
  | 'plainText'
  | 'signResult'
  | 'address'
  | 'protocolMinor'
  | 'calibration'
> {
  const { keyType, ecdhPublicKey, passwordCard, plainText, signResult, address, protocolMinor, calibration } = input;
  requireKey(
    [ecdhPublicKey, passwordCard, plainText, signResult].every((v) => typeof v === 'string' && v) &&
      (address == null || (typeof address === 'string' && /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(address)))
  );
  return {
    keyType,
    ecdhPublicKey,
    passwordCard,
    plainText,
    signResult,
    address,
    ...(protocolMinor === 8 || protocolMinor === 9 ? { protocolMinor } : {}),
    ...(typeof calibration === 'string' && calibration.length <= 30 ? { calibration } : {}),
  };
}
async function direct(host: KeyHost, account: string, device: string, vin: string) {
  const raw = await host.read('leapmotor-session');
  requireKey(raw && !(await host.read('leapmore-backend')));
  const session = JSON.parse(raw);
  requireKey(
    !('accountScope' in session) &&
      !('instanceId' in session) &&
      session.account?.userId === account &&
      session.deviceId === device &&
      typeof device === 'string' &&
      typeof account === 'string'
  );
  return carIn(session.vehicles, vin);
}
export async function directEnrollment(host: KeyHost, arg: Args): Promise<Credential> {
  requireKey(host.foreground() && uuid(arg.sessionId));
  const car = await direct(host, arg.accountId, arg.deviceId, arg.vin);
  requireKey((car.shared === true) === arg.sharedKey);
  const key: Credential = {
    ...material(arg),
    ...settings(arg),
    vin: car.vin,
    ref: car.id,
    account: arg.accountId,
    device: arg.deviceId,
    modern: arg.modernCar === true,
    shareUntil: car.shared ? car.shareExpiresAt : undefined,
    pending: true,
    paused: false,
  };
  open(host, key).close();
  return key;
}
async function pairing(host: KeyHost, scope: string, vin: string, ref?: string) {
  const raw = await host.read('leapmore-backend');
  requireKey(raw && !(await host.read('leapmotor-session')) && /^backend:[^:]+:[^:]+$/.test(scope));
  const session = JSON.parse(raw);
  requireKey(
    session.accountScope === scope &&
      session.instanceId &&
      session.deviceId &&
      scope === 'backend:' + encodeURIComponent(session.instanceId) + ':' + encodeURIComponent(session.deviceId) &&
      ['ha', 'server'].includes(session.kind) &&
      /^[A-Za-z0-9._~-]{24,512}$/.test(session.token)
  );
  const car = carIn(session.vehicles, vin);
  requireKey(
    (!ref || car.id === ref) &&
      car.backendAccess?.historyOnly === false &&
      car.backendAccess.bluetoothStatus === true &&
      car.grants?.control === true &&
      car.commandRights?.includes('110') === true &&
      typeof car.shared === 'boolean' &&
      Number.isSafeInteger(car.shareExpiresAt) &&
      (car.shareExpiresAt === 0 || car.shareExpiresAt! > Date.now())
  );
  const binding = await hash(
    host,
    host.encode([scope, session.kind, session.lan === true, session.url, session.token].join('\n'))
  );
  const publicKey = await host.registration(false);
  requireKey(/^[A-Za-z0-9+/]{122}==$/.test(publicKey));
  const installation = (await hash(host, host.bytes(publicKey))).slice(0, 32);
  return { raw, car, publicKey, setup: { scope, ref: car.id, binding, installation } };
}
export async function verify(host: KeyHost, key: Credential) {
  requireKey(!key.paused && expires(key) > Date.now());
  if (!key.lease) {
    const car = await direct(host, key.account, key.device, key.vin);
    requireKey(car.id === key.ref && (car.shared ? car.shareExpiresAt : undefined) === key.shareUntil);
    return;
  }
  const lease = key.lease;
  const { setup, car } = await pairing(host, lease.scope, key.vin, lease.ref);
  requireKey(
    key.ref === lease.ref &&
      uuid(lease.grantId) &&
      lease.issuedAt > 0 &&
      lease.issuedAt <= Date.now() + 30000 &&
      Number.isSafeInteger(lease.validUntil) &&
      lease.validUntil <= Math.min(noExpiry, car.shareExpiresAt || noExpiry) &&
      (car.shared ? car.shareExpiresAt : undefined) === key.shareUntil &&
      setup.binding === lease.binding &&
      setup.installation === lease.installation
  );
}

// Status is read-only. A temporary loss of connectivity cannot extend a lease,
// and an explicit denial must invalidate the link even if it is still connected.
export async function revoked(host: KeyHost, key: Credential) {
  if (!key.lease) return false;
  const { scope, ref, grantId, validUntil } = key.lease;
  const { raw } = await pairing(host, scope, key.vin, ref);
  const result = await host.status([scope, ref, key.vin], raw);
  if (!result) return false;
  const { error, result: status } = JSON.parse(result);
  if (error) return ['unauthorized', 'forbidden', 'history_only', 'vehicle_unavailable'].includes(error.code);
  return (
    status &&
    (status.delegation !== 'paired-android-v1' ||
      status.door_access !== 'allowed' ||
      status.continuation !== 'available' ||
      status.grant_id !== grantId ||
      !Number.isSafeInteger(status.valid_until) ||
      status.valid_until < validUntil)
  );
}

function same(req: Approval, arg: Args, now = Date.now()) {
  return (
    now >= req.started &&
    now < req.started + 60000 &&
    req.purpose === arg.purpose &&
    req.sessionId === arg.sessionId &&
    req.scope === arg.scope &&
    req.vin === arg.vin &&
    req.vehicleId === arg.vehicleId
  );
}
export async function begin(host: KeyHost, arg: Args, original?: Credential): Promise<Approval> {
  const { purpose, sessionId, scope, vin, vehicleId } = arg;
  requireKey(host.foreground() && uuid(sessionId) && (purpose === 'continue' || purpose === 'enroll') && !!vehicleId);
  const { setup, car } = await pairing(host, scope, vin, vehicleId);
  if (purpose === 'continue') {
    requireKey(
      original?.paused &&
        original.vin === vin &&
        (!original.pending || original.lease) &&
        (car.shared ? car.shareExpiresAt : undefined) === original.shareUntil &&
        (!original.lease || original.lease.installation === setup.installation)
    );
  } else requireKey(!original);
  return { purpose, sessionId, scope, vin, vehicleId, requestId: host.uuid(), started: Date.now(), setup, original };
}

export async function finish(host: KeyHost, req: Approval, arg: Args, current: () => boolean): Promise<Credential> {
  const { scope, vin, vehicleId, requestId, purpose, original } = req;
  const { receiptId, grantId, validUntil } = arg;
  const check = () => requireKey(current() && host.foreground() && same(req, arg));
  check();
  const mode = settings(arg);
  const { raw, car, setup, publicKey } = await pairing(host, scope, vin, vehicleId);
  requireKey(
    JSON.stringify(req.setup) === JSON.stringify(setup) &&
      requestId === arg.requestId &&
      uuid(receiptId) &&
      uuid(grantId) &&
      uuid(requestId) &&
      Number.isSafeInteger(validUntil) &&
      validUntil > Date.now() &&
      validUntil <= Math.min(noExpiry, car.shareExpiresAt || noExpiry)
  );
  const owner = (account: string) =>
    hash(host, host.encode(['LeapMore/C10/account', publicKey, vin, account].join('\n')));
  const previous = original
    ? await hash(
        host,
        host.encode(
          [
            'LeapMore/C10/previous',
            receiptId,
            await owner(original.account),
            vin,
            car.shared ? 'shared' : 'owner',
            car.shareExpiresAt,
          ].join('\n')
        )
      )
    : '-';
  check();
  const sealed = await host.redeem(
    [scope, vehicleId, vin],
    raw,
    JSON.stringify({
      vehicle_ref: vehicleId,
      purpose,
      request_id: requestId,
      grant_id: grantId,
      receipt_id: receiptId,
      previous,
    })
  );
  check();
  const reply = JSON.parse(sealed) as Envelope;
  const account = original ? original.account : reply.activation?.account;
  requireKey(
    typeof account === 'string' &&
      /^[A-Za-z0-9_-]{1,80}$/.test(account) &&
      reply.request_id === requestId &&
      reply.grant_id === grantId &&
      reply.receipt_id === receiptId &&
      reply.purpose === purpose &&
      reply.vehicle_ref === vehicleId &&
      reply.vin === vin &&
      reply.shared === car.shared &&
      reply.share_until === car.shareExpiresAt &&
      reply.account_tag === (await owner(account)) &&
      !!original === !('activation' in reply) &&
      (original || reply.activation?.installation === setup.installation) &&
      reply.valid_until === validUntil &&
      Number.isSafeInteger(reply.expires_at) &&
      reply.expires_at <= Math.min(req.started + 60000, validUntil)
  );
  const family = [car.carType, car.model]
    .map((s) => /(?:^|[^A-Z0-9])([ABCDT]\d\d|S01|LAFA5(?:ULTRA)?)(?=$|[^A-Z0-9])/i.exec(s || '')?.[1])
    .find(Boolean);
  const approved: Credential = {
    ...(original ?? material(reply.activation!)),
    ...mode,
    ref: vehicleId,
    vin,
    account,
    device: original?.device ?? setup.installation,
    modern: original?.modern ?? /^C1[06]$/i.test(family ?? ''),
    shareUntil: car.shared ? car.shareExpiresAt : undefined,
    paused: false,
    pending: true,
    configurationPending: false,
    lease: { ...setup, grantId, validUntil, issuedAt: req.started },
  };
  open(host, approved).close();
  await verify(host, approved);
  check();
  requireKey(Date.now() < reply.expires_at);
  return approved;
}
