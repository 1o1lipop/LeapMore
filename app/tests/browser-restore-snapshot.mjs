// Verify the first-frame restore cover used when an iOS WebView reloads after suspension.
import assert from 'node:assert/strict';
import { browser, wait } from './cdp.mjs';
import { until } from './backend-integration.mjs';

const app = new URL(process.env.LEAPMORE_DEMO_ORIGIN ?? 'http://127.0.0.1:5175/');
assert.equal(app.hostname, '127.0.0.1');
const SNAP = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAEAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDPooorxj9FP//Z';
const tab = await browser('about:blank', 390, 844);
const { run, send, reload } = tab;
const KEY = 'leapmore.restoreSnapshot';

const seed = async (theme, snapshot) => {
  await run(`(() => {
    localStorage.setItem('leapmore.theme', ${JSON.stringify(JSON.stringify(theme))});
    const value = ${JSON.stringify(snapshot ? JSON.stringify(snapshot) : 'null')};
    localStorage.setItem(${JSON.stringify(KEY)}, value);
    localStorage.setItem(${JSON.stringify(KEY + '.dark')}, value);
    localStorage.setItem(${JSON.stringify(KEY + '.light')}, value);
  })()`);
};
const cover = () => run(`(() => {
  const node = document.querySelector('#restore-cover');
  return node ? { opacity: getComputedStyle(node).opacity, bg: node.style.backgroundImage, z: getComputedStyle(node).zIndex } : null;
})()`);

try {
  await send('Storage.clearDataForOrigin', { origin: app.origin, storageTypes: 'local_storage,indexeddb' });
  await tab.navigate(app.href);
  await until(tab, "document.body.innerText.includes('使用演示账号') || document.body.innerText.includes('欢迎回来')");
  if ((await run('document.body.innerText')).includes('欢迎使用 LeapMore')) {
    await run(`[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='我知道了')?.click()`);
    await wait(150);
  }
  if (await run("localStorage.getItem('leapmore.mode')") !== '"demo"') {
    await run("location.hash='#/login'");
    await until(tab, "document.body.innerText.includes('使用演示账号')");
    await run(`[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='使用演示账号')?.click()`);
    await wait(150);
    await run(`[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='进入车辆')?.click()`);
    await wait(200);
  }
  await run("location.hash='#/climate'");
  await until(tab, '!!document.querySelector(".climate-deck")');

  let cold = 0;
  for (const theme of ['dark', 'light']) {
    for (const [kind, load] of [
      ['reload', reload],
      ['cold-start', () => tab.navigate(app.href + `?cold=${++cold}#/climate`)],
    ]) {
      await seed(theme, { image: SNAP, route: '/climate', dark: theme === 'dark', at: Date.now() });
      await load();
      const shown = await cover();
      assert.ok(shown, `${theme} 主题 ${kind} 首帧应显示恢复快照`);
      assert.ok(shown.bg.includes('data:image/jpeg;base64,'), `${theme} ${kind} 快照背景应生效`);
      assert.equal(shown.z, '2147483647');
      await until(tab, '!document.querySelector("#restore-cover")');
      await until(tab, '!!document.querySelector(".climate-deck")');
      console.log(`PASS ${theme} ${kind} cover shown then dismissed on /climate`);
    }
  }

  await run(`localStorage.removeItem('leapmore.restoreSnapshot.dark')`);
  await seed('dark', { image: SNAP, route: '/climate', dark: false, at: Date.now() });
  await run(`localStorage.removeItem('leapmore.restoreSnapshot.dark')`);
  await reload();
  assert.ok(await cover(), '深色主题无专属快照时应回退旧 key 仍显示，避免闪黑');
  await until(tab, '!document.querySelector("#restore-cover")');
  await until(tab, '!!document.querySelector(".climate-deck")');

  await seed('dark', { image: SNAP, route: '/climate', dark: true, at: Date.now() - 12 * 3600_000 });
  await reload();
  assert.ok(await cover(), '隔夜挂起后快照仍应显示，避免闪白');
  await until(tab, '!document.querySelector("#restore-cover")');
  await until(tab, '!!document.querySelector(".climate-deck")');

  await seed('dark', { image: SNAP, route: '/climate', dark: true, at: Date.now() - 31 * 24 * 3600_000 });
  await reload();
  assert.equal(await cover(), null, '过期快照不应显示');
  await until(tab, '!!document.querySelector(".climate-deck")');

  await seed('dark', { image: SNAP, route: '/climate', dark: true, at: Date.now() });
  await tab.navigate(app.href + '?widget-control=1#/climate');
  await reload();
  assert.equal(await cover(), null, '小组件控制窗口不应显示恢复快照');
  console.log('PASS theme mismatch / overnight / expired / widget-control guards');
} finally {
  await tab.close();
}
