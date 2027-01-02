import { huks } from '@kit.UniversalKeystoreKit';
import { cryptoFramework as crypto } from '@kit.CryptoArchitectureKit';
import { util } from '@kit.ArkTS';
import { Vault } from './LeapNative';
import { sendBackend } from '../widget/WidgetBackend';

const alias = 'leapmore.paired.approval.v1';
const encoder = new util.TextEncoder();
const decoder = util.TextDecoder.create('utf-8');
const b64 = new util.Base64Helper();
const signing: huks.HuksParam[] = [
  { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_ECC },
  { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: huks.HuksKeySize.HUKS_ECC_KEY_SIZE_256 },
  { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_SIGN },
  { tag: huks.HuksTag.HUKS_TAG_DIGEST, value: huks.HuksKeyDigest.HUKS_DIGEST_SHA256 }
];
interface Proof {
  vehicle_ref: string; purpose: string; request_id: string; grant_id: string; receipt_id: string; previous: string;
  recipient?: string; signature?: string;
}
interface Request { operation: string; params: Object; }
interface Result { result?: Sealed; error?: Issue; }
interface Sealed { sealed: string; }
interface Issue { code: string; }
interface Access { keyValidity?: string; }
interface Car { id: string; backendAccess?: Access; }
interface Backend { vehicles: Car[]; }
interface Status { vehicle_ref: string; validity?: string; }

async function sign(message: string): Promise<string> {
  const request: huks.HuksOptions = { properties: signing };
  const handle = await huks.initSession(alias, request);
  try {
    const data: huks.HuksOptions = { properties: signing, inData: encoder.encodeInto(message) };
    const signed = (await huks.finishSession(handle.handle, data)).outData;
    if (!signed?.length) throw new Error('signing');
    return b64.encodeToStringSync(signed);
  } catch {
    await huks.abortSession(handle.handle, request).catch(() => {});
    throw new Error('signing');
  }
}

function decode(text: string): Uint8Array {
  if (!/^[a-zA-Z0-9_-]+$/.test(text) || text.length % 4 === 1) throw new Error('invalid');
  const encoded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - text.length % 4) % 4);
  const value = b64.decodeSync(encoded);
  if (b64.encodeToStringSync(value) !== encoded) throw new Error('invalid');
  return value;
}

async function unseal(value: Sealed, privateKey: crypto.PriKey): Promise<string> {
  if (Object.keys(value).length !== 1 || typeof value.sealed !== 'string' || value.sealed.length > 49152) throw new Error('invalid');
  const parts = value.sealed.split('.');
  if (parts.length !== 5 || decoder.decodeToString(decode(parts[0])) !== '{"alg":"RSA-OAEP-256","enc":"A256GCM"}')
    throw new Error('invalid');
  const wrapped = decode(parts[1]), iv = decode(parts[2]), body = decode(parts[3]), tag = decode(parts[4]);
  if (wrapped.length !== 256 || iv.length !== 12 || tag.length !== 16 || body.length > 32768) throw new Error('invalid');
  const wrap = crypto.createCipher('RSA2048|PKCS1_OAEP|SHA256|MGF1_SHA256');
  await wrap.init(crypto.CryptoMode.DECRYPT_MODE, privateKey, null);
  const secret = (await wrap.doFinal({ data: wrapped })).data;
  try {
    if (secret.length !== 32) throw new Error('invalid');
    const key = await crypto.createSymKeyGenerator('AES256').convertKey({ data: secret });
    try {
      const gcm = crypto.createCipher('AES256|GCM|NoPadding');
      const params: crypto.GcmParamsSpec = { algName: 'GcmParamsSpec', iv: { data: iv },
        aad: { data: encoder.encodeInto(parts[0]) }, authTag: { data: tag } };
      await gcm.init(crypto.CryptoMode.DECRYPT_MODE, key, params);
      const plain = (await gcm.doFinal({ data: body })).data;
      try { return decoder.decodeToString(plain); }
      finally { plain.fill(0); }
    } finally { key.clearMem(); }
  } finally { secret.fill(0); }
}

export class KeyIssuer {
  private vault: Vault;
  private signingJob?: Promise<string>;
  constructor(vault: Vault) { this.vault = vault; }

  // Only a user-initiated, full pairing can create the device signing key.
  async registration(create: boolean): Promise<string> {
    if (this.signingJob) return this.signingJob;
    this.signingJob = this.publicKey(create);
    try { return await this.signingJob; }
    finally { this.signingJob = undefined; }
  }
  private async publicKey(create: boolean): Promise<string> {
    const empty: huks.HuksOptions = { properties: [] };
    if (!await huks.hasKeyItem(alias, empty)) {
      if (!create) throw new Error('binding_mismatch');
      await huks.generateKeyItem(alias, { properties: signing });
    }
    const encoded = (await huks.exportKeyItem(alias, empty)).outData;
    if (!encoded || encoded.length !== 91 || encoded[0] !== 0x30) throw new Error('binding_mismatch');
    return b64.encodeToStringSync(encoded);
  }
  private async send(target: string[], session: string, request: Request): Promise<string> {
    const valid = async (): Promise<boolean> => session === await this.vault.get('leapmore-backend') &&
      !await this.vault.get('leapmotor-session');
    return sendBackend(JSON.stringify(request), target, session, this.vault,
      Date.now() + (request.operation === 'bluetooth/complete' ? 39000 : 12000), valid, 'key');
  }
  async status(target: string[], session: string): Promise<string> {
    const car = (JSON.parse(session) as Backend).vehicles.find(v => v.id === target[1]);
    const values: Status = { vehicle_ref: target[1] };
    if (car?.backendAccess?.keyValidity === 'vehicle-v1') values.validity = 'vehicle-v1';
    return this.send(target, session, { operation: 'bluetooth/status', params: values });
  }
  async redeem(target: string[], session: string, raw: string): Promise<string> {
    const proof = JSON.parse(raw) as Proof;
    const keys = await crypto.createAsyKeyGenerator('RSA2048').generateKeyPair();
    try {
      proof.recipient = b64.encodeToStringSync(keys.pubKey.getEncoded().data);
      proof.signature = await sign(['LeapMore/C10/1', proof.purpose, proof.request_id, proof.grant_id,
        proof.receipt_id, proof.previous, proof.recipient].join('\n'));
      const result = JSON.parse(await this.send(target, session, { operation: 'bluetooth/complete', params: proof })) as Result;
      if (result.error) throw new Error(result.error.code);
      if (!result.result) throw new Error('invalid');
      return await unseal(result.result, keys.priKey);
    } finally { keys.priKey.clearMem(); }
  }
}
