// Runs in the UIAbility's native runtime, outside the WebView.
export interface RecorderHost {
  digest(data: Uint8Array): Promise<Uint8Array>;
  sign(key: Uint8Array, data: Uint8Array): Promise<Uint8Array>;
  encrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array>;
  random(size: number): Uint8Array;
  encode(value: string): Uint8Array;
  toBase64(data: Uint8Array): string;
  fromBase64(value: string): Uint8Array;
  read(key: string): Promise<string>;
  replace(previous: string, next: string): Promise<boolean>;
  http(raw: string): Promise<string>;
  backend(target: string[], session: string, request: string): Promise<string>;
  background(start: boolean): Promise<void>;
  publish(event: string, data: object): void;
  append(queue: string, frames: string[]): Promise<void>;
  batch(queue: string): Promise<{ cursor: number; rows: object[] }>;
  ack(queue: string, cursor: number): Promise<void>;
  clear(queue: string): Promise<void>;
  count(queue: string): Promise<number>;
  load(scope: string): string;
  save(scope: string, data: string): Promise<void>;
}
export interface NativeRecorder {
  dispose(): Promise<void>;
  call(method: string, input: object): Promise<object>;
  interrupted(user: boolean): Promise<void>;
}
export function createRecorder(host: RecorderHost): NativeRecorder;
