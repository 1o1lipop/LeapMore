import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultHapticStrength, hapticStrengthLabels, hapticStrengths, hapticVibrate,
  readHapticStrength, setHapticStrength,
} from '../src/ui/haptics.ts';

const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
};

const pulses: Array<number | number[]> = [];
Object.defineProperty(globalThis.navigator, 'vibrate', {
  configurable: true, writable: true,
  value: (pattern: number | number[]) => { pulses.push(pattern); return true; },
});

test('haptic strength defaults to medium and persists a valid choice', () => {
  store.clear();
  assert.equal(defaultHapticStrength, 'medium');
  assert.equal(readHapticStrength(), 'medium');
  for (const strength of hapticStrengths) {
    setHapticStrength(strength);
    assert.equal(readHapticStrength(), strength);
  }
  store.set('leapmore.hapticStrength', '"extreme"');
  assert.equal(readHapticStrength(), 'medium');
  store.set('leapmore.hapticStrength', 'not-json');
  assert.equal(readHapticStrength(), 'medium');
  assert.deepEqual(Object.keys(hapticStrengthLabels), [...hapticStrengths]);
});

test('vibration strength scales the pattern and closes fully at off', () => {
  store.clear();
  pulses.length = 0;
  setHapticStrength('off');
  hapticVibrate('press');
  assert.equal(pulses.length, 0);

  setHapticStrength('light');
  hapticVibrate('press');
  hapticVibrate('tick');
  hapticVibrate('commit');
  assert.deepEqual(pulses, [8, 4, [6, 14, 7]]);

  pulses.length = 0;
  setHapticStrength('medium');
  hapticVibrate('press');
  hapticVibrate('commit');
  assert.deepEqual(pulses, [14, [10, 24, 12]]);

  pulses.length = 0;
  setHapticStrength('strong');
  hapticVibrate('press');
  hapticVibrate('tick');
  hapticVibrate('commit');
  assert.deepEqual(pulses, [21, 11, [15, 36, 18]]);
  setHapticStrength('medium');
});
