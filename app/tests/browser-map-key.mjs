import assert from 'node:assert/strict';
import { browser, wait } from './cdp.mjs';

const app = process.env.LEAPMORE_DEMO_ORIGIN ?? 'http://127.0.0.1:5175/';
const tab = await browser('about:blank');
const toggle = '[role=switch][aria-label="使用 Key 显示高清底图"]';
const input = '[aria-label="高德地图 Key"]';
const publicTile = '.amap-tiles img:not(.amap-key-image)';
const keyedMap = '.amap-key-image';
const goodKey = '1'.repeat(32), invalidKey = '2'.repeat(32);
const requests = [];
const mockPixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/t7cAAAAASUVORK5CYII=';
const mockErrors = [];
let holdImages;
let failTiles = false;
async function openSlowRecord(path, selector) {
  let release;
  holdImages = new Promise(resolve => { release = resolve; });
  try {
    await route(path);
    await until('!!document.querySelector(' + JSON.stringify(selector) + ')');
    await wait(900);
    assert.ok(await tab.run('!!document.querySelector(".amap-record[aria-busy=true] .trip-map-cover:not([data-revealing])")'), path);
    assert.equal(await tab.run('!!document.querySelector(".amap-route, .amap-speed-legend, .record-station")'), false);
  } finally {
    holdImages = undefined;
    release();
  }
  // Freeze the animation clock so neither overlay can appear before the cover clears.
  await until('!!document.querySelector(".trip-map-cover[data-revealing]")');
  assert.equal(await tab.run('!!document.querySelector(".amap-route, .record-station")'), false);
  const delays = await tab.run(`(() => {
    const animations = document.querySelector('.trip-map-cover').getAnimations({ subtree: true });
    const delays = [...new Set(animations.map(a => a.effect.getTiming().delay))];
    animations.forEach(a => a.finish());
    return delays;
  })()`);
  assert.ok(delays.length > 1);
  await until(path.startsWith('/trips/') ? '!!document.querySelector(".amap-route-trace")' :
    '!!document.querySelector(".record-station time") && !document.querySelector(".trip-map-cover")');
}

// Exercise the same Capacitor bridge shape on each platform, without storing a real key.
function nativeMapFixture() {
  const android = sessionStorage.getItem('map-platform') === 'android';
  const plugins = { LeapVault: ['get','set','remove'], App: ['getLaunchUrl','addListener','removeListener','getInfo'],
    LeapWidget: ['configure','update','consumeDemo'], LeapSettings: ['setEdgeBackEnabled','checkBackground'] };
  if (android) window.androidBridge = {};
  else {
    window.webkit = { messageHandlers: { bridge: {} } };
    plugins.LeapMap = ['snapshot','search','address','navigate'];
  }
  window.nativeMapCalls = [];
  window.Capacitor = {
    PluginHeaders: Object.entries(plugins).map(([name, methods]) => ({ name,
      methods: methods.map(name => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })) })),
    nativeCallback: () => crypto.randomUUID(),
    nativePromise: async (plugin, method, opts) => {
      if (plugin === 'LeapVault' && method === 'get' && opts.key === 'amap-key') return { value: JSON.stringify('1'.repeat(32)) };
      if (plugin === 'LeapMap' && method === 'snapshot') {
        if (window.pauseMapKit) await new Promise(resolve => { window.finishMapKit = resolve; });
        if (window.failMapKit) throw Error('Offline');
        // Force an asymmetric mapRect adjustment and actual snapshot size.
        const frame = { width: opts.width + 12, height: opts.height + 6, factorX: 1.04, factorY: .97 };
        window.nativeMapCalls.push({ ...opts, ...frame });
        const canvas = document.createElement('canvas');
        canvas.width = frame.width * 2; canvas.height = frame.height * 2;
        return { ...frame, x: frame.width / 2, y: frame.height / 2, image: canvas.toDataURL('image/jpeg').split(',')[1] };
      }
      return {};
    },
  };
}

async function until(expression) {
  for (let i = 0; i < 150; i++) {
    const result = await tab.run(expression);
    if (result) return result;
    await wait(100);
  }
  assert.fail('Expected: ' + expression);
}
async function clickText(label) {
  const search = '[...document.querySelectorAll("button")].find(button => button.textContent.trim() === ' + JSON.stringify(label) + ')';
  await until('!!(' + search + ')');
  await tab.run('(' + search + ').click()');
}
async function route(path) {
  await tab.run('location.hash = ' + JSON.stringify(path));
}
async function enterKey(key) {
  await tab.run('(() => { const input = document.querySelector(' + JSON.stringify(input) + '); ' +
    'Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ' + JSON.stringify(key) + '); ' +
    'input.dispatchEvent(new Event("input", { bubbles:true })); })()');
}

async function expectAligned(apple = false) {
  // A zoom can discard the old frame before the replacement has decoded.
  await until(apple ? '!!document.querySelector(".amap-trip .apple-map-image")?.naturalWidth' :
    `!!document.querySelector('.amap-trip .amap-key-image[style*="visibility: visible"]')?.naturalWidth`);
  await until('!!document.querySelector(".amap-trip .amap-route")');
  const errors = await tab.run(`(() => {
    const view = document.querySelector('.amap-trip');
    const image = view.querySelector(${apple} ? '.apple-map-image' : '.amap-key-image[style*="visibility: visible"]');
    const rect = image.getBoundingClientRect();
    const svg = view.querySelector('.amap-route');
    const frame = ${apple} ? nativeMapCalls.at(-1) : null;
    const params = frame ? null : new URL(image.src).searchParams;
    const [lon, lat] = frame ? [frame.lon, frame.lat] : params.get('location').split(',').map(Number);
    const world = 256 * 2 ** (frame ? frame.zoom : Number(params.get('zoom')) + 2);
    const mercatorY = degrees => Math.asinh(Math.tan(degrees * Math.PI / 180));
    const points = [...svg.querySelector('g path').getAttribute('d').matchAll(/L([-.0-9]+) ([-.0-9]+)/g)];
    return [0, .5, 1].map(t => {
      const x = (121.5163 + .028*t + .002*Math.sin(t*5*Math.PI) - lon) / 360 * world;
      const y = (mercatorY(lat) - mercatorY(31.2108 + .018*t)) / (2 * Math.PI) * world;
      const px = rect.left + rect.width * (.5 + x * (frame ? frame.factorX / frame.width : 1 / image.naturalWidth));
      const py = rect.top + rect.height * (.5 + y * (frame ? frame.factorY / frame.height : 1 / image.naturalHeight));
      const pin = svg.querySelector(t ? '[aria-label="终点"]' : '[aria-label="起点"]');
      const middle = points[points.length / 2 - 1];
      const p = t === .5 ? new DOMPoint(+middle[1], +middle[2]) : new DOMPoint(pin.cx.baseVal.value, pin.cy.baseVal.value);
      const actual = p.matrixTransform((t === .5 ? svg.querySelector('g path') : pin).getScreenCTM());
      return Math.hypot(px - actual.x, py - actual.y);
    });
  })()`);
  console.log(apple ? 'MapKit' : 'AMap', errors.map(n => n.toFixed(3)).join(' '));
  assert.ok(errors.every(n => n < 1), 'Overlay should align within one CSS pixel: ' + errors);
}

async function checkMapSizes(apple) {
  await route('/trips/demo-trip-0');
  for (const [width, height, deviceScaleFactor] of [[320, 568, 2], [430, 932, 3], [375, 760, 3]]) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: true });
    await wait(650);
    await expectAligned(apple);
  }
  assert.equal(await tab.run('document.querySelector(".record-stack").dataset.active'), 'data');
  await tab.click('.trip-metrics-handle');
  await wait(320);
  await expectAligned(apple);
  await tab.click('[aria-label="地图设置"]');
  await tab.click('[aria-label="放大"]');
  await wait(650);
  await expectAligned(apple);
}

async function checkRecordMaps() {
  await route('/records');
  await until('!!document.querySelector(".record-view-toggle")');
  for (const view of ['缩略图', '卡片']) {
    await tab.click('.record-view-toggle');
    await tab.click('.record-view [aria-label="' + view + '"]');
    await until('!!document.querySelector(".trip-thumbnail .apple-map-image")?.naturalWidth');
    assert.ok(await tab.run(`(() => {
      const route = document.querySelector('.trip-thumbnail-route');
      const path = route.querySelector('path');
      const ends = [path.getPointAtLength(0), path.getPointAtLength(path.getTotalLength())];
      const credit = route.closest('.trip-card') ? 15 : 0;
      return [route.querySelector('circle'), route.querySelector('rect')].every((marker, i) => {
        const box = marker.getBBox();
        return box.y + box.height <= route.viewBox.baseVal.height - credit &&
          Math.abs(box.x + box.width / 2 - ends[i].x) < .1 &&
          Math.abs(box.y + box.height / 2 - ends[i].y) < .1;
      });
    })()`), view + '中圆形起点、方形终点应与轨迹对齐');
    await tab.run('window.savedThumb = document.querySelector(".trip-thumbnail .apple-map-image"); void 0');
    for (const away of ['/records?tab=charges', '/mine']) {
      await route(away);
      await until('!savedThumb.isConnected');
      await route('/records');
      await until('!!document.querySelector(".record-view-toggle")');
      assert.equal(await tab.run('savedThumb === document.querySelector(".trip-thumbnail .apple-map-image")'), true,
        view + '模式返回时应直接复用已加载的地图');
    }
  }
}

tab.on('Fetch.requestPaused', async ({ request, requestId }) => {
  try {
    if (holdImages) await holdImages;
    const url = new URL(request.url);
    if (failTiles && url.pathname !== '/v3/staticmap') {
      await tab.send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' });
      return;
    }
    let body = mockPixel, type = 'image/png';
    if (url.pathname === '/v3/staticmap') {
      const params = url.searchParams;
      const requestKey = params.get('key');
      const size = /^([0-9]+)\*([0-9]+)$/.exec(params.get('size') ?? '');
      assert.ok(size);
      assert.equal(params.get('scale'), '2');
      assert.match(params.get('location'), /^-?[0-9]+\.[0-9]{6},-?[0-9]+\.[0-9]{6}$/);
      assert.ok(Number(params.get('zoom')) <= 16);
      requests.push(requestKey);
      if (requestKey === goodKey) {
        if (requests.length === 1) {
          assert.equal(await tab.run('!!document.querySelector(' + JSON.stringify(publicTile) + ')'), false);
          assert.equal(await tab.run('document.querySelector(' + JSON.stringify(keyedMap) + ')?.style.visibility'), 'hidden');
        }
        const [width, height] = size.slice(1).map(n => Number(n) * 2);
        body = await tab.run('(() => { const image = document.createElement("canvas"); image.width = ' + width +
          '; image.height = ' + height + '; return image.toDataURL().split(",")[1]; })()');
      } else {
        type = 'application/json';
        body = Buffer.from(JSON.stringify({ status: '0', info: 'INVALID_USER_KEY' })).toString('base64');
      }
    }
    await tab.send('Fetch.fulfillRequest', { requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: type }], body });
  } catch (error) {
    mockErrors.push(String(error));
    await tab.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {});
  }
});

try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 760, deviceScaleFactor: 3, mobile: true });
  await tab.send('Fetch.enable', { patterns: [
    '*://webrd*.is.autonavi.com/*', '*://webst*.is.autonavi.com/*', '*://tile.openstreetmap.org/*',
    'https://restapi.amap.com/v3/staticmap?*',
  ].map(urlPattern => ({ urlPattern })) });
  await tab.send('Storage.clearDataForOrigin', { origin: new URL(app).origin, storageTypes: 'local_storage,indexeddb' });
  await tab.navigate(app);
  await clickText('我知道了');
  await clickText('使用演示账号');
  await clickText('进入车辆');
  await until('document.querySelector(".amap-preview")?.dataset.mapZoom === "16.350"');
  const appearance = (selector, style) => until('document.querySelector(' + JSON.stringify(selector) +
    ')?.dataset.mapAppearance === ' + JSON.stringify(style));
  const system = value => tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
  await system('light');
  await route('/mine/appearance');
  await clickText('深色');
  await route('/home');
  await appearance('.amap-preview', 'dark');
  await route('/location');
  await appearance('.location-map .amap-view', 'dark');
  await tab.click('[aria-label="地图设置"]');
  await tab.click('[aria-label="切换底图"]');
  await appearance('.location-map .amap-view', 'vector');
  await route('/home');
  await appearance('.amap-preview', 'vector');
  await route('/location');
  await until('!!document.querySelector(".location-map .amap-view")');
  if (!await tab.run('!!document.querySelector(".amap-style")')) await tab.click('[aria-label="地图设置"]');
  for (const style of ['satellite', 'dark', 'dark']) {
    await tab.click('.amap-style');
    await appearance('.location-map .amap-view', style);
  }
  await until('document.querySelector(".amap-view")?.dataset.mapStyle === "system"');
  await system('dark');
  await route('/mine/appearance');
  await until('!!document.querySelector(".theme-modes")');
  await tab.click('.theme-modes button:nth-child(2)');
  await route('/home');
  await appearance('.amap-preview', 'vector');
  await route('/mine/appearance');
  await until('!!document.querySelector(".theme-modes")');
  await tab.click('.theme-modes button:first-child');
  await route('/home');
  await appearance('.amap-preview', 'dark');
  await system('light');
  await appearance('.amap-preview', 'vector');
  await route('/location');
  await until('document.querySelector(".location-map .amap-view")?.dataset.mapZoom === "16.350"');
  await tab.click('[aria-label="地图设置"]');
  await tab.click('[aria-label="缩小"]');
  await until('document.querySelector(".location-map .amap-view")?.dataset.mapZoom === "15.350"');
  await tab.click('[aria-label="跟随车辆"]');
  await until('document.querySelector(".location-map .amap-view")?.dataset.mapZoom === "16.350"');
  await route('/charges/demo-charge-0');
  await until('document.querySelector(".amap-car.record-station[aria-label]")?.closest(".amap-view")?.dataset.mapZoom === "16.350"');

  await route('/amap'); await until('!!document.querySelector(".amap-settings .amap-key-form")');
  await until('document.querySelector(' + JSON.stringify(toggle) + ')?.disabled');
  assert.equal(await tab.run('!!document.querySelector(".amap-key-form .btn.ink-button")'),false);
  await tab.click('.key-status [aria-label="如何获取 Key"]');
  await until('!!document.querySelector("dialog[open] .amap-key-steps")');
  await tab.click('dialog[open] [aria-label=关闭]');
  await enterKey('12345');
  await until('document.querySelector(".amap-key-form [role=status]")?.textContent.includes("32 位")');
  await enterKey(goodKey);
  await until('document.querySelector(".amap-key-form [role=status]")?.textContent === "已保存到本机。"');
  assert.equal(await tab.run('!!document.querySelector("dialog[open]")'), false);
  await tab.send('Animation.setPlaybackRate', { playbackRate: 0 });
  await openSlowRecord('/charges/demo-charge-0', publicTile);
  await openSlowRecord('/trips/demo-trip-0', publicTile);
  const drawing = await tab.run(`(() => {
    const trace = document.querySelector('.amap-route-trace');
    const start = document.querySelector('.amap-route [aria-label="起点"]');
    const end = document.querySelector('.amap-route [aria-label="终点"]');
    const toMarkers = start.getScreenCTM().inverse().multiply(trace.getScreenCTM());
    const startPoint = trace.getPointAtLength(0).matrixTransform(toMarkers);
    const endPoint = trace.getPointAtLength(trace.getTotalLength()).matrixTransform(toMarkers);
    const animation = trace.getAnimations()[0];
    const startOffset = parseFloat(getComputedStyle(trace).strokeDashoffset);
    animation.currentTime = animation.effect.getTiming().duration / 2;
    return {
      startOffset, middleOffset: parseFloat(getComputedStyle(trace).strokeDashoffset),
      startError: Math.hypot(startPoint.x - start.cx.baseVal.value, startPoint.y - start.cy.baseVal.value),
      endError: Math.hypot(endPoint.x - end.cx.baseVal.value, endPoint.y - end.cy.baseVal.value),
      endOpacity: Number(getComputedStyle(end).opacity),
    };
  })()`);
  assert.equal(drawing.startOffset, 1);
  assert.equal(drawing.middleOffset, .5);
  assert.ok(drawing.startError < .1 && drawing.endError < .1);
  assert.equal(drawing.endOpacity, 0);
  await tab.send('Animation.setPlaybackRate', { playbackRate: 1 });
  await until('!document.querySelector(".amap-route-trace")');
  assert.ok(await tab.run(`(() => {
    const view = document.querySelector('.amap-trip');
    const route = view.querySelector('.amap-route');
    const { x, y, width, height } = route.getBBox();
    const zoom = Number(view.dataset.mapZoom);
    return zoom > 13 && zoom <= 13.35 && x >= 41 && y >= 30 &&
      x + width <= route.clientWidth - 41 && y + height <= route.clientHeight - 30;
  })()`));
  assert.ok(await tab.run('(() => { const view = document.querySelector(".amap-view"); const tile = view.querySelector("img"); ' +
    'return Number(new URL(tile.src).searchParams.get("z")) === Math.floor(Number(view.dataset.mapZoom)) + 1 ' +
    '&& tile.getBoundingClientRect().width > 0 && tile.getBoundingClientRect().width < 256 && !!view.querySelector(".amap-route"); })()'));
  assert.deepEqual(requests, []);

  await route('/location');
  await until('!!document.querySelector(".location-map .amap-view")');
  await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await route('/trips/demo-trip-0');
  await until('!!document.querySelector(\'.amap-route [aria-label="终点"]\')');
  assert.equal(await tab.run('!!document.querySelector(".amap-route-trace")'), false);
  await route('/charges/demo-charge-0');
  await until('!!document.querySelector(".record-station")');
  assert.equal(await tab.run('!!document.querySelector(".trip-map-cover")'), false);
  await tab.send('Emulation.setEmulatedMedia', { features: [] });

  await route('/amap'); await until('!!document.querySelector(".amap-key-form .btn.ghost")');
  await until('document.querySelector(' + JSON.stringify(toggle) + ')?.disabled === false');
  assert.equal(await tab.run('document.querySelector(' + JSON.stringify(toggle) + ').getAttribute("aria-checked")'), 'false');
  await tab.click(toggle);
  await until('document.querySelector(".amap-key-form [role=status]")?.textContent === "已保存到本机。"');
  assert.equal(await tab.run('!!document.querySelector("dialog[open]")'), false);
  await tab.send('Animation.setPlaybackRate', { playbackRate: 0 });
  await openSlowRecord('/trips/demo-trip-0', keyedMap);
  await until('document.querySelector(' + JSON.stringify(keyedMap) + ')?.style.visibility === "visible"');
  assert.deepEqual(requests, [goodKey]);
  assert.equal(await tab.run('document.querySelectorAll(' + JSON.stringify(publicTile) + ').length'), 0);
  assert.equal(await tab.run('!!document.querySelector(".amap-route")'), true);
  await expectAligned();
  const point = await tab.run('(() => { const area = document.querySelector(".amap-drag"); ' +
    'area.scrollIntoView({ block:"center" }); const box = area.getBoundingClientRect(); ' +
    'for (let y = box.y + 104; y < box.bottom; y += 20) { const x = box.x + 48; ' +
    'if (document.elementFromPoint(x, y) === area) return { x, y }; } throw Error("No unobstructed drag area"); })()');
  const imageLeft = () => tab.run('document.querySelector(' + JSON.stringify(keyedMap) + ').getBoundingClientRect().left');
  const previousLeft = await imageLeft();
  const touch = (type, offset) => tab.send('Input.dispatchTouchEvent', { type,
    touchPoints: offset === undefined ? [] : [{ x: point.x + offset, y: point.y }] });
  assert.equal(await tab.run('!!document.querySelector(".amap-route-trace")'), true);
  await touch('touchStart', 0);
  await until('!document.querySelector(".amap-route-trace")');
  await tab.send('Animation.setPlaybackRate', { playbackRate: 1 });
  await touch('touchMove', 24);
  await touch('touchEnd');
  await wait(450);
  assert.ok(Math.abs(await imageLeft() - previousLeft - 24) < 1);
  assert.deepEqual(requests, [goodKey]);
  await expectAligned();

  // Pan, pinch at the first finger, then hand off to that finger again,
  // all before the next paint. No pending frame may undo the final view.
  const handoff = await tab.run(`(async ({x,y}) => {
    const area = document.querySelector('.amap-drag');
    const pin = () => {
      const r = document.querySelector('.amap-route [aria-label="起点"]').getBoundingClientRect();
      return [r.left+r.width/2, r.top+r.height/2];
    };
    const move = (type, id, offset) => area.dispatchEvent(new PointerEvent('pointer'+type, {
      bubbles:true, pointerId:id, pointerType:'touch', button:0, clientX:x+offset, clientY:y,
    }));
    const before = pin();
    // Synthetic pointers have no OS capture target.
    area.setPointerCapture = () => {};
    try {
      move('down',41,0); move('move',41,6);
      move('down',42,126); move('move',42,132); move('up',42,132);
      move('move',41,0); move('up',41,0);
    } finally { delete area.setPointerCapture; }
    const frame = () => new Promise(requestAnimationFrame);
    await frame(); await frame();
    const released = pin();
    await frame(); await frame();
    return { before, released, settled:pin() };
  })(${JSON.stringify(point)})`);
  for (const [i, anchor] of [point.x, point.y].entries()) {
    const expected = anchor + (handoff.before[i] - anchor) * 1.05;
    assert.ok(Math.abs(handoff.released[i] - expected) < 1, JSON.stringify(handoff));
    assert.ok(Math.abs(handoff.settled[i] - handoff.released[i]) < .1, 'no rebound');
  }
  await expectAligned();

  await tab.click('[aria-label="地图设置"]');
  await tab.click('[aria-label="放大"]');
  await until(`(() => {
    const view = document.querySelector('.amap-trip');
    const image = view.querySelector('.amap-key-image[style*="visibility: visible"]');
    return image && Number(new URL(image.src).searchParams.get('zoom')) === Math.round(Number(view.dataset.mapZoom)) - 1;
  })()`);
  await expectAligned();
  for (let i = 0; i < 4 && await tab.run('document.querySelector(".amap-view").dataset.mapStyle') !== 'satellite'; i++) {
    await tab.click('[aria-label="切换底图"]');
  }
  await until('document.querySelector(".amap-view").dataset.mapStyle === "satellite"');
  assert.equal(await tab.run('!!document.querySelector(' + JSON.stringify(keyedMap) + ')'), false);
  assert.match(await tab.run('document.querySelector(' + JSON.stringify(publicTile) + ').src'), /webst/);

  await tab.click('[aria-label="切换底图"]');
  await tab.send('Animation.setPlaybackRate', { playbackRate: 0 });
  await openSlowRecord('/charges/demo-charge-0', keyedMap);
  await tab.send('Animation.setPlaybackRate', { playbackRate: 1 });
  await route('/amap'); await until('!!document.querySelector(".amap-key-form .btn.ghost")');
  await until('document.querySelector(' + JSON.stringify(toggle) + ')?.getAttribute("aria-checked") === "true"');
  await enterKey(invalidKey);
  await until('document.querySelector(".amap-key-form [role=status]")?.textContent === "已保存到本机。"');
  assert.equal(await tab.run('!!document.querySelector("dialog[open]")'), false);
  await route('/trips/demo-trip-0');
  for (let i = 0; i < 80 && !requests.includes(invalidKey); i++) await wait(100);
  await until('!document.querySelector(' + JSON.stringify(keyedMap) + ') && !!document.querySelector(' + JSON.stringify(publicTile) + ')');
  assert.equal(requests.filter(key => key === invalidKey).length, 1);
  await until('!!document.querySelector(".amap-trip .amap-route")');
  // After primary and backup tiles fail there must still be a usable static track.
  failTiles = true;
  await tab.send('Network.setCacheDisabled', { cacheDisabled: true });
  await route('/trips/demo-trip-1');
  await until('!!document.querySelector(".amap-trip .amap-grid img[data-failed]")');
  await until('!!document.querySelector(".amap-trip .amap-route")');
  assert.equal(await tab.run('!!document.querySelector(".amap-route-trace, .trip-map-cover")'), false);
  await route('/charges/demo-charge-0');
  await until('!!document.querySelector(".record-station") && !!document.querySelector(".amap-grid img[data-failed]")');
  assert.equal(await tab.run('!!document.querySelector(".trip-map-cover")'), false);
  failTiles = false;
  await tab.send('Network.setCacheDisabled', { cacheDisabled: false });

  await route('/amap'); await until('!!document.querySelector(".amap-key-form .btn.ghost")');
  await clickText('清除自填 Key');
  await clickText('取消');
  assert.equal(await tab.run('document.querySelector(".amap-key-form .key-status small")?.textContent'), '已配置');
  await clickText('清除自填 Key');
  await clickText('确认清除'); await until('document.querySelector(".amap-key-form .key-status small")?.textContent === "未配置"');
  await route('/amap'); await until('!!document.querySelector(".amap-settings .amap-key-form")');
  await until('document.querySelector(' + JSON.stringify(toggle) + ')?.disabled === true');
  assert.equal(await tab.run('document.querySelector(' + JSON.stringify(toggle) + ').getAttribute("aria-checked")'), 'false');
  await tab.send('Page.addScriptToEvaluateOnNewDocument', {source: '(' + nativeMapFixture.toString() + ')()'});
  await tab.run('localStorage.setItem("leapmore.recordDefaultExpanded.trips","true"); localStorage.setItem("leapmore.recordPeriod", JSON.stringify("all"))');
  await tab.navigate(app + '?map-platform=ios#/amap');
  await until('document.querySelector("[aria-label=使用高德地图]")?.getAttribute("aria-checked") === "false"');
  await route('/home');
  await until('!!document.querySelector(".home-map-link .apple-map-image")?.naturalWidth');
  assert.equal(await tab.run('!!document.querySelector(".home-map-link [data-map-pattern]")'), false);
  assert.equal(await tab.run('nativeMapCalls.some(request => request.minimal)'), false);
  assert.doesNotMatch(await tab.run('getComputedStyle(document.querySelector(".home-map-link .amap-tiles")).filter'), /home-map-pattern/);
  await tab.run('window.homeSnapshot = document.querySelector(".home-map-link .apple-map-image"); void 0');
  await route('/mine');
  await until('!!document.querySelector(".mine-page")');
  await route('/records');
  await until('!!document.querySelector(".record-view-toggle")');
  await route('/records-source');
  await until('!!document.querySelector(".records-source")');
  await route('/records');
  await until('!!document.querySelector(".record-view-toggle")');
  await route('/home');
  await until('!!document.querySelector(".vehicle-surfaces[data-view=home]")');
  assert.ok(await tab.run('homeSnapshot === document.querySelector(".home-map-link .apple-map-image")'));
  await tab.run('document.documentElement.style.setProperty("--safe-bottom", "34px")');
  await tab.click('.home-map-link');
  await until('!!document.querySelector(".location-map .apple-map-image")?.naturalWidth');
  assert.equal(await tab.run('!!document.querySelector(".location-map [data-map-pattern]")'), false);
  assert.equal(await tab.run('!!document.querySelector(".location-map .amap-key-image")'), false);
  assert.ok(await tab.run(`(() => {
    const pin = document.querySelector('.location-map .amap-car').getBoundingClientRect();
    const frame = document.querySelector('.location-map .apple-map-image').getBoundingClientRect();
    const area = document.querySelector('.location-window').getBoundingClientRect();
    return Math.abs(pin.left + pin.width / 2 - frame.left - frame.width / 2) < 1 &&
      Math.abs(pin.top + pin.height / 2 - area.top - area.height / 2) < 1 &&
      frame.top <= area.top && frame.bottom >= area.bottom;
  })()`));
  await until('!document.querySelector(".swipe-back-snapshot")');
  const originalCard = await tab.run(`(() => {
    const card = document.querySelector('.location-card');
    card.scrollTop = 42;
    return [card.getBoundingClientRect().top, card.getBoundingClientRect().bottom, card.scrollTop];
  })()`);
  await tab.click('.location-bar [data-page-back]');
  await until('!!document.querySelector(".page-leaving .location-card")');
  assert.deepEqual(await tab.run(`(() => {
    const card = document.querySelector('.page-leaving .location-card');
    return [card.getBoundingClientRect().top, card.getBoundingClientRect().bottom, card.scrollTop];
  })()`), originalCard, '返回时位置卡片应保持纵向坐标和内部滚动位置');
  await until('!document.querySelector(".swipe-back-snapshot")');
  await tab.click('.climate-link');
  await until('!!document.querySelector(".climate-deck") && !document.querySelector(".swipe-back-snapshot")');
  for (const height of [667, 874, 760]) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 375, height, deviceScaleFactor: 3, mobile: true });
    await until('window.innerHeight === ' + height);
    assert.ok(await tab.run(`(() => {
      const view = document.querySelector('.app-screen > .app-view');
      const deck = document.querySelector('.climate-deck');
      view.scrollTop = view.scrollHeight;
      return Math.abs(deck.getBoundingClientRect().bottom - view.getBoundingClientRect().bottom) <= 1 &&
        parseFloat(getComputedStyle(deck).paddingBottom) >= 34;
    })()`), '空调控制面板应覆盖到屏幕底部并为手势留出安全区，屏高 ' + height);
  }
  await tab.run('document.documentElement.style.removeProperty("--safe-bottom"); window.pauseMapKit = true');
  await route('/charges/demo-charge-0');
  await until('typeof window.finishMapKit === "function"');
  assert.ok(await tab.run('!!document.querySelector(".trip-map-cover") && !document.querySelector(".record-station")'));
  await tab.run('window.finishMapKit(); delete window.finishMapKit');
  await until('!!document.querySelector(".apple-map-image")?.naturalWidth && !!document.querySelector(".record-station")');
  await route('/trips/demo-trip-0');
  await until('typeof window.finishMapKit === "function"');
  assert.equal(await tab.run('!!document.querySelector(".amap-route")'), false);
  await tab.run('window.pauseMapKit = false; window.finishMapKit()');
  await until('!!document.querySelector(".amap-trip .apple-map-image")?.naturalWidth');
  await until('!!document.querySelector(".amap-route")');
  await tab.run('window.failMapKit = true');
  await route('/trips/demo-trip-1');
  await until('!!document.querySelector(".apple-map-error") && !!document.querySelector(".amap-route")');
  assert.equal(await tab.run('!!document.querySelector(".amap-route-trace, .trip-map-cover")'), false);
  await tab.run('window.failMapKit = false');
  await checkMapSizes(true);
  await checkRecordMaps();
  await route('/amap');
  await until('!!document.querySelector("[aria-label=使用高德地图]:not(:disabled)")');
  await tab.click('[aria-label=使用高德地图]');
  await tab.click('[aria-label=高德底图配色] button:first-child');
  await until('document.querySelector(".amap-key-form [role=status]")?.textContent === "已保存到本机。"');
  await route('/location');
  await until('!!document.querySelector(".location-map .amap-key-image")?.naturalWidth');
  assert.equal(await tab.run('!!document.querySelector(".location-map .apple-map-image")'), false);
  assert.equal(await tab.run('!!document.querySelector(".location-map .amap-paper")'), false);
  await checkMapSizes(false);
  await route('/home');
  await until('!!document.querySelector(".home-mini-map .amap-key-image")?.naturalWidth');
  assert.doesNotMatch(await tab.run('getComputedStyle(document.querySelector(".home-map-link .amap-tiles")).filter'), /home-map-pattern/);
  await tab.run('localStorage.removeItem("leapmore.recordDefaultExpanded.trips"); localStorage.removeItem("leapmore.recordListViews"); localStorage.removeItem("leapmore.recordPeriod")');
  await tab.run('sessionStorage.setItem("map-platform", "android"); localStorage.setItem("leapmore.amapUseKeyForMap", "false")');
  await tab.navigate(app + '?map-platform=android#/location');
  await until('document.documentElement.dataset.platform === "android" && !!document.querySelector(".location-map .amap-key-image")?.naturalWidth');
  assert.equal(await tab.run('!!document.querySelector(".location-map [data-map-pattern]")'), false);
  await route('/home');
  await until('!!document.querySelector(".home-mini-map [data-map-pattern] .amap-key-image")?.naturalWidth');
  assert.match(await tab.run('getComputedStyle(document.querySelector(".home-map-link .amap-tiles")).filter'), /home-map-pattern/);
  const beforeReopen = requests.length;
  await tab.run('window.savedFullMap = document.querySelector(".location-map .amap-key-image"); window.savedMiniMap = document.querySelector(".home-mini-map .amap-key-image"); void 0');
  await route('/location');
  await until('!!document.querySelector(".location-page:not([hidden]) .location-map .amap-key-image")?.naturalWidth');
  assert.ok(await tab.run('window.savedFullMap === document.querySelector(".location-map .amap-key-image")'));
  await route('/home');
  await until('!!document.querySelector(".vehicle-surfaces[data-view=home]")');
  assert.ok(await tab.run('window.savedMiniMap === document.querySelector(".home-mini-map .amap-key-image")'));
  await wait(480);
  assert.equal(requests.length, beforeReopen, '在首页和车辆位置之间往返不应重新请求底图');
  const beforeTabs = requests.length;
  await tab.run('window.savedMiniMap = document.querySelector(".home-mini-map .amap-key-image"); void 0');
  await route('/mine');
  await until('!!document.querySelector(".vehicle-surfaces[hidden]")');
  await route('/home');
  await until('!!document.querySelector(".vehicle-surfaces[data-view=home]")');
  assert.ok(await tab.run('window.savedMiniMap === document.querySelector(".home-mini-map .amap-key-image")'));
  await wait(480);
  assert.equal(requests.length, beforeTabs, '切回车辆页不应重复请求同一张高德底图');
  await route('/amap');
  await until('document.querySelector(".amap-key-form .key-status small")?.textContent === "已配置"');
  assert.equal(await tab.run('document.querySelectorAll(".amap-key-form [role=switch]").length'), 0);
  assert.equal(await tab.run('document.querySelector("[aria-label=高德底图配色] button:first-child").ariaPressed'), 'true');
  assert.equal(await tab.run('getComputedStyle(document.querySelector(".amap-example .amap-tiles")).filter'), 'none');
  await tab.click('[aria-label=高德底图配色] button:last-child');
  await until('getComputedStyle(document.querySelector(".amap-example .amap-tiles")).filter.includes("amap-paper-light")');
  await until('localStorage.getItem("leapmore.amapPalette") === JSON.stringify("soft")');
  await route('/home');
  await until('!!document.querySelector(".home-mini-map .amap-paper .amap-key-image")');
  await until('!!document.querySelector(".home-mini-map .amap-paper .amap-key-image")?.naturalWidth');
  assert.match(await tab.run('getComputedStyle(document.querySelector(".home-mini-map .amap-paper")).filter'), /amap-paper-(light|dark)/);
  assert.deepEqual(mockErrors, []);
  assert.deepEqual(tab.errors, []);
  console.log('高分屏公共瓦片、授权 Key 开关、高清底图轨迹对齐、卫星模式、无效 Key 回退、iOS 切换 Apple 地图与高德及 Android 自动选用已存 Key 通过。');
} finally {
  await tab.close();
}
