import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../public/viewer/view.js', import.meta.url), 'utf8');
function extract(name: string) {
  const start = source.indexOf('function ' + name + '(');
  const end = source.indexOf('\n}', start) + 2;
  assert.ok(start > 0 && end > start, name + ' is present in view.js');
  return source.slice(start, end);
}

function harness() {
  const controls = {
    theta: -0.7, phi: 1.15, radii: 11.5, autoRotate: true, enabled: true,
    target: { x: 0, y: 0.4, z: 0, clone() { return { ...this }; }, copy(v: any) { Object.assign(this, v); },
      distanceTo(v: any) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); } },
    getAzimuthalAngle() { return this.theta; }, getPolarAngle() { return this.phi; }, getDistance() { return this.radii; },
    setThetaImmediately(v: number) { this.theta = v; }, setPhiImmediately(v: number) { this.phi = v; },
    setRadiusImmediately() {}, update() {},
  };
  const env: Record<string, any> = {
    window: { viewer: { controls } },
    radius: 11.5, quality: 'high', driveLevel: 11, driveSpeed: 0, driveDistance: 0,
    driveTime: 1000, driveFrame: 0, driveOrbit: null, orbitFrame: 0, wheels: [{ turn() {} }],
    updateTrackScroll() {}, skyNode() { return null; }, redraw() {},
    requestAnimationFrame() { return 1; },
  };
  const make = new Function(...Object.keys(env),
    [extract('cameraState'), extract('cameraAt'), extract('driveTick')].join('\n') +
    '\nreturn { driveTick, cameraState, getOrbit: () => driveOrbit, setOrbit: v => { driveOrbit = v; }, setOrbitFrame: v => { orbitFrame = v; } };');
  const api = make(...Object.values(env));
  return { controls, api };
}

test('driveTick holds the camera steady against SDK auto-rotation during driving', () => {
  const { controls, api } = harness();
  api.setOrbit(api.cameraState(controls));
  const start = { theta: controls.theta, phi: controls.phi };
  for (let i = 0; i < 60; i++) {
    // Emulate the vendor OrbitControls autoRotate / damping advancing on its own.
    controls.theta += 0.004;
    controls.phi += 0.001;
    api.driveTick(1000 + i * 40);
    assert.ok(Math.abs(controls.theta - start.theta) < 1e-4, `theta drifted at frame ${i}`);
    assert.ok(Math.abs(controls.phi - start.phi) < 1e-4, `phi drifted at frame ${i}`);
  }
});

test('an explicit user orbit becomes the new locked angle', () => {
  const { controls, api } = harness();
  api.setOrbit(api.cameraState(controls));
  controls.theta = -0.2;
  controls.phi = 1.05;
  // placeOrbit()/resetOrbit() refresh driveOrbit after deliberate user rotation.
  api.setOrbit(api.cameraState(controls));
  controls.theta += 0.006;
  api.driveTick(1200);
  assert.ok(Math.abs(controls.theta + 0.2) < 1e-4);
  assert.ok(Math.abs(controls.phi - 1.05) < 1e-4);
});

test('driveTick does not fight an active user orbit animation', () => {
  const { controls, api } = harness();
  const orbit = api.cameraState(controls);
  api.setOrbit(orbit);
  api.setOrbitFrame(1);
  controls.theta = -0.35;
  api.driveTick(1000);
  assert.equal(controls.theta, -0.35);
});
