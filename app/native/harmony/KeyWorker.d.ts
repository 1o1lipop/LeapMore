// Private ArkTS / bundled-native JS boundary. Only KeyDriver.call is exposed
// through the two Capacitor plugins. No generic transport is exposed to ArkWeb.
export interface VehicleCipher {
  prefix: Uint8Array;
  transform(encrypt: boolean, input: Uint8Array): Uint8Array;
  close(): void;
}
export interface Nearby {
  id: string;
  name: string;
  signal: number;
  minor?: number;
}
export interface KeyHost {
  foreground(): boolean;
  uuid(): string;
  encode(text: string): Uint8Array;
  decode(bytes: Uint8Array): string;
  base64(bytes: Uint8Array): string;
  bytes(base64: string): Uint8Array;
  hash(bytes: Uint8Array): Promise<Uint8Array>;
  cipher(sm: boolean, vin: Uint8Array, peer: Uint8Array, card: Uint8Array): VehicleCipher;
  read(key: string): Promise<string>;
  save(value: string): Promise<void>;
  registration(create: boolean): Promise<string>;
  redeem(target: string[], session: string, request: string): Promise<string>;
  status(target: string[], session: string): Promise<string>;
  publish(paired: boolean, event: string, data: object): void;
  background(on: boolean): Promise<void>;
  scan(id: string, found: (devices: Nearby[]) => void): Promise<void>;
  stopScan(id: string): Promise<void>;
  connect(id: string, device: string, lost: () => void): Promise<void>;
  discover(id: string): Promise<void>;
  subscribe(id: string, receive: (b: Uint8Array) => void): Promise<void>;
  write(id: string, b: Uint8Array): Promise<void>;
  close(id: string): void;
}
export interface KeyDriver {
  dispose(): Promise<void>;
  call(paired: boolean, method: string, args: object): Promise<object>;
  reconcile(): Promise<void>;
  backgroundCancelled(): void;
  visibility(visible: boolean): void;
}
export function createKeyDriver(host: KeyHost): KeyDriver;
