import assert from 'node:assert/strict';
import { wait } from './cdp.mjs';

const sizes = ['small', 'medium', 'large'];
const selected = page => page.run('document.querySelector(".widget-desktop").dataset.size');

// Distances are fractions of the preview width. Send actual touch events so
// the page's vertical scroller and back gesture take part in the test.
export async function dragPreview(page, dx, dy = 0, cancel = false) {
  const [left, width, middle] = await page.run(`(() => {
    const el = document.querySelector('.widget-viewport');
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    return [r.left, r.width, r.top + r.height / 2];
  })()`);
  for (let step = 0; step <= 8; step++) {
    const x = left + width * (.5 + dx * (step / 8 - .5));
    const y = middle + width * dy * step / 8;
    await page.send('Input.dispatchTouchEvent', { type: step ? 'touchMove' : 'touchStart', touchPoints: [{ x, y }] });
    await wait(17);
  }
  await page.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
}

export async function expectPreview(page, size) {
  assert.ok(sizes.includes(size));
  const aligned = `(() => {
    const el = document.querySelector('.widget-viewport');
    const active = el.querySelector('[aria-hidden=false]');
    return el.closest('figure').dataset.size === '${size}' && active.dataset.size === '${size}' &&
      !el.hasAttribute('data-dragging') && Math.abs(el.clientHeight - active.offsetHeight) <= 1 &&
      Math.abs(active.getBoundingClientRect().left - el.getBoundingClientRect().left) <= 1;
  })()`;
  for (let n = 0; n < 55; n++) {
    if (await page.run(aligned)) return;
    await wait(40);
  }
  assert.fail('小组件预览应对齐 ' + size + '，实际选中 ' + await selected(page));
}

export async function swipeWidget(page, size) {
  const target = sizes.indexOf(size);
  const current = sizes.indexOf(await selected(page));
  assert.notEqual(target, -1);
  assert.notEqual(current, -1);
  const direction = Math.sign(target - current);
  await expectPreview(page, sizes[current]);
  for (let index = current; index !== target; index += direction) {
    await dragPreview(page, -.72 * direction);
    await expectPreview(page, sizes[index + direction]);
  }
}
