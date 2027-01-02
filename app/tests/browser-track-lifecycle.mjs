// Local Vite + disposable browser only. No real files, map provider or user account.
import assert from 'node:assert/strict';
import { browser, wait } from './cdp.mjs';

const app = process.env.LEAPMORE_DEMO_ORIGIN ?? 'http://127.0.0.1:5175/';
assert.equal(new URL(app).hostname, '127.0.0.1');
const page = await browser('about:blank', 390, 844);

function bridge() {
  const methods = { LeapSettings: ['saveTripFile'], Filesystem: ['writeFile', 'appendFile', 'deleteFile'] };
  window.stage = { calls: [] };
  window.CapacitorCustomPlatform = { name: 'android' };
  window.Capacitor = {
    PluginHeaders: Object.entries(methods).map(([name, entries]) =>
      ({ name, methods: entries.map(name => ({ name, rtype: 'promise' })) })),
    async nativePromise(plugin, method) {
      if (!methods[plugin]?.includes(method)) return {};
      window.stage.calls.push(method);
      if (window.stage.pause === method) await new Promise(resolve => { window.stage.release = resolve; });
      return { saved: true };
    },
  };
}

async function exercise() {
  const { createElement: h, createRoot, flushSync, QueryClient, QueryClientProvider, ModelSnapshot, ExportTrack } =
    await import('/tests/track-browser-fixture.ts');
  const client = new QueryClient();
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const start = 1_790_000_000_000;
  const trip = { id: 'live-1', source: 'live', startedAt: start, endedAt: start + 6_000_000,
    distanceKm: 10, speeds: [], route: Array.from({ length: 5000 }, (_, i) =>
      ({ at: start + i * 1000, lat: 30 + i / 1e6, lon: 120, coordinate: 'gcj02' })) };
  const model = { ha: { frames: [] }, cloudRecords: { frames: [] }, simulated: true,
    vehicleId: 'first', profileScope: 'one', tripScope: 'one:first',
    // The trip carries its full route, so there is no prior-account track to load.
    localTrack: () => undefined, canSee: () => true, canSeeTripLocation: () => true, setToast() {} };
  const show = (value, record = trip) => flushSync(() => {
    root.render(h(QueryClientProvider, { client }, value &&
      h(ModelSnapshot, { value }, h(ExportTrack, { trip: record, close() {} }))));
  });
  const until = async test => {
    for (let i = 0; i < 300; i++) {
      if (test()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw Error('Track export timed out');
  };
  const result = {};
  for (const [name, next] of Object.entries({
    revoke: { ...model, canSeeTripLocation: () => false },
    mileage: { ...model, canSee: () => false },
    switchCar: { ...model, vehicleId: 'second', tripScope: 'one:second' },
    switchAccount: { ...model, profileScope: 'two', tripScope: 'two:first' },
    unmount: null, inPicker: null,
  })) {
    const stage = window.stage = { calls: [], pause: name === 'inPicker' ? 'saveTripFile' : 'writeFile' };
    show(model);
    document.querySelector('dialog[open] .track-export-sheet .accent:enabled').click();
    await until(() => stage.release);
    show(next);
    stage.release();
    await until(() => stage.calls.includes('deleteFile'));
    result[name] = stage.calls;
    show(null);
  }
  const withSpeed = { ...trip, id: 'live-2', speeds: [{ at: start, value: 20 }] };
  const pick = label => [...document.querySelectorAll('.track-export-sheet button')].find(el => el.textContent === label);
  const checked = label => pick(label)?.getAttribute('aria-pressed') === 'true';
  const click = label => flushSync(() => pick(label).click());
  const openPng = record => {
    show(model, record);
    click('PNG 长图');
  };
  openPng(withSpeed);
  click('车速');
  click('路线地图');
  click('起终点地址');
  show(null);
  openPng(trip);
  result.sparse = [!!pick('车速'), checked('路线地图'), checked('起终点地址')];
  click('日期与时间');
  show(null);
  openPng(withSpeed);
  result.restored = ['车速', '日期与时间', '路线地图', '起终点地址'].map(checked);
  show({ ...model, profileScope: 'two' }, withSpeed);
  result.other = ['车速', '日期与时间', '路线地图', '起终点地址'].map(checked);
  show(model, withSpeed);
  click('恢复默认');
  show(null);
  openPng(withSpeed);
  result.reset = ['车速', '日期与时间', '路线地图', '起终点地址'].map(checked);
  root.unmount();
  client.clear();
  return result;
}

try {
  await page.send('Network.enable');
  await page.send('Network.setBlockedURLs', { urls: ['https://*', 'wss://*'] });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + bridge.toString() + ')()' });
  await page.navigate(app);
  for (let i = 0; i < 150 && !await page.run('!!document.querySelector(".app-view")'); i++) await wait(50);
  const cases = await page.run('(' + exercise.toString() + ')()');
  for (const key of ['revoke', 'mileage', 'switchCar', 'switchAccount', 'unmount']) {
    assert.deepEqual(cases[key], ['writeFile', 'deleteFile'], key);
  }
  assert.equal(cases.inPicker.filter(m => m === 'saveTripFile').length, 1);
  assert.equal(cases.inPicker.at(-1), 'deleteFile');
  assert.deepEqual(cases.sparse, [false, false, true]);
  assert.deepEqual(cases.restored, [false, false, false, true]);
  assert.deepEqual(cases.other, [true, true, true, false]);
  assert.deepEqual(cases.reset, cases.other);
  assert.deepEqual(page.errors, []);
  console.log('PASS poster choices across sparse trips, account switch and reset');
  console.log('PASS track export revocation, vehicle/account switch, unmount, picker handoff and cleanup');
} finally {
  await page.close();
}
