import { Capacitor, registerPlugin } from '@capacitor/core';

type Rect = { x: number; y: number; width: number; height: number };

const bridge = registerPlugin<{
  attach(options: { url: string; fileURL?: string }): Promise<{ attached?: boolean }>;
  setFrame(rect: Rect): Promise<void>;
  setVisible(options: { visible: boolean }): Promise<void>;
  setBackground(options: { color: string }): Promise<void>;
  postMessage(options: { data64: string }): Promise<void>;
  detach(): Promise<void>;
}>('LeapCarScene');

export function hasNativeCarScene(): boolean {
  return Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('LeapCarScene');
}

function base64UTF8(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

export async function attachNativeCarScene(url: string): Promise<boolean> {
  if (!hasNativeCarScene()) return false;
  const result = await bridge.attach({ url }).catch(() => ({ attached: false }));
  if (result.attached) document.documentElement.dataset.nativeCar = '1';
  return !!result.attached;
}

export function postNativeCarMessage(message: unknown): boolean {
  if (!hasNativeCarScene() || document.documentElement.dataset.nativeCar !== '1') return false;
  void bridge.postMessage({ data64: base64UTF8(message) }).catch(() => undefined);
  return true;
}

export function setNativeCarFrame(rect: Rect): void {
  if (!hasNativeCarScene()) return;
  void bridge.setFrame(rect).catch(() => undefined);
}

export function setNativeCarVisible(visible: boolean): void {
  if (!hasNativeCarScene()) return;
  void bridge.setVisible({ visible }).catch(() => undefined);
}

export function setNativeCarBackground(color: string): void {
  if (!hasNativeCarScene()) return;
  void bridge.setBackground({ color }).catch(() => undefined);
}

export function onNativeCarMessage(handler: (data: unknown) => void): () => void {
  if (!hasNativeCarScene()) return () => undefined;
  const listener = (event: Event) => {
    const data = (event as Event & { data?: unknown }).data;
    if (data && typeof data === 'object') handler(data);
  };
  window.addEventListener('leapmore:car-message', listener);
  return () => window.removeEventListener('leapmore:car-message', listener);
}
