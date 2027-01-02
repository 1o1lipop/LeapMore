import assert from 'node:assert/strict';
import test from 'node:test';
import { goodCarPatch, rememberGoodCar, visibleCropRect } from '../src/ui/iosSnapshotModel.ts';

const rect = { x: 0, y: 0, w: 224, h: 220 };
const check = (tile: string) => ({ carOk: true, darkRatio: .4, edgeRatio: .1, carTile: tile });

test('car patch is scoped to the route it was captured from', () => {
  rememberGoodCar(check('appearance-car'), rect, 'dark|accent', 390, '#/appearance');
  assert.equal(goodCarPatch('dark|accent', 390, '#/appearance')?.tile, 'appearance-car');
  assert.equal(goodCarPatch('dark|accent', 390, '#/mine'), undefined);
  assert.equal(goodCarPatch('dark|accent', 390, '#/home'), undefined);

  rememberGoodCar(check('home-car'), rect, 'dark|accent', 390, '#/home');
  assert.equal(goodCarPatch('dark|accent', 390, '#/home')?.tile, 'home-car');
  assert.equal(goodCarPatch('dark|accent', 390, '#/mine'), undefined);
  // Capturing home must not evict the appearance crop: each route keeps its own.
  assert.equal(goodCarPatch('dark|accent', 390, '#/appearance')?.tile, 'appearance-car');
});

test('hero crop is clipped to the visible viewport and keeps its offset', () => {
  // The home model slot starts above the screen; its crop must start at y=0 so
  // the pasted tile lines up with the live page instead of shifting upward.
  assert.deepEqual(visibleCropRect({ x: 0, y: -44, w: 393, h: 393 }, 393, 852), { x: 0, y: 0, w: 393, h: 349 });
  assert.deepEqual(visibleCropRect({ x: -10, y: 20, w: 100, h: 110 }, 393, 852), { x: 0, y: 20, w: 90, h: 110 });
  assert.equal(visibleCropRect({ x: 0, y: 900, w: 393, h: 100 }, 393, 852), null);
});

test('cached car patch keeps the clipped tile rect', () => {
  rememberGoodCar({ carOk: true, darkRatio: .4, edgeRatio: .1, carTile: 'clip', carRect: { x: 0, y: 0, w: 393, h: 349 } },
    { x: 0, y: -44, w: 393, h: 393 }, 'light|accent', 393, '#/home');
  assert.deepEqual(goodCarPatch('light|accent', 393, '#/home')?.rect, { x: 0, y: 0, w: 393, h: 349 });
});

test('capture on another route keeps the home car crop', () => {
  rememberGoodCar(check('home-car'), rect, 'light|accent', 393, '#/home', '0:-44:393:393');
  rememberGoodCar(check('climate-crop'), rect, 'light|accent', 393, '#/climate', '0:-44:393:393');
  assert.equal(goodCarPatch('light|accent', 393, '#/home', '0:-44:393:393')?.tile, 'home-car');
  assert.equal(goodCarPatch('light|accent', 393, '#/climate', '0:-44:393:393')?.tile, 'climate-crop');
});

test('car patch tolerates tiny layout rounding but rejects real shifts', () => {
  rememberGoodCar(check('home-car'), rect, 'light|accent', 393, '#/home', '0:-44:393:393');
  assert.equal(goodCarPatch('light|accent', 393, '#/home', '0:-43:393:393')?.tile, 'home-car');
  assert.equal(goodCarPatch('light|accent', 393, '#/home', '0:-20:393:393'), undefined);
});

test('returning home while the model still reports loading keeps the car patch', () => {
  rememberGoodCar(check('home-car'), rect, 'light|accent', 393, '#/home', '0:-44:393:393');
  assert.equal(goodCarPatch('light|accent', 393, '#/home', '-')?.tile, 'home-car');
  assert.equal(goodCarPatch('light|accent', 393, '#/home', '0:-44:393:393')?.tile, 'home-car');
  assert.equal(goodCarPatch('light|accent', 393, '#/home', '0:-20:393:393'), undefined);
});
