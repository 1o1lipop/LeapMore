import { CapacitorPlugin, PluginCall } from 'harmony-capacitor';
import { common } from '@kit.AbilityKit';
import { notificationManager } from '@kit.NotificationKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { util } from '@kit.ArkTS';
import { preferences, relationalStore } from '@kit.ArkData';
import { background } from './Background';
import { Vault } from './LeapNative';
import { digest, encrypt, send, sign } from '../widget/WidgetDirect';
import { sendBackend } from '../widget/WidgetBackend';
import { createRecorder, NativeRecorder, RecorderHost } from './RecorderWorker';

interface Row { frame: object; }
interface Batch { cursor: number; rows: Row[]; }

// AUTOINCREMENT prevents old acknowledgements from deleting new samples after
// a clear. The WebView acknowledges a page only after IndexedDB has committed.
class Journal {
  private db?: Promise<relationalStore.RdbStore>;
  private context: common.Context;
  constructor(context: common.Context) { this.context = context; }
  private open(): Promise<relationalStore.RdbStore> {
    if (!this.db) {
      this.db = this.prepare().catch((error: Error) => {
        this.db = undefined;
        throw error;
      });
    }
    return this.db;
  }
  private async prepare(): Promise<relationalStore.RdbStore> {
    const db = await relationalStore.getRdbStore(this.context, {
      name: 'leapmore_samples.db', securityLevel: relationalStore.SecurityLevel.S3, encrypt: true
    });
    await db.executeSql('CREATE TABLE IF NOT EXISTS samples (id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, frame TEXT NOT NULL)');
    await db.executeSql('CREATE INDEX IF NOT EXISTS by_vehicle ON samples (scope, id)');
    return db;
  }
  async append(queue: string, rows: string[]): Promise<void> {
    if (!rows.length) return;
    const db = await this.open();
    const values: relationalStore.ValuesBucket[] = rows.map((frame: string): relationalStore.ValuesBucket => {
      if (frame.length > 65536) throw new Error('frame');
      const row: relationalStore.ValuesBucket = { scope: queue, frame: frame };
      return row;
    });
    if (await db.batchInsert('samples', values) !== values.length) throw new Error('write');
  }
  async batch(queue: string): Promise<Batch> {
    const db = await this.open();
    const rs = await db.querySql('SELECT id, frame FROM samples WHERE scope = ? ORDER BY id LIMIT 80', [queue]);
    const result: Batch = { cursor: 0, rows: [] };
    try {
      while (rs.goToNextRow()) {
        result.cursor = rs.getLong(0);
        result.rows.push({ frame: JSON.parse(rs.getString(1)) as object });
      }
      return result;
    } finally { rs.close(); }
  }
  async remove(queue: string, cursor?: number): Promise<void> {
    const db = await this.open();
    if (cursor === undefined) await db.executeSql('DELETE FROM samples WHERE scope = ?', [queue]);
    else await db.executeSql('DELETE FROM samples WHERE scope = ? AND id <= ?', [queue, cursor]);
  }
  async count(queue: string): Promise<number> {
    const db = await this.open();
    const rs = await db.querySql('SELECT count(*) FROM samples WHERE scope = ?', [queue]);
    try { return rs.goToFirstRow() ? rs.getLong(0) : 0; } finally { rs.close(); }
  }
}

let recorder: NativeRecorder | undefined;
export async function disposeRecorder(): Promise<void> {
  const service = recorder;
  recorder = undefined;
  if (service) await service.dispose();
}

export class LeapRecorder extends CapacitorPlugin {
  private core: NativeRecorder;
  private context: common.UIAbilityContext;
  constructor(context: common.UIAbilityContext) {
    super();
    this.context = context;
    const journal = new Journal(context);
    const vault = new Vault(context);
    const data = preferences.getPreferencesSync(context, { name: 'recording_stats' });
    const encoder = new util.TextEncoder();
    const base64 = new util.Base64Helper();
    const host: RecorderHost = {
      read: async (key) => (await vault.get(key)) ?? '',
      replace: (previous, next) => vault.replaceSession(previous, next),
      http: (request) => send(request, 6000),
      backend: (target, session, request) => sendBackend(request, target, session, vault, Date.now() + 10000,
        async () => session === await vault.get('leapmore-backend'), 'recording'),
      background: async (start) => {
        if (!start) {
          vault.endRuntime();
          return background(context, 'dataTransfer');
        }
        await vault.beginRuntime();
        try {
          await background(context, 'dataTransfer', (user: boolean) => {
            vault.endRuntime();
            this.core.interrupted(user).catch(() => {});
          });
        } catch { vault.endRuntime(); throw new Error('未能启动后台任务'); }
      },
      publish: (event, result) => this.notifyListeners(event, result),
      append: (queue, frames) => journal.append(queue, frames),
      batch: (queue) => journal.batch(queue),
      ack: (queue, cursor) => journal.remove(queue, cursor),
      clear: (queue) => journal.remove(queue),
      count: (queue) => journal.count(queue),
      load: (scope) => data.getSync(scope, '') as string,
      save: async (scope, value) => { data.putSync(scope, value); await data.flush(); },
      digest: digest, sign: sign, encrypt: encrypt,
      random: (n) => cryptoFramework.createRandom().generateRandomSync(n).data,
      encode: (s) => encoder.encodeInto(s),
      toBase64: (data) => base64.encodeToStringSync(data),
      fromBase64: (text) => base64.decodeSync(text),
    };
    this.core = createRecorder(host);
    recorder = this.core;
    ['start', 'stop', 'setView', 'read', 'reconcile', 'stage', 'batch', 'ack', 'clear', 'clearScope', 'getDiagnostics']
      .forEach(method => this.registerMethod(method, call => { this.invoke(method, call); }));
    this.registerMethod('requestRecordingNotifications', call => { this.notifications(call); });
  }
  private async notifications(call: PluginCall): Promise<void> {
    try {
      if (!await notificationManager.isNotificationEnabled()) await notificationManager.requestEnableNotification(this.context);
      call.resolve();
    } catch { call.rejectMessage('NOTIFICATION', '未开启记录通知'); }
  }
  private async invoke(method: string, call: PluginCall): Promise<void> {
    try { call.resolve(await this.core.call(method, call.getJsonArgs() ?? new Object())); }
    catch { call.rejectMessage('RECORDING', '手机记录任务未完成，请检查系统后台权限和可用空间。'); }
  }
}
