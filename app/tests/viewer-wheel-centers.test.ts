import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Box3, CylinderGeometry, Group, Mesh, MeshBasicMaterial, Object3D, Vector3 } from 'three';

const source = readFileSync(new URL('../public/viewer/view.js', import.meta.url), 'utf8');
function extract(name: string) {
  const start = source.indexOf('function ' + name + '(');
  const end = source.indexOf('\n}', start) + 2;
  assert.ok(start > 0 && end > start, name + ' is present in view.js');
  return source.slice(start, end);
}
const makeRollingWheels = new Function('window',
  [extract('wheelNodes'), extract('measuredWheelCenters'), extract('wheelPoints'), extract('rollingWheels')].join('\n') +
  '\nreturn rollingWheels;');

// Front = +X, left = +Z, ground = y=0. Each inner rolling pivot sits off the
// real wheel center, which is what made rotateOnAxis() swing wheels out of the
// arches on the device.
const coordinates: Record<string, Vector3> = {
  LF: new Vector3(2.1, 0.34, 0.82),
  RF: new Vector3(2.1, 0.34, -0.82),
  LR: new Vector3(-2.1, 0.34, 0.82),
  RR: new Vector3(-2.1, 0.34, -0.82),
};
const eccentric = new Vector3(0.06, 0.17, 0.05);

function buildCar() {
  const car = new Group();
  const parts: { tire: Mesh; rim: Mesh; caliper: Mesh; pivot: Object3D; center: Vector3 }[] = [];
  const material = new MeshBasicMaterial();
  for (const [key, center] of Object.entries(coordinates)) {
    const group = new Group();
    const pivot = new Object3D();
    pivot.position.copy(center).add(eccentric);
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

    const rim = new Mesh(new CylinderGeometry(0.22, 0.22, 0.26, 16), material);
    rim.rotation.x = Math.PI / 2;
    rim.position.copy(offset);
    rim.name = 'Rim_' + key;
    pivot.add(rim);

    const caliper = new Mesh(new CylinderGeometry(0.18, 0.18, 0.08, 12), material);
    caliper.rotation.x = Math.PI / 2;
    caliper.position.copy(offset);
    caliper.name = 'BrakeCaliper_' + key;
    pivot.add(caliper);

    parts.push({ tire, rim, caliper, pivot, center });
  }
  car.updateMatrixWorld(true);
  return { car, parts };
}

function worldCenter(mesh: Mesh) {
  const box = new Box3().setFromObject(mesh);
  return box.getCenter(new Vector3());
}

test('rollingWheels keeps tire and rim centers fixed even when SDK pivots are off-center', () => {
  const { car, parts } = buildCar();
  const wheels = makeRollingWheels({ car })();
  assert.equal(wheels?.length, 4, 'all four wheels are detected');

  const pivotStart = parts.map(p => p.pivot.getWorldPosition(new Vector3()));
  const caliperStart = parts.map(p => p.caliper.matrixWorld.clone());
  for (let i = 0; i < 80; i++) {
    for (const wheel of wheels) wheel.turn(0.05);
    car.updateMatrixWorld(true);
    for (const p of parts) {
      assert.ok(worldCenter(p.tire).distanceTo(p.center) < 1e-5, `tire ${p.tire.name} orbited at step ${i}`);
      assert.ok(worldCenter(p.rim).distanceTo(p.center) < 1e-5, `rim ${p.rim.name} orbited at step ${i}`);
    }
  }
  for (let i = 0; i < 4; i++) {
    assert.ok(parts[i].pivot.getWorldPosition(new Vector3()).distanceTo(pivotStart[i]) < 1e-9,
      'SDK rolling pivot stays untouched');
    assert.ok(parts[i].caliper.matrixWorld.elements.every((v, j) => Math.abs(v - caliperStart[i].elements[j]) < 1e-9),
      'brake caliper stays attached to the body');
  }
});

test('rollingWheels keeps centers fixed on mirrored exports', () => {
  const { car, parts } = buildCar();
  car.scale.z = -1;
  car.updateMatrixWorld(true);
  const centers = parts.map(p => worldCenter(p.tire));
  const wheels = makeRollingWheels({ car })();
  assert.equal(wheels?.length, 4);
  for (let i = 0; i < 40; i++) {
    for (const wheel of wheels) wheel.turn(0.05);
    car.updateMatrixWorld(true);
    for (let j = 0; j < 4; j++) {
      assert.ok(worldCenter(parts[j].tire).distanceTo(centers[j]) < 1e-5,
        `mirrored tire ${parts[j].tire.name} orbited at step ${i}`);
    }
  }
});
