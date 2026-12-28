import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tintWidgetMap, widgetRgb } from '../src/features/vehicle/widgetMapTint.ts';

const pixels = () => new Uint8ClampedArray([
  255, 255, 255, 255, // white road
  240, 239, 236, 255, // pale land parcel
  236, 236, 228, 255, // gray-green land parcel
  60, 60, 60, 255, // dark street label
]);

test('light widget map keeps the readable day details', () => {
  const source = pixels();
  const out = tintWidgetMap(source, widgetRgb('#f4f6f8'), false);
  assert.deepEqual([...out], [...source]);
});

test('dark widget map anchors land to the overview color while keeping details', () => {
  const base = widgetRgb('#14191f');
  const out = tintWidgetMap(pixels(), base, true);
  // Land parcels sit on the exact dark card background.
  assert.deepEqual([...out.slice(4, 7)], base);
  assert.deepEqual([...out.slice(8, 11)], base);
  // White roads stay lighter than land; dark labels become legible.
  assert.ok(out[0] > base[0] && out[1] > base[1] && out[2] > base[2]);
  assert.ok(out[12] > 150 && out[13] > 150 && out[14] > 160);
  assert.equal(out[15], 255);
});
