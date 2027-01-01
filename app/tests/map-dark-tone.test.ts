import assert from 'node:assert/strict';
import { test } from 'node:test';
import { darkenMapPixels, toneMapPixels } from '../src/features/vehicle/mapDarkTone.ts';

// Reference values rendered by Chromium for
// filter: invert(.86) hue-rotate(170deg) saturate(.75).
const cases: [number[], number[]][] = [
  [[255, 255, 255], [36, 36, 36]],
  [[0, 0, 0], [219, 219, 219]],
  [[240, 239, 236], [48, 47, 46]],
  [[236, 236, 228], [51, 50, 46]],
  [[60, 60, 60], [176, 176, 176]],
  [[200, 40, 40], [232, 145, 159]],
  [[40, 180, 90], [66, 135, 78]],
  [[40, 80, 220], [125, 164, 230]],
  [[120, 120, 120], [133, 133, 133]],
  [[255, 220, 120], [89, 58, 15]],
];

test('baked dark map matches the CSS tile filter', () => {
  for (const [input, expected] of cases) {
    const data = new Uint8ClampedArray([...input, 255]);
    darkenMapPixels(data);
    assert.deepEqual([...data], [...expected, 255], `input ${input}`);
  }
});

// `#amap-paper-dark` (soft palette) feColorMatrix, matching the SVG filter on
// `.is-dark > .amap-tiles.amap-paper`. A light AMap lot (247, 244, 236) lands on
// the blue-black canvas tone (35, 41, 54) instead of the warm grey of the
// invert/hue-rotate path.
const paperCases: [number[], number[]][] = [
  [[255, 255, 255], [23, 31, 46]],
  [[0, 0, 0], [237, 255, 255]],
  [[240, 239, 236], [37, 45, 60]],
  [[236, 236, 228], [40, 48, 61]],
  [[60, 60, 60], [187, 206, 221]],
  [[200, 40, 40], [255, 224, 255]],
  [[40, 180, 90], [0, 105, 75]],
  [[40, 80, 220], [129, 177, 237]],
  [[120, 120, 120], [136, 152, 167]],
  [[247, 244, 236], [35, 41, 54]],
];

test('baked dark map matches the soft paper matrix', () => {
  for (const [input, expected] of paperCases) {
    const data = new Uint8ClampedArray([...input, 255]);
    darkenMapPixels(data, true);
    assert.deepEqual([...data], [...expected, 255], `input ${input}`);
  }
});

// `#amap-paper-light` (soft palette, day theme): the warm AMap day lot
// (248, 244, 233) lands on the cool app background tone (238, 242, 244).
const lightCases: [number[], number[]][] = [
  [[255, 255, 255], [246, 253, 255]],
  [[0, 0, 0], [0, 0, 0]],
  [[248, 244, 233], [238, 242, 244]],
  [[240, 239, 236], [230, 236, 243]],
  [[236, 236, 228], [224, 233, 236]],
  [[60, 60, 60], [39, 44, 52]],
  [[200, 40, 40], [241, 42, 73]],
  [[40, 180, 90], [0, 159, 81]],
  [[40, 80, 220], [33, 55, 159]],
  [[120, 120, 120], [103, 108, 116]],
  [[255, 220, 120], [238, 223, 165]],
];

test('baked day map matches the soft paper matrix', () => {
  for (const [input, expected] of lightCases) {
    const data = new Uint8ClampedArray([...input, 255]);
    toneMapPixels(data, 'paper-light');
    assert.deepEqual([...data], [...expected, 255], `input ${input}`);
  }
});

test('tone none leaves the original AMap raster untouched', () => {
  const data = new Uint8ClampedArray([248, 244, 233, 255]);
  assert.deepEqual([...toneMapPixels(data, 'none')], [248, 244, 233, 255]);
});
