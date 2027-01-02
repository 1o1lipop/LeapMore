import { common, wantAgent, WantAgent } from '@kit.AbilityKit';
import { backgroundTaskManager as tasks } from '@kit.BackgroundTasksKit';
import { deviceInfo } from '@kit.BasicServicesKit';

type Cancel = (user: boolean) => void;
const clients: Map<string, Cancel> = new Map();
const ids: Map<string, number> = new Map();
let serial: Promise<void> = Promise.resolve();
let subscribed = false;

// API 20 shares one task per UIAbility. Newer versions allow independent
// notifications and have a dedicated car-key subtype for Bluetooth.
function cancelled(info: tasks.ContinuousTaskCancelInfo): void {
  const user = info.reason === tasks.ContinuousTaskCancelReason.USER_CANCEL;
  const lost: string[] = [];
  clients.forEach((_fn, key) => {
    if (ids.get(key) === info.id || ids.get(key) === -1) lost.push(key);
  });
  lost.forEach(key => {
    const fn = clients.get(key);
    clients.delete(key);
    ids.delete(key);
    fn?.(user);
  });
}
async function change(context: common.UIAbilityContext, kind: string, handler?: Cancel): Promise<void> {
  if (!subscribed) {
    tasks.on('continuousTaskCancel', cancelled);
    subscribed = true;
  }
  const current = clients.has(kind);
  if (current === !!handler) {
    if (handler) clients.set(kind, handler);
    return;
  }
  if (deviceInfo.sdkApiVersion >= 21) {
    if (handler) {
      const key = kind === 'bluetoothInteraction';
      const request = new tasks.ContinuousTaskRequest();
      request.backgroundTaskModes = [key ? tasks.BackgroundTaskMode.MODE_BLUETOOTH_INTERACTION :
        tasks.BackgroundTaskMode.MODE_DATA_TRANSFER];
      request.backgroundTaskSubmodes = [key ? tasks.BackgroundTaskSubmode.SUBMODE_CAR_KEY_NORMAL_NOTIFICATION :
        tasks.BackgroundTaskSubmode.SUBMODE_NORMAL_NOTIFICATION];
      request.wantAgent = await launch(context, kind);
      const task = await tasks.startBackgroundRunning(context, request);
      ids.set(kind, task.continuousTaskId ?? -1);
      clients.set(kind, handler);
    } else {
      const id = ids.get(kind) ?? -1;
      if (id >= 0) await tasks.stopBackgroundRunning(context, id);
      else await tasks.stopBackgroundRunning(context);
      clients.delete(kind);
      ids.delete(kind);
    }
    return;
  }
  const modes = Array.from(clients.keys()).filter(k => k !== kind);
  if (handler) modes.push(kind);
  if (!modes.length) await tasks.stopBackgroundRunning(context);
  else {
    const task = clients.size ? await tasks.updateBackgroundRunning(context, modes) :
      await tasks.startBackgroundRunning(context, modes, await launch(context, kind));
    modes.forEach(k => ids.set(k, task.continuousTaskId ?? -1));
  }
  if (handler) clients.set(kind, handler);
  else {
    clients.delete(kind);
    ids.delete(kind);
  }
}

async function launch(context: common.UIAbilityContext, kind: string): Promise<WantAgent> {
  const info: wantAgent.WantAgentInfo = {
    wants: [{ bundleName: context.abilityInfo.bundleName, abilityName: context.abilityInfo.name }],
    actionType: wantAgent.OperationType.START_ABILITY, requestCode: kind === 'dataTransfer' ? 212 : 213,
    wantAgentFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
  };
  return wantAgent.getWantAgent(info);
}

export function background(context: common.UIAbilityContext, kind: string, handler?: Cancel): Promise<void> {
  const job = serial.then(() => change(context, kind, handler));
  serial = job.catch(() => {});
  return job;
}
