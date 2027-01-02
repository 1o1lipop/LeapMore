import assert from 'node:assert/strict';
import test from 'node:test';
import { goodCarPatch, rememberGoodCar } from '../src/ui/iosSnapshotModel.ts';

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
  assert.equal(goodCarPatch('dark|accent', 390, '#/appearance'), undefined);
});
