import assert from 'node:assert/strict';
import { browser, wait } from './cdp.mjs';

// Only the local demo is used. Never press a send button.
const url = process.env.LEAPMORE_DEMO_ORIGIN ?? 'http://127.0.0.1:5175/';
const b = await browser('about:blank', 320, 568);
const touch = (type, point) => b.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
async function until(test) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await b.run(test)) return;
    await wait(75);
  }
  assert.fail(test);
}
const center = selector => b.run(`(() => {
  const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`);
try {
  await b.send('Storage.clearDataForOrigin', { origin: new URL(url).origin, storageTypes: 'local_storage,indexeddb' });
  await b.navigate(new URL('#/login', url).href);
  await until('!!document.querySelector("#login-phone")');
  await b.run("document.documentElement.style.setProperty('--safe-top','29px');document.documentElement.style.setProperty('--safe-bottom','20px')");
  const unreachable = [];
  for (const [width, height] of [[320,568],[360,704],[390,844],[430,932]]) {
    await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    const invalid = await b.run(`[...document.querySelectorAll('.login button,.login a,.login input')].flatMap(el => {
      const r = el.getBoundingClientRect();
      if (r.left >= 0 && r.right <= innerWidth + 1 && r.width >= 44 && r.height >= 44 && r.top >= 0 && r.bottom <= innerHeight) return [];
      return [{ control: el.id || el.textContent.trim(), width: r.width, height: r.height, top: r.top, bottom: r.bottom }];
    })`);
    if (invalid.length) unreachable.push({ width, height, invalid });
  }
  assert.deepEqual(unreachable, [], '登录控件应完整显示，触控区至少 44 × 44');
  await b.click('[aria-label="同意条款"]');
  assert.equal(await b.run('document.querySelector(".chk").ariaChecked'), 'true');
  await b.click('.consent .link');
  await until('!!document.querySelector(".welcome-sheet")');
  await b.click('.welcome-sheet .btn');
  await b.run(`[...document.querySelectorAll('.login-alternatives button')].find(button => button.textContent.trim() === '使用演示账号').click()`);
  await until('!!document.querySelector(".vcard")');
  await b.run('[...document.querySelectorAll(".vcard")].find(node => node.textContent.includes("C16")).click()');
  await b.run('[...document.querySelectorAll("button")].find(node => node.textContent === "进入车辆").click()');
  await until('!!document.querySelector(".home [aria-label=座椅与加热]")');
  await b.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
  await b.click('.home [aria-label=座椅与加热]');
  await until('document.querySelector(".comfort-sheet")?.getAnimations().every(a => a.playState === "finished")');
  const row = '.comfort-sheet [aria-label=主驾座椅通风]';
  const start = await center(row);
  assert.ok(await b.run(`[...document.querySelectorAll(".comfort-grid button")].every(btn => btn.offsetWidth >= 100 && btn.offsetHeight >= 60)`));
  await b.click(row);
  await until('!!document.querySelector(".comfort-footer button")');
  assert.deepEqual(await center(row), start, '选择档位后保持手指下方的目标不动');
  const footer = await center('.comfort-footer button');
  await touch('touchStart', start);
  for (const dy of [16,35,76,115]) {
    await touch('touchMove', { x:start.x, y:start.y - dy });
    await wait(30);
  }
  await touch('touchEnd');
  await until('document.querySelector(".comfort-grid").scrollTop > 15');
  assert.deepEqual(await center('.comfort-footer button'), footer);
  assert.equal(await b.run('document.querySelectorAll("dialog[open]").length'), 1);
  assert.equal(await b.run('document.querySelector(".comfort-grid [data-pending]").dataset.level'), '1');
  const handle = await center('.comfort-sheet .sheet-swipe-handle');
  const top = await b.run('document.querySelector(".comfort-sheet").getBoundingClientRect().top');
  await touch('touchStart', handle);
  for (const dy of [27, 104, 48]) {
    await touch('touchMove', { x:handle.x, y:handle.y + dy });
    await until(`Math.abs(document.querySelector(".comfort-sheet").getBoundingClientRect().top - ${top + dy}) < 1`);
  }
  await touch('touchCancel');
  await until('document.querySelector(".comfort-sheet")?.style.translate === ""');
  assert.deepEqual(await center('.comfort-sheet .sheet-swipe-handle'), handle);
  // Long press on seat/steering controls must pin the surrounding UI: no
  // page pull, no sheet drag and no scroll while the level bubble is open.
  const holdAndDrag = async (selector, dy, check) => {
    assert.equal(await b.run('!!document.querySelector("html[data-gesture-lock]")'), false);
    const point = await b.run(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    const before = await b.run(check);
    await touch('touchStart', point);
    for (let i = 0; i < 10 && !await b.run('!!document.querySelector(".fan-bubble .fan-progress-hit")'); i++) await wait(70);
    assert.ok(await b.run('!!document.querySelector(".fan-bubble .fan-progress-hit")'), '长按应打开档位气泡');
    for (const step of [10, 30, dy, dy - 20]) {
      await touch('touchMove', { x: point.x, y: point.y + step });
      await wait(30);
    }
    const during = await b.run(check);
    await touch('touchEnd');
    assert.deepEqual(during, before, '长按拖动时界面应保持固定');
    assert.ok(await b.run('!!document.querySelector(".fan-bubble")'), '气泡不应被拖动关闭');
    await b.run('document.querySelector(".fan-bubble .fan-sheet-end:last-child").click()');
    await until('!document.querySelector(".fan-bubble")');
    assert.equal(await b.run('!!document.querySelector("html[data-gesture-lock]")'), false);
  };
  const pageCheck = `[document.querySelector('.app-scroll-content').style.getPropertyValue('--page-pull'), ` +
    `document.querySelector('.climate-cabin')?.getBoundingClientRect().top, document.querySelector('.app-scroll-content').scrollTop]`;
  const sheetCheck = `[document.querySelector('.comfort-sheet').getBoundingClientRect().top, document.querySelector('.comfort-grid').scrollTop]`;
  await holdAndDrag('.comfort-sheet [aria-label=主驾座椅加热]', 60, sheetCheck);
  await holdAndDrag('.comfort-sheet [aria-label=方向盘加热]', -60, sheetCheck);
  await b.run(`document.querySelector('dialog[open] [aria-label="关闭"]')?.click()`);
  await until('!document.querySelector("dialog[open]")');
  await b.navigate(new URL('#/climate', url).href);
  await until('!!document.querySelector(".climate-cabin [aria-label=主驾座椅通风]")');
  await holdAndDrag('.climate-cabin [aria-label=主驾座椅通风]', 60, pageCheck);
  await holdAndDrag('.climate-cabin .cabin-switch[data-place=steering]', -60, pageCheck);
  assert.deepEqual(b.errors, []);
  console.log('登录页四种尺寸、协议入口、三排座椅滚动、切档、底部操作区、手柄反向拖动及座舱长按固定通过。');
} finally {
  await b.close();
}
