// Optional local-model regression. Run after node scripts/assets.mjs --demo.
// LEAPMORE_B10_MODEL_DIR can point at a private simulator fixture. No car
// model or account data is stored with this test.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { browser } from './cdp.mjs';

const base = process.env.LEAPMORE_DEMO_ORIGIN ?? 'http://127.0.0.1:5175/';
const b10 = process.env.LEAPMORE_B10_MODEL_DIR;
const tab = await browser(new URL('/viewer/isolated.js', base).href, 390, 844);
const samples = [['C10', '2026', '605激光雷达版', '2']];
if (b10) samples.push(['B10', '2025', '510悦享版', '5']);

async function exercise(params) {
  document.body.replaceChildren();
  const frame = document.createElement('iframe');
  frame.style.cssText = 'border:0;position:fixed;top:0;left:0;width:390px;height:540px';
  const events = [];
  const send = data => frame.contentWindow.postMessage(data, location.origin);
  let id = 0;
  const receive = (type, timeout = 7000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(type + ' timeout after ' + events.join(','))), timeout);
    window.addEventListener('message', function onMessage(e) {
      if (e.source !== frame.contentWindow) return;
      events.push(e.data?.t);
      if (e.data?.t === 'runtime-error' || e.data?.t === 'err') reject(Error(JSON.stringify(e.data)));
      if (e.data?.t !== type || (type === 'tire-projection' && e.data.id !== id)) return;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(e.data);
    });
  });
  const ready = receive('ready', 45000);
  frame.src = '/car3d-demo/view.html?' + params;
  document.body.append(frame);
  const loaded = await ready;
  if (!loaded.full) throw Error('Expected a complete model');
  const w = frame.contentWindow;
  const controls = w.viewer.controls;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const distance = () => controls.getDistance();
  const expectDistance = async (expected, label) => {
    const deadline = performance.now() + 3000;
    do {
      await pause(60);
      if (Math.abs(distance() - expected) < .02) return;
    } while (performance.now() < deadline);
    throw Error(label + ' distance ' + distance() + ', expected ' + expected);
  };
  const fit = distance();
  send({ t: 'model-scale', percent: 70 });
  await expectDistance(Math.min(fit / .7, 40), 'zoom out');
  send({ t: 'orbit', azimuth: .28, pitch: -.09, zoom: 1 });
  await pause(250);
  const rotated = controls.getAzimuthalAngle();
  send({ t: 'model-scale', percent: 120 });
  await pause(250);
  if (Math.abs(controls.getAzimuthalAngle() - rotated) > .01) throw Error('Scale reset the car angle');
  const enlarged = Math.max(8, fit / 1.2);
  send({ t: 'orbit-reset' });
  await expectDistance(enlarged, 'reset to saved scale');
  send({ t: 'orbit', azimuth: 0, pitch: 0, zoom: 1.5 });
  await expectDistance(enlarged * 1.5, 'pinch after choosing scale');
  send({ t: 'model-scale', percent: 120 });
  send({ t: 'model-scale', percent: NaN });
  await expectDistance(enlarged * 1.5, 'replaying preferences preserves temporary zoom');
  send({ t: 'orbit-reset' });
  await expectDistance(enlarged, 'double tap');
  send({ t: 'surface', view: 'wrap' });
  await pause(350);
  const editor = distance();
  send({ t: 'model-scale', percent: 85 });
  await expectDistance(editor, 'wrap framing');
  send({ t: 'surface', view: 'home' });
  await pause(350);
  // The SDK fits each surface again on entry. Compare ratios on that same fit.
  const afterEditor = distance();
  send({ t: 'model-scale', percent: 100 });
  await expectDistance(afterEditor * .85, 'updated home framing');
  const homeFit = distance();
  send({ t: 'model-scale', percent: 120 });
  await expectDistance(Math.max(8, homeFit / 1.2), 'enlarged home framing');
  const reports = [];
  for (const [angle, width, height, top, bottom] of [[-.42,390,540,130,430],[1.75,390,540,130,430],[-2.3,320,420,80,320]]) {
    frame.style.width = width + 'px';
    frame.style.height = height + 'px';
    await pause(250);
    controls.setThetaImmediately(angle);
    controls.update();
    const start = controls.getAzimuthalAngle();
    const startRadius = distance();
    id++;
    const opening = receive('tire-projection');
    send({ t: 'tire-view', id, open: true, top, bottom });
    let { wheels } = await opening;
    if (angle === 1.75) {
      const resized = receive('tire-projection');
      frame.style.width = '520px';
      frame.style.height = '460px';
      const projection = await resized;
      if (!wheels || !projection.wheels) throw Error('Projection lost on resize');
      wheels = projection.wheels;
    }
    await pause(140);
    const points = ['LF','RF','LR','RR'].map(key => {
      // Ground truth is the body of the tire, independent of the SDK pivots.
      const node = w.car.getObjectByName('wheel_' + key.toLowerCase() + (w.car.name === 'b10' ? '_m2' : '_main2')) ||
        w.car.getObjectByName('wheel_' + key.toLowerCase() + '_m2');
      node.geometry.computeBoundingBox();
      const p = node.geometry.boundingBox.getCenter(node.position.clone()).applyMatrix4(node.matrixWorld).project(w.viewer.camera);
      return [(p.x+1)*w.innerWidth/2,(1-p.y)*(w.innerHeight+(w.viewer.viewportSetter?.__cur_offset__||0))/2];
    });
    send({ t: 'tire-view', id, open: false });
    await pause(710);
    await expectDistance(startRadius, 'tire view restored original zoom');
    const delta = controls.getAzimuthalAngle() - start;
    reports.push({ wheels, points, restored: Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) });
  }
  // Reproduce a model whose two rear wheels really do share one mesh.
  const original = controls.getAzimuthalAngle();
  w.car.wheelRR = w.car.wheelLR;
  w.car.wheelRR2 = w.car.wheelLR2;
  id++;
  const invalid = receive('tire-projection');
  send({ t:'tire-view', id, open:true, top:80, bottom:320 });
  if ((await invalid).wheels !== null || Math.abs(controls.getAzimuthalAngle()-original) > .01) {
    throw Error('Invalid wheel positions must restore the camera and select the diagram');
  }
  frame.remove();
  return reports;
}

try {
  await tab.send('Page.bringToFront');
  if (b10) {
    tab.on('Fetch.requestPaused', async ({ requestId, request }) => {
      const file = decodeURIComponent(new URL(request.url).pathname.split('/').pop());
      try {
        if (!/^B10_[^/\\]+\.(?:fbx|csv|jpg|png)$/.test(file)) throw Error('Unknown asset');
        const body = (await readFile(join(b10, file))).toString('base64');
        await tab.send('Fetch.fulfillRequest', { requestId, responseCode: 200, body });
      } catch { await tab.send('Fetch.fulfillRequest', { requestId, responseCode: 404 }); }
    });
    await tab.send('Fetch.enable', { patterns: [{ urlPattern: new URL('/car3d-demo/B10_2025/*', base).href }] });
  }
  for (const [car, year, trim, color] of samples) {
    await tab.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: car === 'B10' ? 'reduce' : 'no-preference' },
    ] });
    const params = new URLSearchParams({ car, year, trim, color, seat: '5', radius: '19', offset: '.44', app: '1', shared: '1' });
    const reports = await tab.run('(' + exercise.toString() + ')(' + JSON.stringify(params.toString()) + ')');
    for (const { wheels, points, restored } of reports) {
      const [a,b,c,d] = points;
      const skew = Math.max(Math.abs(a[1]-b[1]), Math.abs(c[1]-d[1]), Math.abs(a[0]+b[0]-c[0]-d[0])/2);
      console.log(car, 'skew', skew.toFixed(3), 'px, restore', restored.toFixed(4), 'rad', JSON.stringify(points.map(p=>p.map(Math.round))));
      assert.ok(wheels && wheels.front < .5 && wheels.rear > .5 && wheels.left < .5 && wheels.right > .5);
      assert.ok(skew < 5 && a[1] < c[1] && b[1] < d[1]);
      assert.ok(restored < .01);
      assert.ok(a[0] < b[0] && c[0] < d[0]);
    }
  }
  assert.deepEqual(tab.errors, []);
} finally { await tab.close(); }
