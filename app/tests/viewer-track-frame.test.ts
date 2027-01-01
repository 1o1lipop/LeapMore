import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CylinderGeometry, Group, Mesh, MeshBasicMaterial, Object3D, Vector3 } from 'three';

const source = readFileSync(new URL('../public/viewer/view.js', import.meta.url), 'utf8');
function extract(name: string) {
  const start = source.indexOf('function ' + name + '(');
  const end = source.indexOf('\n}', start) + 2;
  assert.ok(start > 0 && end > start, name + ' is present in view.js');
  return source.slice(start, end);
}
const make = new Function('window', 'bound',
  [extract('wheelNodes'), extract('measuredWheelCenters'), extract('wheelPoints'),
    extract('setWheelTracks')].join('\n') +
  '\nreturn { wheelPoints, setWheelTracks };');

const bound = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
// Front = +X, left = +Z, ground = y=0. The two axles are straight across X.
const centers: Record<string, Vector3> = {
  LF: new Vector3(2.1, 0.34, 0.82),
  RF: new Vector3(2.1, 0.34, -0.82),
  LR: new Vector3(-2.1, 0.34, 0.82),
  RR: new Vector3(-2.1, 0.34, -0.82),
};
// SDK inner rolling pivots sit off-center and in asymmetric directions, so a
// line joining the front and rear pivot midpoints skews away from the axles.
const pivotOffsets: Record<string, Vector3> = {
  LF: new Vector3(0.34, 0.17, 0.52),
  RF: new Vector3(0.34, 0.17, 0.18),
  LR: new Vector3(-0.34, 0.17, -0.18),
  RR: new Vector3(-0.34, 0.17, -0.52),
};

function buildCar() {
  const car = new Group();
  const material = new MeshBasicMaterial();
  for (const [key, center] of Object.entries(centers)) {
    const group = new Group();
    const pivot = new Object3D();
    pivot.position.copy(center).add(pivotOffsets[key]);
    group.add(pivot);
    car.add(group);
    (car as any)['wheel' + key] = group;
    (car as any)['wheel' + key + '2'] = pivot;

    const offset = center.clone().sub(pivot.position);
    const tire = new Mesh(new CylinderGeometry(0.34, 0.34, 0.24, 24), material);
    tire.rotation.x = Math.PI / 2;
    tire.position.copy(offset);
    tire.name = 'Tire_' + key;
    pivot.add(tire);
  }
  car.updateMatrixWorld(true);
  return car;
}

function uniforms() {
  return {
    trackFrame: { value: new Float32Array(4) },
    road: { value: new Float32Array(3) },
    trackProfile: { value: new Float32Array(4) },
  };
}

test('lane direction follows measured wheel centers, not eccentric SDK pivots', () => {
  const car = buildCar();
  const api = make({ car }, bound);
  const u = uniforms();
  api.setWheelTracks(u, null);

  const [fx, fz] = [u.trackFrame.value[2], u.trackFrame.value[3]];
  // The shader's forward axis points from the front axle to the rear axle (-X).
  const skew = Math.atan2(Math.abs(fz), Math.abs(fx)) * 180 / Math.PI;
  assert.ok(skew < 1, `lane axis should align with the axles, got ${skew.toFixed(2)}°`);

  const points = api.wheelPoints();
  for (let i = 0; i < 4; i++) {
    assert.ok(points[i].distanceTo(Object.values(centers)[i]) < 1e-5,
      'wheelPoints returns the real tire center');
  }
});

test('eccentric pivots alone would skew the lane by several degrees', () => {
  const car = buildCar();
  const pivotPoints = ['LF', 'RF', 'LR', 'RR'].map(key =>
    (car as any)['wheel' + key + '2'].getWorldPosition(new Vector3()));
  const front = pivotPoints[0].clone().lerp(pivotPoints[1], 0.5);
  const rear = pivotPoints[2].clone().lerp(pivotPoints[3], 0.5);
  const dx = rear.x - front.x, dz = rear.z - front.z;
  const skew = Math.atan2(Math.abs(dz), Math.abs(dx)) * 180 / Math.PI;
  assert.ok(skew > 5, `eccentric pivots produce a visible ${skew.toFixed(2)}° lane skew`);
});
