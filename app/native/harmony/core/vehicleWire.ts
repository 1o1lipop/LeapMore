import type { KeyHost, VehicleCipher } from '../KeyWorker';
import type { BluetoothProfile } from '../../../src/data/cloud/bluetoothProfile';

export type Mode = { autoUnlock: boolean; autoLock: boolean; zone: 'near' | 'far' | 'default' };
export type Material = BluetoothProfile &
  Mode & {
    account: string;
    device: string;
    vin: string;
    address?: string;
    modern: boolean;
    keyType: 0 | 1;
    ecdhPublicKey: string;
    passwordCard: string;
    plainText: string;
    signResult: string;
  };
export function requireKey(ok: unknown, message = '请核对本机钥匙和车辆授权。'): asserts ok {
  if (!ok) throw new Error(message);
}
export function settings(arg: Mode): Mode {
  const { autoUnlock, autoLock, zone } = arg;
  requireKey(
    typeof autoUnlock === 'boolean' && typeof autoLock === 'boolean' && ['near', 'far', 'default'].includes(zone)
  );
  return { autoUnlock, autoLock, zone };
}
export function open(host: KeyHost, k: Material): VehicleCipher {
  requireKey(
    /^[A-HJ-NPR-Z0-9]{17}$/.test(k.vin) &&
      /^[a-zA-Z0-9_-]{1,80}$/.test(k.account) &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(k.device) &&
      (k.keyType === 0 || k.keyType === 1) &&
      /^[\x20-\x7e]{80,4096}$/.test(k.passwordCard) &&
      k.plainText.length <= 4096 &&
      k.plainText.split(';').length >= 6 &&
      k.signResult.length <= 4096 &&
      host.bytes(k.signResult).length &&
      k.ecdhPublicKey.length <= (k.keyType === 1 ? 65536 : 128)
  );
  const certificate = k.ecdhPublicKey
    .trim()
    .replace(/^-----BEGIN CERTIFICATE-----([\s\S]+)-----END CERTIFICATE-----$/, '$1');
  const card = host.encode(k.passwordCard);
  try {
    return host.cipher(k.keyType === 1, host.encode(k.vin), host.bytes(certificate.replace(/\s/g, '')), card);
  } finally {
    card.fill(0);
  }
}

const bytes = (...values: number[]) => new Uint8Array(values);
function join(...parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    result.set(p, offset);
    offset += p.length;
  }
  return result;
}
const short = (n: number) => bytes(n, n >>> 8);
const word = (n: number) => join(short(n), short(n >>> 16));
const seconds = () => {
  const n = Math.floor(Date.now() / 1000);
  return join(word(n), word(Math.floor(n / 4294967296)));
};
function calibration(k: Material) {
  const distance = k.zone === 'far' ? 7 : k.zone === 'near' || k.modern ? 4 : 8;
  if (k.calibration && /^\d{1,3};\d{1,3}\.\d{2};\d{1,3};\d{1,3}$/.test(k.calibration)) {
    const [power, scale, unlock, lock] = k.calibration.split(';').map((s) => Number(s.replace('.', '')));
    if (
      power > 0 &&
      power <= 255 &&
      scale > 0 &&
      scale <= 65535 &&
      unlock > 0 &&
      lock <= 255 &&
      lock - unlock >= 4 &&
      (k.zone === 'default' || lock - distance >= 4)
    )
      return [power, scale, k.zone === 'default' ? unlock : distance, lock];
  }
  return k.modern ? [69, 100, distance, 21] : [56, 200, distance, 16];
}
type Reply = { event: number; data: Uint8Array; text: string };
export class VehicleRejected extends Error {
  readonly code: number;
  constructor(code: number) {
    super(code === 17 ? '车辆暂时忙，请稍后重试。' : '车辆拒绝了蓝牙请求，请核对钥匙和车辆状态。');
    this.code = code;
  }
}
// Vehicles can append firmware fields to either reply. Only the defined
// operation and result fields acknowledge a request.
function replyFields(reply: Reply, kind: string) {
  if (reply.event !== -1 || reply.text.length > 1027 || /[\x00-\x1f\x7f]/.test(reply.text)) return [];
  const parts = reply.text.split(';');
  return parts[0] === kind && !!parts[1] ? parts : [];
}
function configurationResult(reply: Reply) {
  const [, a, b] = replyFields(reply, '2');
  return a === '3' ? b : b === '3' ? a : undefined;
}
type Waiter = { check: (r: Reply) => boolean; ok: (r: Reply) => void; fail: (e: Error) => void; accepting: boolean };
export class VehicleWire {
  private readonly host: KeyHost;
  private readonly id: string;
  private readonly cipher: VehicleCipher;
  private readonly onLock: (locked: boolean) => void;
  private pending = new Uint8Array(0);
  private boundary = 0;
  private waiter?: Waiter;
  private closed = false;
  constructor(host: KeyHost, id: string, k: Material, onLock: (state: boolean) => void) {
    this.host = host;
    this.id = id;
    this.onLock = onLock;
    this.cipher = open(host, k);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.waiter?.fail(new Error('车辆蓝牙连接已断开。'));
    this.pending.fill(0);
    this.cipher.close();
  }
  receive(chunk: Uint8Array) {
    if (this.closed) return;
    requireKey(chunk.length <= 512 && this.pending.length + chunk.length <= 66051);
    const buf = join(this.pending, chunk);
    let i = 0;
    while (i + 2 <= buf.length) {
      const type = buf[i + 1];
      if (buf[i] !== 0xaa || (type !== 0xab && type !== 0xac)) {
        i++;
        continue;
      }
      const header = type === 0xab ? 6 : 10;
      if (buf.length - i < header) break;
      const size = new DataView(buf.buffer).getUint32(i + header - 4, true);
      if (!size || size > 65539 - header) {
        i++;
        continue;
      }
      if (buf.length - i < header + size) break;
      const event = type === 0xab ? -1 : buf[i + 5];
      const data = buf.slice(i + header, i + header + size);
      const current = i >= this.boundary && this.waiter?.accepting;
      i += header + size;
      if (event === 2 && data.length >= 3 && data[1] === 1 && [1, 2].includes(data[2])) this.onLock(data[2] === 2);
      if (!current || !this.waiter) continue;
      if (event === 1) {
        this.waiter.fail(new VehicleRejected(data[data.length - 1]));
        continue;
      }
      let text = '';
      if (event === -1) {
        const plain = this.cipher.transform(false, this.host.bytes(this.host.decode(data)));
        try {
          text = this.host.decode(plain);
        } finally {
          plain.fill(0);
        }
      }
      const reply = { event, data, text };
      if (this.waiter.check(reply)) this.waiter.ok(reply);
    }
    this.boundary = Math.max(0, this.boundary - i);
    this.pending = buf.slice(i);
  }
  private encrypt(data: Uint8Array) {
    try {
      return this.host.encode(this.host.base64(this.cipher.transform(true, data)));
    } finally {
      data.fill(0);
    }
  }
  // Install the listener before the final write. A prior partial notification,
  // a write callback or a proximity event must never confirm a later command.
  private async exchange(message: Uint8Array, check: Waiter['check'], timeout: number) {
    requireKey(!this.closed && !this.waiter, '蓝牙正在处理另一个操作。');
    let waiter!: Waiter;
    const response = new Promise<Reply>((resolve, reject) => {
      waiter = {
        check,
        accepting: false,
        ok: (r) => {
          waiter.accepting = false;
          resolve(r);
        },
        fail: (e) => {
          waiter.accepting = false;
          reject(e);
        },
      };
    });
    this.waiter = waiter;
    const write = async () => {
      for (let i = 0; i < message.length; i += 20) {
        requireKey(!this.closed && this.waiter === waiter);
        if (i + 20 >= message.length) {
          this.boundary = this.pending.length;
          waiter.accepting = true;
        }
        await this.host.write(this.id, message.slice(i, i + 20));
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const all = Promise.all([write(), response]);
      const limit = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('等待车端回执超时，请手动核对车辆状态。')), timeout);
      });
      return (await Promise.race([all, limit]))[1];
    } finally {
      clearTimeout(timer);
      this.waiter = undefined;
      message.fill(0);
    }
  }
  async authenticate(k: Material) {
    const fields = k.plainText.split(';');
    fields[1] = k.account;
    fields[2] = k.device;
    const identity = (k.protocolMinor ? fields : fields.slice(0, 6)).join(';');
    const [power, scale, distance, lock] = calibration(k);
    const tune = [power, (scale / 100).toFixed(2), String(distance).padStart(2, '0'), lock].join(';');
    const flags =
      k.protocolMinor === 8 ? [+k.autoUnlock, +k.autoLock] : [1, +k.autoLock, +k.autoUnlock, +(k.protocolMinor === 9)];
    const text = this.host.encode([Math.floor(Date.now() / 1000), identity, tune, ...flags, ''].join(';'));
    const proof = this.host.bytes(k.signResult);
    const encoded = this.encrypt(join(word(text.length), text, proof));
    text.fill(0);
    proof.fill(0);
    const body = join(this.cipher.prefix, encoded, bytes(1, 9));
    requireKey(body.length <= 65535);
    const reply = await this.exchange(
      join(bytes(0xaa, 0xae), short(body.length), body),
      (r) => replyFields(r, '0').length >= 2,
      13000
    );
    const status = replyFields(reply, '0')[1];
    return status === '1' ? false : status === '2' ? true : null;
  }
  private command(body: Uint8Array) {
    let crc = 0;
    for (const byte of body) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 128 ? 7 : 0)) & 255;
    }
    const encoded = this.encrypt(join(bytes(crc), body));
    return join(bytes(0xaa, 0xab), word(encoded.length), encoded);
  }
  async configure(k: Material, minor?: number) {
    const version = k.protocolMinor ?? minor ?? (k.modern ? 9 : 8);
    const [power, scale, distance, lock] = calibration(k);
    const button = k.protocolMinor === 9;
    const flags =
      version < 9
        ? [+k.autoUnlock, +k.autoLock]
        : [+(button || k.autoUnlock || k.autoLock), +k.autoLock, +k.autoUnlock, +button];
    const body = join(seconds(), bytes(3, power), short(scale), bytes(distance, lock, ...flags));
    const reply = await this.exchange(this.command(body), (r) => /^\d{1,3}$/.test(configurationResult(r) ?? ''), 8000);
    requireKey(/^00?$/.test(configurationResult(reply) ?? ''), '车辆未确认自动解闭锁设置。');
  }
  async lock(locked: boolean) {
    const action = locked ? 2 : 1;
    await this.exchange(
      this.command(join(seconds(), bytes(action))),
      (r) => r.event === 2 && r.data.length >= 3 && r.data[1] === 1 && r.data[2] === action,
      9000
    );
  }
}
