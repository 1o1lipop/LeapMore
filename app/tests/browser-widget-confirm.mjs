import { dragPreview, expectPreview, swipeWidget } from './widget-preview.mjs';
import assert from 'node:assert/strict';
import { browser, wait } from './cdp.mjs';

const origin = process.env.LEAPMORE_DEMO_ORIGIN ?? 'http://127.0.0.1:5175/';

function installBridge(platform) {
  if (platform === 'ios') window.webkit = { messageHandlers: { bridge: {} } };
  else if (platform === 'android') window.androidBridge = {};
  else window.CapacitorCustomPlatform = { name: platform };
  localStorage.setItem('leapmore.mode', JSON.stringify('demo'));
  localStorage.setItem('leapmore.activeVehicle', JSON.stringify('demo-c10'));
  // Start each fixture tab with a legacy installation. Reloads in that tab
  // must retain any newer per-size choices written by the test.
  if (!sessionStorage.getItem('widget-layout-fixture')) {
    sessionStorage.setItem('widget-layout-fixture', '1');
    // Another test on this origin can leave the application in a fixed theme.
    localStorage.removeItem('leapmore.theme');
    localStorage.removeItem('leapmore.widget.layouts');
    localStorage.setItem('leapmore.widget.upperScale', '1.1');
  }
  let pending = { action: 'find' };
  window.widgetPress = request => { pending = request; };
  const plugins = {
    App: ['getLaunchUrl', 'getInfo', 'addListener'],
    LeapWidget: ['preview', 'hasLargeWidget', 'update', 'clear', 'take', 'takeDemo', 'publishQuick'],
    LeapVault: ['get'],
  };
  window.Capacitor = {
    PluginHeaders: Object.entries(plugins).map(([name, methods]) => ({
      name, methods: methods.map(name => ({ name, rtype: 'promise' })),
    })),
    nativeCallback: () => 'fixture',
    nativePromise: async (plugin, op, options) => {
      if (plugin === 'LeapWidget' && op === 'preview') {
        const { size, columns, width, height } = options;
        window.previews ??= {};
        window.previews[size] = { columns, layout: options.summary.layouts[size], theme: options.summary.colorScheme };
        return { width, height, actual: false, image: document.createElement('canvas').toDataURL() };
      }
      if (plugin === 'LeapWidget' && op === 'update') {
        window.publishedLayouts = options.summary.layouts;
        window.publishedTheme = options.summary.colorScheme;
      }
      if (plugin === 'LeapWidget' && op === 'take') {
        const result = pending;
        pending = {};
        return result;
      }
      if (op === 'takeDemo') {
        const effects = sessionStorage.getItem('widget-test-effects') ?? '[]';
        sessionStorage.removeItem('widget-test-effects');
        return { effects };
      }
      return {};
    },
  };
}

async function confirmTitle(page, title) {
  const expected = 'document.querySelector(".confirm-sheet")?.textContent.includes(' + JSON.stringify(title) + ')';
  for (let i = 0; i < 80; i++) {
    if (await page.run(expected)) return;
    await wait(100);
  }
  assert.fail('未显示确认框 ' + title);
}
async function shown(page, selector) {
  for (let i = 0; i < 80; i++) {
    if (await page.run(`!!document.querySelector(${JSON.stringify(selector)})`)) return;
    await wait(75);
  }
  assert.fail('未找到 ' + selector);
}
const cancel = page => page.run('[...document.querySelectorAll(".confirm-sheet button")].find(b => b.textContent === "取消").click()');

for (const platform of ['ios', 'openharmony', 'android']) {
  const page = await browser('about:blank', 390, 844);
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + installBridge + ')(' + JSON.stringify(platform) + ')' });
    await page.navigate(origin);
    for (let i = 0; i < 80 && !await page.run('!!window.publishedTheme'); i++) await wait(75);
    const resolved = await page.run('document.documentElement.dataset.theme');
    assert.ok(['light', 'dark'].includes(resolved));
    assert.equal(await page.run('window.publishedTheme'), platform === 'android' ? resolved : 'system');
    if (platform === 'android') {
      await page.navigate(new URL('#/widgets', origin).href);
      await shown(page, '.widget-columns button:last-child');
      await shown(page, '.widget-page a[href$="/widgets/guide"]');
      await page.click('.widget-columns button:last-child');
      assert.equal(await page.run('document.querySelector(".widget-picker")'), null);
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await expectPreview(page, 'medium');
      await dragPreview(page, .04);
      await expectPreview(page, 'medium');
      await dragPreview(page, -.58, 0, true);
      await expectPreview(page, 'medium');
      await dragPreview(page, .02, -.23);
      await expectPreview(page, 'medium');
      const editorOffset = () => page.run('document.querySelector(".widget-editor").getBoundingClientRect().top - document.querySelector(".widget-desktop").getBoundingClientRect().top');
      const initialOffset = await editorOffset();
      for (const size of ['medium', 'large', 'small']) {
        await swipeWidget(page, size);
        assert.equal(await editorOffset(), initialOffset, '切换尺寸时设置区应保持原位');
        const columns = size === 'small' ? 2 : 5;
        const preview = 'window.previews?.' + size;
        for (let i = 0; i < 50 && !await page.run(preview + '?.columns === ' + columns); i++) await wait(60);
        assert.equal(await page.run(preview + '.columns'), columns);
        assert.equal(await page.run('!!document.querySelector(".widget-pin")'), false);
        assert.equal(await page.run('!!document.querySelector(".widget-vehicle svg")'), false);
        assert.equal(await page.run(preview + '.layout.upperScale'), 1.1);
        assert.equal(await page.run('document.querySelector(".widget-fields-fold").open'), size !== 'medium');
        const all = ['tires', 'doors', 'temperature', 'mileage'];
        assert.deepEqual(await page.run(preview + '.layout.fields'), size === 'large' ? all : []);
        const visible = () => page.run('Array.from(document.querySelectorAll(".widget-field [aria-checked=true]"), el=>el.parentElement.dataset.field)');
        if (size === 'medium') await page.click('.widget-fields-fold > summary');
        assert.equal(await page.run('document.querySelectorAll(".widget-field").length'), 4);
        if (size === 'large') {
          await page.click('[data-field=doors] [role=checkbox]');
          await page.click('[data-field=temperature] .widget-grip');
          await page.click('[aria-label=上移车温]');
          const fields = ['temperature', 'tires', 'mileage'];
          assert.deepEqual(await visible(), fields);
          await page.click('.widget-scale-fold > summary');
          assert.equal(await page.run('document.querySelector(".widget-fields")'), null);
          for (const [label, value] of [['上下比例', 73], ['按钮缩放', 125]]) {
            await page.run(`(() => {
              const input = document.querySelector('.widget-scale input[aria-label="${label}"]');
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${value});
              input.dispatchEvent(new Event('input', { bubbles: true }));
            })()`);
          }
          for (let i = 0; i < 50 && !await page.run('window.publishedLayouts?.large.buttonScale === 1.25'); i++) await wait(50);
          const adjusted = { upperScale: 1.1, upperRatio: 73, buttonScale: 1.25, fields };
          assert.deepEqual(await page.run(preview + '.layout'), adjusted);
          assert.deepEqual(await page.run('window.publishedLayouts.large'), adjusted);
          assert.deepEqual(await page.run('JSON.parse(localStorage.getItem("leapmore.widget.layouts")).large'), adjusted);
          assert.equal(await page.run('window.publishedLayouts.medium.buttonScale'), 1);
          assert.deepEqual(await page.run('window.publishedLayouts.medium.fields'), ['doors', 'temperature']);
          await page.click('.widget-scale .link');
          assert.deepEqual(await page.run('JSON.parse(localStorage.getItem("leapmore.widget.layouts")).large'),
            { upperScale: 1, upperRatio: 79, buttonScale: 1, fields });
          await page.click('.widget-fields-fold > summary');
          for (const key of fields) await page.click('[data-field=' + key + '] [role=checkbox]');
          assert.deepEqual(await visible(), []);
          assert.deepEqual(await page.run('JSON.parse(localStorage.getItem("leapmore.widget.layouts")).large.fields'), []);
          await page.click('.widget-editor details[open] .link');
          assert.deepEqual(await visible(), all);
        } else {
          for (const key of ['doors', 'temperature']) await page.click('[data-field=' + key + '] [role=checkbox]');
          assert.deepEqual(await visible(), ['doors', 'temperature']);
          if (size === 'small') {
            await page.click('.widget-editor details[open] .link');
            assert.deepEqual(await visible(), []);
          }
        }
      }
      // The same preview can be paged with the accessible size control.
      await page.run('document.querySelector(".widget-dots input").focus()');
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
      await shown(page, '.widget-desktop[data-size=large]');
      for (const width of [353, 390]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
        await expectPreview(page, 'large');
        assert.equal(await page.run('document.querySelector(".widget-dots input").getAttribute("aria-valuetext")'), '大号');
      }
      await page.run('location.hash = "/mine"');
      const fromMine = '.mine-page a[href$="/widgets?from=mine"]';
      const fromWidgets = '.widget-page a[href*="/quick-controls?from=widgets"]';
      await shown(page, fromMine);
      await page.click(fromMine);
      await shown(page, fromWidgets);
      assert.deepEqual(await page.run('[...document.querySelectorAll(".widget-page [role=switch]")].map(el => el.getAttribute("aria-label"))'),
        ['小组件免密码控车', '快捷方式免密码控车']);
      await page.click(fromWidgets);
      await shown(page, '.settings-detail button.list-row');
      assert.equal(await page.run('document.querySelectorAll(".settings-detail button.list-row").length'), 12);
      await page.click('.settings-detail button.list-row');
      await shown(page, 'dialog[open] [aria-label="关闭"]');
      await page.click('dialog[open] [aria-label="关闭"]');
      await shown(page, 'body:not(:has(dialog[open])) .settings-back [data-page-back]');
      await page.click('.settings-back [data-page-back]');
      await shown(page, fromWidgets);
      assert.equal(await page.run('location.hash'), '#/widgets?from=mine');
      await page.click('.settings-back [data-page-back]');
      await shown(page, fromMine);
      assert.equal(await page.run('location.hash'), '#/mine');
      await page.run(`localStorage.removeItem('leapmore.native-demo-controls');
        sessionStorage.setItem('widget-test-effects', JSON.stringify([{vehicleId:'demo-c10', action:'climate-heat'}]))`);
      await page.navigate(new URL('?widget-control=climate&vehicle=demo:demo-c10', origin).href);
      await confirmTitle(page, '关闭空调');
      await page.reload();
      await confirmTitle(page, '关闭空调');
    } else {
      await confirmTitle(page, '鸣笛寻车');
      await cancel(page);
      await page.navigate(new URL('#/widgets', origin).href);
      await shown(page, '.widget-desktop [aria-hidden=false] img[alt="桌面预览"]');
      await expectPreview(page, 'medium');
      assert.equal(await page.run('window.previews.medium.theme'), resolved);
      await page.run('window.widgetPress({action:"climate"})');
      await confirmTitle(page, '空调');
      await cancel(page);
      if (platform === 'ios') {
        await page.run('window.widgetPress({action:"climate-heat",target:JSON.stringify(["demo","demo-c10","DEMO••8821"])})');
        await confirmTitle(page, '极速升温');
      }
    }
    console.log(platform + ' 桌面控车确认通过');
  } finally { await page.close(); }
}
