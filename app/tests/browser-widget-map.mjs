import assert from 'node:assert/strict';
import { browser } from './cdp.mjs';

const base = process.env.LEAPMORE_DEMO_ORIGIN ?? 'http://127.0.0.1:5175/';
const tab = await browser(new URL('/viewer/isolated.js', base).href);

async function snapshots() {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 256;
  const brush = tile.getContext('2d');
  brush.fillStyle = '#f2eddd';
  brush.fillRect(0, 0, 256, 256);
  brush.fillStyle = '#b3dfca';
  brush.fillRect(0, 0, 128, 256);
  const data = tile.toDataURL().split(',')[1];
  const apple = [], sources = [];
  window.CapacitorCustomPlatform = { name: 'ios' };
  window.Capacitor = {
    PluginHeaders: [{ name: 'CapacitorHttp', methods: ['get', 'request'] }, { name: 'LeapMap', methods: ['snapshot'] }]
      .map(plugin => ({ ...plugin, methods: plugin.methods.map(name => ({ name, rtype: 'promise' })) })),
    nativePromise: async (plugin, method, options) => {
      if (plugin === 'CapacitorHttp') {
        const url = new URL(options.url);
        if (!url.hostname.endsWith('.is.autonavi.com')) throw Error('Unexpected map host: ' + url.hostname);
        sources.push(url.searchParams.get('style'));
        return { status: 200, data };
      }
      if (plugin !== 'LeapMap' || method !== 'snapshot') throw Error('Unexpected map plugin');
      apple.push([options.dark, options.satellite]);
      return { image: data, x: 256, y: 168, width: 512, height: 336 };
    },
  };
  const { widgetMapSnapshot, widgetMapAnchor } = await import('/src/features/vehicle/widgetMap.ts');
  const samples = {};
  for (const style of ['vector', 'dark', 'satellite']) {
    const start = sources.length;
    const jpeg = await widgetMapSnapshot(31.2, 121.5, false, style);
    const img = new Image();
    img.src = 'data:image/jpeg;base64,' + jpeg;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const context = canvas.getContext('2d');
    context.drawImage(img, 0, 0);
    const pixel = (x, y) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3);
    samples[style] = { sources: [...new Set(sources.slice(start))], streets: [pixel(20, 32), pixel(148, 32)],
      pin: pixel(Math.round(img.width * widgetMapAnchor.x), Math.round(img.height * widgetMapAnchor.y)) };
    await widgetMapSnapshot(31.2, 121.5, true, style);
  }
  return { samples, apple };
}

try {
  const { samples: { vector, dark, satellite }, apple } = await tab.run('(' + snapshots.toString() + ')()');
  assert.deepEqual(apple, [[false, false], [true, false], [false, true]]);
  assert.deepEqual(vector.sources, ['8']);
  assert.deepEqual(dark.sources, ['8']);
  assert.deepEqual(satellite.sources, ['6']);
  assert.notDeepEqual(vector.streets[0], vector.streets[1]);
  assert.deepEqual(vector.streets, satellite.streets);
  for (const [i, pixel] of dark.streets.entries()) {
    assert.ok(pixel.every((channel, index) => channel + 55 < vector.streets[i][index]));
  }
  assert.ok(vector.pin[2] > 170 && vector.pin[0] < 60);
  for (const mode of [dark, satellite]) {
    assert.ok(mode.pin.every((channel, i) => Math.abs(channel - vector.pin[i]) < 7));
  }
  assert.deepEqual(tab.errors, []);
  console.log('Widget JPEG pixels, day/dark/satellite tiles, marker colours and Apple snapshot flags passed.');
} finally { await tab.close(); }
