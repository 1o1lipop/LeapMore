// Local demo only. Exercise the physical touch path, including cancellation.
import assert from 'node:assert/strict';
import { browser, wait } from './cdp.mjs';
import { capture, input, pressButton, shows, until } from './backend-integration.mjs';

const origin = new URL(process.env.LEAPMORE_DEMO_ORIGIN ?? 'http://127.0.0.1:5175/').origin;
assert.equal(new URL(origin).hostname, '127.0.0.1');
const b = await browser('about:blank', 393, 852);
const press = label => pressButton(b, label);
async function home() {
  await b.run('location.hash="/home"');
  await until(b, '!!document.querySelector(".home button[data-pull-refresh]:enabled")', 'home');
  await wait(260);
}
async function drag(points, cancel = false) {
  for (const [i, [x, y]] of points.entries()) {
    await b.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x, y }] });
    await wait(28);
  }
  await b.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
  await wait(100);
  assert.equal(await b.run('!!document.querySelector("[data-pull]")'), false);
}
async function layout(reev) {
  for (const [width, height] of [[320, 568], [375, 667], [393, 852], [430, 932]]) {
    await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    await wait(150);
    const check = await b.run(`(() => {
      const get = s => document.querySelector(s);
      const box = s => get(s).getBoundingClientRect();
      const name = box('.name-btn');
      const range = box('.home-range'), soc = box('.soc-line'), battery = box('.home-battery');
      const info = box('.hero-status-row .sub'), fuel = get('.fuel-line')?.getBoundingClientRect();
      const baseline = document.createElement('span');
      baseline.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
      get('.energy-val i').append(baseline);
      const bottom = baseline.getBoundingClientRect().bottom;
      baseline.remove();
      return {
        sameLeft: Math.abs(name.left - range.left) < 2,
        rows: name.bottom <= range.top && range.bottom <= info.top && info.height <= 20,
        centered: Math.abs((info.left + info.right) / 2 - innerWidth / 2) < 2,
        heroTire: !get('.hero-tire'),
        tireTile: (() => { const tile = box('.tire-entry'), cards = box('.home-cards .grid2'); return tile.width >= 44 && tile.height >= 44 && tile.top >= cards.bottom - 1; })(),
        hit: get('.name-btn').contains(document.elementFromPoint(name.left + 8,name.bottom - 1)),
        aligned: soc.top >= range.top && soc.bottom <= range.bottom && range.right <= innerWidth - 10,
        baseline: battery.top >= bottom - 2 && battery.bottom <= range.bottom && (!fuel || fuel.top >= soc.bottom - 2),
        compact: battery.width >= 50 && battery.width <= 80 && battery.height <= 10 &&
          parseFloat(getComputedStyle(get('.soc-line > span:last-child')).fontSize) <= 15,
        fuel: !fuel ? false : fuel.top >= soc.bottom - 2 && fuel.bottom <= range.bottom && !!get('.fuel-line svg'),
        singleLock: !get('.lock-state').closest('button,a') && get('.hero-actions button[aria-label*="车门"]') !== null,
        compactActions: (() => { const c = box('.hero-actions .act .circ'), l = box('.hero-actions .act-label'); return c.width <= 54 && c.height <= 54 && c.width >= 44 && l.height <= 18; })(),
        compactCards: (() => { const c = box('.home-cards .climate'), m = box('.home-cards .map-card'); return Math.abs(c.width - m.width) < .5 && c.height <= c.width * .94 && m.height <= m.width * .94 && box('.home-cards .temp-main').bottom < box('.home-cards .climate .tile-actions').top && box('.home-cards .home-map-title').bottom < box('.home-cards .map-card .tile-actions').top; })(),
        carAnchor: (() => { const s = box('.home-model-slot'), st = box('.hero-status-row .sub'), lift = innerWidth * .23; return Math.abs(s.bottom - lift - (st.top - 12)) < 1.5; })(),
        sceneBlend: (() => {
          const model = get('.home-model'), probe = document.createElement('div');
          probe.className = 'model-orbit home-model-orbit'; model.append(probe);
          const frame = document.createElement('iframe'); model.append(frame);
          const ok = getComputedStyle(model).getPropertyValue('--car-foot').trim() !== '' &&
            probe.getBoundingClientRect().height > 100 &&
            /linear-gradient/.test(getComputedStyle(frame).maskImage);
          probe.remove(); frame.remove(); return ok;
        })(),
        clean: !get('.hero-refresh,.prototype-toggle,.backend-times,.name-btn svg,.map-top,.map-time,.climate-link .tile-title svg'),
        pair: Math.abs(box('.charge-pool.entry').width - box('.control-entry').width) < .5 &&
          Math.abs(box('.charge-pool.entry').width - box('.tire-entry').width) < .5 &&
          box('.charge-pool.entry').height >= 44 && box('.charge-pool.entry').height <= 90
      };
    })()`);
    for (const [key, ok] of Object.entries(check)) assert.equal(ok, key === 'fuel' ? reev : true, width + 'px ' + key);
    if (width === 393 || width === 320) await capture(b, 'home-' + (reev ? 'reev' : 'bev') + '-' + width);
  }
}

try {
  await b.send('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage,indexeddb' });
  await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await b.send('Page.bringToFront');
  await b.navigate(origin + '/');
  for (const label of ['我知道了', '使用演示账号', '进入车辆']) await press(label);
  await home();
  await layout(false);
  await b.run(`window.testsPulled = 0; document.addEventListener('click', event => {
    if (event.target.matches('.home [data-pull-refresh]')) window.testsPulled++;
  })`);
  await drag([[260, 80], [260, 110], [260, 128]]);
  await drag([[260, 80], [260, 140], [260, 198]], true);
  await drag([[260, 80], [260, 142], [260, 190], [260, 110]]);
  await drag([[260, 80], [194, 86], [120, 92]]);
  assert.equal(await b.run('window.testsPulled'), 0);
  // A deliberate horizontal gesture may switch tabs. Start the next pull on the vehicle tab.
  await home();
  await b.run('document.querySelector(".app-view").scrollTop=0');
  await drag([[260, 80], [260, 115], [260, 180], [260, 205]]);
  assert.equal(await b.run('window.testsPulled'), 1);
  await shows(b, '演示车况已更新');
  await b.send('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'dark' },
  ] });
  await drag([[260, 80], [260, 120], [260, 200]]);
  assert.equal(await b.run('window.testsPulled'), 2);
  assert.equal(await b.run('location.hash'), '#/home');
  await b.click('.name-btn');
  await b.click('button.fleet-option');
  await input(b, '.fleet-rename input', '车名车名车名车名车名车名');
  await press('保存昵称');
  await b.run('location.hash="/mine"');
  await press('演示情景');
  for (const [control, value] of [['能源类型', 'reev'], ['充电情景', 'done']]) {
    await b.click('[aria-label=' + control + ']');
    await b.click('dialog[open] [data-value=' + value + ']');
  }
  await home();
  await until(b, '!!document.querySelector(".fuel-line")', 'fuel');
  assert.match(await b.run('document.querySelector(".home-range").textContent'), /续航\d{4}km电量\d+%油量38%/);
  await layout(true);
  await b.click('.home-range');
  await shows(b, '燃油续航');
  await shows(b, '纯电续航');
  assert.match(await b.run('document.querySelector(".uc-metrics").textContent'), /燃油续航420\s*km/);
  assert.deepEqual(b.errors, []);
  console.log('PASS home BEV/REEV layout in 4 sizes, four-digit range, bar, compact battery, lock, cards and touch refresh');
} finally {
  await b.close();
}
