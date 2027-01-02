import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { isPressureReading, tireSummary } from '../src/data/tirePressure.ts';
import { tireProjection } from '../src/features/appearance/tireView.ts';

test('home shows the lowest available tire pressure and flags any wheel outside the saved inclusive range', () => {
  const range = { min: 210, max: 250 };
  assert.deepEqual(tireSummary([null, 250, 210, 231], range), { lowest: 210, alert: false });
  assert.deepEqual(tireSummary([null, null, null, null], range), { lowest: null, alert: false });
  assert.deepEqual(tireSummary([NaN, -1, Infinity], range), { lowest: null, alert: false });
  assert.deepEqual(tireSummary([209, 250, 225, 222], range), { lowest: 209, alert: true });
  assert.deepEqual(tireSummary([230, 251, 225, 222], range), { lowest: 222, alert: true });
  assert.deepEqual(tireSummary([0, 220, 215, null], range), { lowest: 0, alert: true });
});

test('missing and invalid readings keep their original wheel positions, including a real zero', () => {
  assert.deepEqual([undefined, null, -1, NaN, Infinity, 0, 242].map(isPressureReading),
    [false, false, false, false, false, true, true]);
});

test('accept only four finite axle coordinates in the correct quadrants', () => {
  const valid = { left: .41, right: .59, front: .23, rear: .77 };
  assert.deepEqual(tireProjection({ ...valid, extra: 'not a coordinate' }), valid);
  for (const invalid of [undefined, null, [], {}, { ...valid, front: 2 }, { ...valid, rear: .2 },
    { ...valid, left: -.1 }, { ...valid, right: 1 }, { ...valid, front: NaN },
    { ...valid, left: .7, right: .3 }, { ...valid, rear: '0.77' }]) {
    assert.equal(tireProjection(invalid), null);
  }
});

test('the shipped viewer rejects tilted, crossed, coincident and off-screen wheel projections', () => {
  const js = readFileSync(new URL('../public/viewer/view.js', import.meta.url), 'utf8');
  const code = js.slice(js.indexOf('function alignedAxles('), js.indexOf('function fitTireCamera('));
  const aligned = runInNewContext(code + '\nalignedAxles', { innerWidth: 400 });
  const bounds = { valid: true, inline: true, top: 0, bottom: 400 };
  const lf = { x: 140, y: 100 }, rf = { x: 260, y: 100 }, lr = { x: 140, y: 300 }, rr = { x: 260, y: 300 };
  const normal = [lf, rf, lr, rr];
  assert.equal(aligned(normal, bounds), true);
  assert.equal(aligned([rf, lf, rr, lr], bounds), true);
  for (const angle of [-18, 18]) {
    const sin = Math.sin(angle * Math.PI / 180), cos = Math.cos(angle * Math.PI / 180);
    const tilted = normal.map(({ x, y }) => ({
      x: 200 + (x - 200) * cos - (y - 200) * sin,
      y: 200 + (x - 200) * sin + (y - 200) * cos,
    }));
    assert.equal(aligned(tilted, bounds), false);
  }
  for (const points of [[lf, rf, rr, lr], [lf, rf, lr, lr], [lr, rr, lf, rf], [lf, rf, lr]]) {
    assert.equal(aligned(points, bounds), false);
  }
  assert.equal(aligned(normal, { ...bounds, top: 101 }), false);
});
