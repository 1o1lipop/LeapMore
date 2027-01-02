// Local-only UI integration. Run against the HAP's rawfile/www or the Vite
// development server, with a real compiled recorder and simulated OS services.
import assert from 'node:assert/strict';
import { browser, wait } from './cdp.mjs';
import { capture, shows, until, pressButton } from './backend-integration.mjs';
import { installFixture } from './browser-ios-bluetooth.mjs';
import { phoneSwitch, sourceIs } from './record-sources.mjs';
import { buildRecorderWorker } from '../scripts/quick-worker.mjs';

function installRuntime(worker) {
  const bridge = window.Capacitor;
  const original = bridge.nativePromise;
  const originalCallback = bridge.nativeCallback;
  const headers = {
    LeapWidget: ['update', 'clear', 'take', 'publishQuick', 'hasLargeWidget', 'widgetStatus'],
    LeapRecorder: [
      'start',
      'stop',
      'getDiagnostics',
      'stage',
      'batch',
      'ack',
      'reconcile',
      'setView',
      'read',
      'clearScope',
      'clear',
      'requestRecordingNotifications',
      'addListener',
      'removeListener',
    ],
    Filesystem: ['writeFile', 'appendFile', 'deleteFile'],
  };
  for (const [name, methods] of Object.entries(headers))
    bridge.PluginHeaders.push({
      name,
      methods: methods.map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })),
    });
  const settings = bridge.PluginHeaders.find((p) => p.name === 'LeapSettings');
  settings.methods.push({ name: 'saveTripFile', rtype: 'promise' });
  const listeners = new Map(),
    logs = new Map(),
    files = new Map();
  const trace = (window.testTrace = {
    running: false,
    starts: 0,
    acks: 0,
    notifications: 0,
    samples: [],
    failures: [],
    events: [],
    quick: [],
    back: false,
    map: false,
    images: [],
    saved: 0,
    picks: 0,
  });
  const emit = (window.emitNative = (event, data = {}) => {
    for (const listener of listeners.values()) if (listener.event === event) listener.fn(data);
  });
  window.testBack = () => emit('backButton', { canGoBack: false });
  let launch = JSON.parse(sessionStorage.getItem('test-cold-start') || '{}');
  sessionStorage.removeItem('test-cold-start');
  window.testLaunch = (payload) => {
    launch = payload;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  bridge.nativeCallback = (plugin, method, options, fn) => {
    if (!['LeapSettings', 'LeapRecorder'].includes(plugin)) return originalCallback(plugin, method, options, fn);
    const id = crypto.randomUUID();
    listeners.set(id, { fn, event: options.eventName });
    return id;
  };

  const vehicle = {
    carId: 'car',
    id: 'car',
    vin: 'TEST0000000000000',
    seriesName: 'C10',
    carType: 'C10',
    boundOwner: true,
  };
  localStorage.setItem(
    'leapmore.vehicleEnergy',
    JSON.stringify({
      [JSON.stringify(['owner', vehicle.vin])]: { capacityKwh: 80, acEfficiency: 90, dcEfficiency: 90 },
    })
  );
  trace.pairings = 0;
  trace.commands = 0;
  let telemetry;
  const reply = (url, sample) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/pair')) trace.pairings++;
    if (/control|verifyoperate|sendcommand/i.test(path)) trace.commands++;
    const at = sample?.sts ?? Date.now();
    const data = path.endsWith('/vehicle/list')
      ? { bindcars: [vehicle] }
      : path.endsWith('/getCarRoute')
        ? {
            vin: vehicle.vin,
            appCenter: 'https://appgateway.leapmotor.com',
            appRegion: 'https://appgateway.leapmotor.com',
          }
        : path.endsWith('/signal/info/query')
          ? {
              vin: vehicle.vin,
              collectTimeMs: at,
              signalMap: {
                sts: at,
                2: 121.47,
                3: 31.23,
                1010: 0,
                1318: 12090.4,
                1319: 0,
                100003: 78,
                2188: 312,
                1149: 0,
                1186: 1,
                2646: 234,
                2653: 235,
                2660: 231,
                644: 0,
                865: 0,
                645: 0,
                866: 0,
                ...sample,
              },
            }
          : [];
    return JSON.stringify({ code: 0, data });
  };
  let seq = 0,
    records = [];
  const db = {
    append: async (queue, frames) => {
      for (const text of frames) records.push({ queue, id: ++seq, frame: JSON.parse(text) });
    },
    batch: async (queue) => {
      const rows = records.filter((e) => e.queue === queue).slice(0, 80);
      return { cursor: rows.at(-1)?.id || 0, rows: rows.map(({ frame }) => ({ frame })) };
    },
    count: async (queue) => records.filter((e) => e.queue === queue).length,
    ack: async (queue, id) => {
      trace.acks++;
      records = records.filter((e) => e.queue !== queue || e.id > id);
    },
    clear: async (queue) => {
      records = records.filter((e) => e.queue !== queue);
    },
    load: (key) => logs.get(key) || '',
    save: async (key, v) => {
      logs.set(key, v);
    },
  };
  const key = (k, alg, purpose) => crypto.subtle.importKey('raw', k, alg, false, [purpose]);
  const core = import(worker).then(({ createRecorder }) =>
    createRecorder({
      ...db,
      digest: async (data) => new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
      sign: async (k, d) =>
        new Uint8Array(await crypto.subtle.sign('HMAC', await key(k, { name: 'HMAC', hash: 'SHA-256' }, 'sign'), d)),
      encrypt: async (k, iv, d) =>
        new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, await key(k, 'AES-CBC', 'encrypt'), d)),
      random: (size) => crypto.getRandomValues(new Uint8Array(size)),
      encode: (s) => new TextEncoder().encode(s),
      toBase64: (bytes) => btoa(String.fromCharCode(...bytes)),
      fromBase64: (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)),
      read: async (key) => (await original('LeapVault', 'get', { key })).value || '',
      replace: async () => false,
      http: async (raw) => JSON.stringify({ status: 200, body: reply(JSON.parse(raw).url, telemetry) }),
      backend: async () => {
        throw Error('unexpected backend');
      },
      background: async (start) => {
        if (telemetry) return;
        trace.running = start;
        if (start) trace.starts++;
      },
      publish: (event, data) => {
        if (telemetry) return;
        if (event === 'sample') trace.samples.push([data.report.state.vehicleId, data.report.state.soc]);
        if (event === 'status') trace.events.push(data.reason);
        emit(event, data);
      },
    })
  );
  // Feed raw reports into exactly the same cloud parser, scheduler, journal
  // and restore path as a background session with the WebView suspended.
  async function replayHistory(opts) {
    const service = await core;
    const start = Date.now() - 55 * 60000;
    const sample = async (minute, driving, odometer, soc, charging = false) => {
      window.deviceTime = start + minute * 60000;
      telemetry = {
        sts: window.deviceTime,
        2: 121.47 + Math.min(13, minute) * 0.005,
        3: 31.23 + Math.min(13, minute) * 0.003,
        1010: driving ? 3 : 0,
        1319: driving ? 48 : 0,
        1318: odometer,
        100003: soc,
        1204: soc,
        1149: charging ? 1 : 0,
        47: +charging,
        1197: +charging,
        1177: 400,
        1178: charging ? 30 : 0,
      };
      if (!minute) await service.call('start', opts);
      const result = await service.call('read', {
        scope: opts.scope,
        queue: opts.binding.queue,
        refresh: true,
        manual: true,
      });
      if (result.report?.state.reportedAt !== window.deviceTime) throw Error('missed telemetry at minute ' + minute);
    };
    try {
      await sample(0, false, 12080, 80);
      for (let i = 0; i <= 12; i++) await sample(i + 1, true, 12080 + i * 0.8, 80 - i * 0.5);
      for (const i of [14, 15, 21]) await sample(i, false, 12090.4, 73);
      for (let i = 22; i < 43; i++) await sample(i, false, 12090.4, 73 + (i - 22) * 0.25, true);
      for (const i of [43, 44, 51]) await sample(i, false, 12090.4, 78);
      const stats = await service.call('getDiagnostics', { scope: opts.scope });
      trace.telemetry = stats.sessions.at(-1).hours.reduce((n, hour) => n + (hour.committed || 0), 0);
    } finally {
      await service.interrupted(false);
      telemetry = undefined;
      delete window.deviceTime;
    }
  }
  window.testInterrupt = async () => (await core).interrupted(false);
  window.testPending = () => records.length;
  bridge.nativePromise = async (plugin, method, opts = {}) => {
    if (method === 'removeListener') listeners.delete(opts.callbackId);
    if (plugin === 'LeapRecorder') {
      if (method === 'requestRecordingNotifications') {
        trace.notifications++;
        return {};
      }
      if (method === 'removeListener') return {};
      try {
        if (method === 'start' && !trace.starts) await replayHistory(opts);
        return await (await core).call(method, opts);
      } catch (err) {
        trace.failures.push([method, String(err).slice(0, 80)]);
        throw err;
      }
    }
    if (plugin === 'LeapSettings' && method === 'setBackState') {
      trace.back = opts.handled;
      return {};
    }
    if (plugin === 'LeapWidget') {
      if (method === 'take') {
        const item = launch;
        launch = {};
        return item;
      }
      if (method === 'publishQuick') {
        trace.quick.push(opts);
        return {};
      }
      if (method === 'update') {
        trace.map = !!opts.summary.mapImage;
        trace.writes = (trace.writes || 0) + 1;
        if (window.testWriteFailed) {
          window.testWriteFailed = false;
          throw Error('transient');
        }
      }
      if (method === 'hasLargeWidget') return { active: true };
      if (method === 'widgetStatus')
        return { shared: true, extensionPresent: true, configured: true, updatedAt: Date.now(), issue: '' };
      return {};
    }
    if (plugin === 'LeapNet') {
      if (opts.binary) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ebf1e6';
        ctx.fillRect(0, 0, 256, 256);
        return { status: 200, data: canvas.toDataURL().split(',')[1] };
      }
      return { status: 200, data: reply(opts.url) };
    }
    if (plugin === 'Filesystem') {
      if (method === 'deleteFile') files.delete(opts.path);
      else files.set(opts.path, (files.get(opts.path) || '') + atob(opts.data));
      trace.files = files.size;
      return {};
    }
    if (plugin === 'LeapSettings' && method === 'saveTripFile') {
      trace.picks++;
      const png = files.get('leapmore-export-' + opts.token + '.png');
      trace.images.push(
        !!png && png.length === opts.bytes && png.startsWith('\x89PNG\r\n\x1a\n') && opts.name.endsWith('.png')
      );
      if (window.testCancel) return { saved: false };
      trace.saved++;
      return { saved: true };
    }
    return original(plugin, method, opts);
  };
}

const origin = new URL(process.env.LEAPMORE_DEMO_ORIGIN ?? 'http://127.0.0.1:5175/').origin;
assert.equal(new URL(origin).hostname, '127.0.0.1');
const b = await browser('about:blank', 390, 844);
const change = async (path) => b.run('location.hash=' + JSON.stringify(path));
const see = (text) => shows(b, text);
const check = (expr, label) => until(b, expr, label);
const press = (label) => pressButton(b, label);
const nativeBack = () => b.run('window.testBack()');
const snap = (name) => capture(b, 'harmony-' + name, false);
try {
  const js = (await buildRecorderWorker(false))[0].output[0].code;
  // Simulate 55 minutes inside the native module only, leaving the page's clock unchanged.
  const clock =
    'class Date extends globalThis.Date { static now(){return globalThis.deviceTime ?? globalThis.Date.now()} }\n';
  const worker = 'data:text/javascript;base64,' + Buffer.from(clock + js).toString('base64');
  await b.send('Network.enable');
  await b.send('Network.setBlockedURLs', {
    urls: ['https://*', 'http://*.leapmotor.com/*', 'http://*.leapmotor.cn/*'],
  });
  await b.send('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage,indexeddb' });
  await b.send('Page.addScriptToEvaluateOnNewDocument', {
    source:
      '(' +
      installFixture.toString() +
      ')(null,true);localStorage.setItem("leapmore.source",JSON.stringify("off"));(' +
      installRuntime.toString() +
      ')(' +
      JSON.stringify(worker) +
      ')',
  });
  await b.navigate(origin + '/#/records-source');
  await check(sourceIs(false, false), 'recording opt-in');
  assert.equal(await b.run('window.Capacitor.getPlatform()'), 'openharmony');
  assert.equal(await b.run('testTrace.starts'), 0);
  await b.click(phoneSwitch);
  await check(sourceIs(true, false), 'recording enabled');
  await check(
    'testTrace.samples.some(s=>s[0]==="car" && s[1]===78) && testTrace.acks && !testPending()',
    'active recorder and phone history committed'
  );
  assert.equal(await b.run('testTrace.telemetry'), 41);
  await snap('source');
  await change('/background-guide');
  await see('鸿蒙手机记录');
  await see('暂停后台记录');
  await snap('background');
  await press('暂停后台记录');
  await see('继续记录');
  await b.run("emitNative('appStateChange',{isActive:false});emitNative('appStateChange',{isActive:true})");
  await wait(420);
  assert.equal(await b.run('testTrace.running'), false, 'manual pause is sticky');
  await press('继续记录');
  await check('testTrace.running && testTrace.starts===2', 'manual resume');
  await change('/records?tab=trips');
  await check('!!document.querySelector(".trip-row")', 'generated phone trip');
  await check(
    'document.querySelectorAll(".trip-row").length===1 && document.querySelector(".trip-row").innerText.includes("10.4")',
    '10.4 km without duplicates'
  );
  await snap('trip');
  await b.click('.trip-row');
  await check('!!document.querySelector(".record-detail-header [aria-label=导出轨迹]")', 'trip export');
  await b.click('.record-detail-header [aria-label=导出轨迹]');
  await press('PNG 长图');
  await check('!!document.querySelector(".track-export-sheet .accent:enabled")', 'PNG ready');
  await b.run(`[...document.querySelectorAll('.poster-options button[aria-pressed=true], .poster-options button[aria-checked=true]')]
    .filter(b=>/地图|轨迹图/.test(b.textContent)).forEach(b=>b.click()); window.testCancel=true`);
  await snap('export');
  await press('导出长图');
  await check(
    'testTrace.picks===1 && testTrace.files===0 && !!document.querySelector(".track-export-sheet .accent:enabled")',
    'cancel and clean up staged file'
  );
  assert.equal(await b.run('testTrace.saved'), 0);
  await b.run('window.testCancel=false');
  await press('导出长图');
  await check(
    'testTrace.saved===1 && testTrace.files===0 && !document.querySelector("dialog[open]")',
    'save and clean up'
  );
  assert.deepEqual(await b.run('testTrace.images'), [true, true]);
  await nativeBack();
  await check(
    'location.hash.startsWith("#/records") && document.querySelectorAll(".trip-row").length===1',
    'back to single trip'
  );
  await change('/records?tab=charges');
  await check(
    '!!document.querySelector(".trip-row") && document.body.innerText.includes("kWh")',
    'generated phone charge'
  );
  await check('!document.querySelector(".app-toast")', 'export toast dismissed');
  await check(
    'document.querySelectorAll(".trip-row").length===1 && document.querySelector(".trip-row").innerText.includes("4.0") && /快充.*20/.test(document.querySelector(".trip-row").innerText)',
    'single DC session, 4.0 kWh and 20 minutes'
  );
  await snap('charge');
  await change('/widgets/guide');
  await see('打开服务卡片');
  assert.equal(await b.run('document.body.innerText.includes("编辑主屏幕")'), false);
  await snap('guide');
  await change('/widgets');
  const refreshWidget = '.settings-back button[aria-label="刷新小组件"]:enabled';
  await check(`!!document.querySelector('${refreshWidget}')`, 'widget refresh action');
  const writes = await b.run('testTrace.writes');
  await b.run('window.testWriteFailed=true');
  await b.click(refreshWidget);
  await check('testTrace.writes>=' + (writes + 2), 'widget retry');
  await check('testTrace.map', 'large widget map generated');
  await b.run('testLaunch({slot:"find"})');
  await see('选择绑定车辆');
  await check('!!document.querySelector("dialog[open]")', 'unconfigured shortcut picker');
  await nativeBack();
  await check('!document.querySelector("dialog[open]") && location.hash.includes("quick-controls")', 'close top sheet');
  await snap('shortcuts');
  await b.run('testLaunch({slot:"find"})');
  await check('!!document.querySelector("dialog[open] button.row")', 'bind a car');
  await b.click('dialog[open] button.row');
  await check('testTrace.quick.some(q=>q.slots==="find" && Object.keys(q).length===1)', 'publish names only');
  await press('完成');
  await check('!document.querySelector("dialog[open]")', 'committed shortcut');
  await b.run('testLaunch({slot:"find",target:"untrusted"})');
  await check(
    '!!document.querySelector("dialog[open]") && document.body.innerText.includes("寻车")',
    'explicit command confirmation'
  );
  await snap('confirm');
  assert.equal(await b.run('testTrace.commands'), 0, 'launch alone sends no vehicle command');
  await nativeBack();
  await check('!document.querySelector("dialog[open]")', 'cancel command');
  assert.equal(await b.run('testTrace.commands'), 0);
  const link = (code) => 'com.leapmore.app://pair#kind=server&url=https%3A%2F%2Ffixture.invalid&code=' + code;
  const invite = async (code) => b.run('testLaunch({invitation:' + JSON.stringify(link(code)) + '})');
  await invite('123');
  await wait(250);
  assert.ok(!(await b.run('location.hash.includes("/backend")')));
  await invite('fixture-1234');
  await check('document.querySelector("#backend-code")?.value==="fixture-1234"', 'warm pairing link');
  assert.equal(await b.run('document.querySelector("#backend-address").value'), 'https://fixture.invalid');
  assert.ok(!(await b.run('[location.href,JSON.stringify(localStorage)].some(s=>s.includes("fixture-1234"))')));
  const history = await b.run('window.history.length');
  await invite('fixture-1234');
  await wait(250);
  assert.equal(await b.run('window.history.length'), history);
  await snap('pair');
  assert.equal(await b.run('testTrace.pairings'), 0);
  await b.run(
    'sessionStorage.setItem("test-cold-start",JSON.stringify({invitation:' +
      JSON.stringify(link('fixture-5678')) +
      '}));location.hash="/home"'
  );
  await b.reload();
  await check('document.querySelector("#backend-code")?.value==="fixture-5678"', 'cold pairing link');
  assert.equal(await b.run('testTrace.pairings'), 0);
  console.log(
    'PASS Harmony form map, refresh retry, PNG cancel/save, system back, shortcut consent and cold/warm invitations'
  );
  assert.deepEqual(await b.run('testTrace.failures'), []);
  assert.deepEqual(b.errors, []);
  console.log(
    'PASS Harmony native recorder opt-in, restored driving and charging, sample, cursor, manual pause and resume'
  );
} catch (err) {
  console.error(
    await b.run('[location.hash,document.body.innerText.slice(-530),window.testTrace,window.testPending?.()]')
  );
  throw err;
} finally {
  await b.close();
}
