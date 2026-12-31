import assert from 'node:assert/strict';
import test from 'node:test';
import { isRestorableRoute, resolveRestoreRoute, restoreLastRoute, saveLastRoute } from '../src/ui/lastRoute.ts';

type Store = { [key: string]: string };

function fakeBrowser(hash: string, stored: Store, snapshotRoute?: string) {
  const storage = {
    getItem: (key: string) => (key in stored ? stored[key] : null),
    setItem: (key: string, value: string) => { stored[key] = String(value); },
    removeItem: (key: string) => { delete stored[key]; },
  };
  const win = {
    location: { hash },
    history: {
      state: null as unknown,
      replaceState(_state: unknown, _title: string, url: string) { win.location.hash = url; },
    },
  };
  if (snapshotRoute) Object.assign(win, { __restoreSnapshot: { route: snapshotRoute } });
  const host = globalThis as unknown as { window?: unknown; localStorage?: unknown };
  host.window = win;
  host.localStorage = storage;
  return { win, storage };
}

test('restores only stable app pages', () => {
  for (const route of ['/home', '/records', '/records?tab=charges', '/energy', '/mine', '/mine/about',
    '/climate', '/charging', '/control/remote', '/widgets', '/vehicle-manage/nickname']) {
    assert.equal(isRestorableRoute(route), true, route);
  }
  for (const route of ['/welcome', '/login', '/login/code', '/subaccount', '/backend', '/ha',
    '/quick-action', '/widget-action', '/trips/abc', '/charges/abc', '//evil.example', '/minex', '']) {
    assert.equal(isRestorableRoute(route), false, route);
  }
});

test('an explicit deep-link hash wins over the remembered page', () => {
  assert.equal(resolveRestoreRoute('', '/mine'), '/mine');
  assert.equal(resolveRestoreRoute('#/', '/records?tab=charges'), '/records?tab=charges');
  assert.equal(resolveRestoreRoute('#/climate', '/mine'), undefined);
  assert.equal(resolveRestoreRoute('', '/welcome'), undefined);
  assert.equal(resolveRestoreRoute('', undefined), undefined);
});

test('cold start reopens the last page instead of the home tab', () => {
  const stored: Store = { 'leapmore.lastRoute': '/mine' };
  const { win } = fakeBrowser('', stored, '/mine');
  let dismissed = 0;
  Object.assign(win, { __dismissRestoreCover: () => { dismissed += 1; } });
  restoreLastRoute();
  assert.equal(win.location.hash, '#/mine');
  assert.equal(dismissed, 0, 'cover matches the restored page and stays');
});

test('a cover for another page is dismissed so it never swaps underneath', () => {
  const stored: Store = { 'leapmore.lastRoute': '/mine' };
  const { win } = fakeBrowser('#/climate', stored, '/mine');
  let dismissed = 0;
  Object.assign(win, { __dismissRestoreCover: () => { dismissed += 1; } });
  restoreLastRoute();
  assert.equal(win.location.hash, '#/climate');
  assert.equal(dismissed, 1);
});

test('saveLastRoute ignores pages that should not be restored', () => {
  const stored: Store = {};
  const { storage } = fakeBrowser('', stored);
  saveLastRoute('/mine/about');
  saveLastRoute('/welcome');
  saveLastRoute('//evil.example');
  assert.deepEqual(stored, { 'leapmore.lastRoute': '/mine/about' });
  assert.equal(storage.getItem('leapmore.lastRoute'), '/mine/about');
});

test('falls back to the cover route when no last route was stored yet', () => {
  const stored: Store = {};
  const { win } = fakeBrowser('', stored, '/mine');
  let dismissed = 0;
  Object.assign(win, { __dismissRestoreCover: () => { dismissed += 1; } });
  restoreLastRoute();
  assert.equal(win.location.hash, '#/mine');
  assert.equal(dismissed, 0);
});
