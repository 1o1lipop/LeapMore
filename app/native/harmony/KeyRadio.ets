import { ble, constant } from '@kit.ConnectivityKit';
import { Nearby } from './KeyWorker';

const service = '0000fffe-0000-1000-8000-00805f9b34fb';
const data = '0000fff2-0000-1000-8000-00805f9b34fb';

// Device identifiers returned by Harmony may be scoped to this installation.
// Only the opaque selection token is ever presented in the WebView.
export class KeyRadio {
  private scanner?: ble.BleScanner;
  private session: string = '';
  private client?: ble.GattClientDevice;
  private channel?: ble.BLECharacteristic;
  private lost?: () => void;

  async scan(id: string, found: (items: Nearby[]) => void): Promise<void> {
    if (this.session) this.close(this.session);
    this.session = id;
    const scanner = ble.createBleScanner();
    this.scanner = scanner;
    scanner.on('BLEDeviceFind', report => {
      if (this.scanner !== scanner || id !== this.session) return;
      const items: Nearby[] = [];
      for (const result of report.scanResult) {
        if (result.connectable === false || !result.deviceId) continue;
        const row: Nearby = { id: result.deviceId, name: result.deviceName || '', signal: result.rssi };
        const version = result.serviceUuids?.find(v => /^0000010[89]-0000-1000-8000-00805f9b34fb$/i.test(v));
        if (version) row.minor = Number.parseInt(version.substring(6, 8), 16);
        items.push(row);
      }
      if (items.length) found(items);
    });
    await scanner.startScan([{ serviceUuid: service }], { interval: 0, dutyMode: ble.ScanDuty.SCAN_MODE_BALANCED });
    if (this.scanner !== scanner) await scanner.stopScan().catch(() => {});
  }
  async stopScan(id: string): Promise<void> {
    const scanner = this.scanner;
    if (!scanner || id !== this.session) return;
    this.scanner = undefined;
    try { scanner.off('BLEDeviceFind'); } catch {}
    await scanner.stopScan();
  }
  async connect(id: string, device: string, lost: () => void): Promise<void> {
    if (this.session !== id || this.client) throw new Error('stale');
    const client = ble.createGattClientDevice(device);
    this.client = client;
    this.lost = lost;
    return new Promise<void>((resolve, reject) => {
      client.on('BLEConnectionStateChange', change => {
        if (client !== this.client || this.session !== id) return;
        if (change.state === constant.ProfileConnectionState.STATE_CONNECTED) resolve();
        else if (change.state === constant.ProfileConnectionState.STATE_DISCONNECTED) {
          reject(new Error('蓝牙连接已断开。'));
          this.lost?.();
        }
      });
      client.connect();
    });
  }
  private current(id: string): ble.GattClientDevice {
    if (!this.client || id !== this.session) throw new Error('stale');
    return this.client;
  }
  async discover(id: string): Promise<void> {
    const list = await this.current(id).getServices();
    this.current(id);
    const found = list.filter(s => s.serviceUuid.toLowerCase() === service);
    const channels = found.length === 1 ? found[0].characteristics.filter(c => c.characteristicUuid.toLowerCase() === data) : [];
    if (channels.length !== 1) throw new Error('车辆未提供蓝牙钥匙服务。');
    this.channel = channels[0];
  }
  async subscribe(id: string, receive: (buffer: Uint8Array) => void): Promise<void> {
    const client = this.current(id);
    const channel = this.channel;
    if (!channel) throw new Error('stale');
    client.on('BLECharacteristicChange', next => {
      if (this.client === client && this.session === id && next.serviceUuid.toLowerCase() === service &&
        next.characteristicUuid.toLowerCase() === data) receive(new Uint8Array(next.characteristicValue));
    });
    if (channel.properties?.indicate && !channel.properties.notify)
      await client.setCharacteristicChangeIndication(channel, true);
    else await client.setCharacteristicChangeNotification(channel, true);
  }
  async write(id: string, bytes: Uint8Array): Promise<void> {
    const client = this.current(id);
    const channel = this.channel;
    if (!channel || bytes.length > 20) throw new Error('stale');
    const part: ble.BLECharacteristic = { serviceUuid: channel.serviceUuid, characteristicUuid: channel.characteristicUuid,
      characteristicValue: bytes.slice().buffer as ArrayBuffer, descriptors: channel.descriptors };
    await client.writeCharacteristicValue(part, channel.properties?.writeNoResponse && !channel.properties.write ?
      ble.GattWriteType.WRITE_NO_RESPONSE : ble.GattWriteType.WRITE);
  }
  close(id: string): void {
    if (id !== this.session) return;
    this.stopScan(id).catch(() => {});
    const client = this.client;
    this.client = undefined;
    this.lost = undefined;
    this.channel = undefined;
    this.session = '';
    if (!client) return;
    try { client.off('BLECharacteristicChange'); } catch {}
    try { client.off('BLEConnectionStateChange'); } catch {}
    try { client.disconnect(); } catch {}
    try { client.close(); } catch {}
  }
}
