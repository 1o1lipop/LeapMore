import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chargeDetailRows } from '../src/features/vehicle/chargeDetail.ts';
import { chargeSignals } from '../src/data/cloud/chargeSignals.ts';

test('charge detail panel shows voltage, current, duration and session energy', () => {
  const rows = chargeDetailRows({ volts: 220, amps: 28.6, elapsed: 8, added: 0.84 });
  assert.deepEqual(rows, [
    { label: '电压', value: '220.0', unit: 'V' },
    { label: '电流', value: '28.6', unit: 'A' },
    { label: '充电时长', value: '8', unit: '分钟' },
    { label: '本次充入', value: '0.84', unit: 'kWh' },
  ]);
  assert.ok(rows.every(row => row.label !== '充电功率'));
});

test('charge detail keeps four aligned columns and shows dashes for missing values', () => {
  const rows = chargeDetailRows({ volts: null, amps: null, elapsed: 15, added: 1.4 });
  assert.deepEqual(rows.map(row => row.label), ['电压', '电流', '充电时长', '本次充入']);
  assert.deepEqual(rows.map(row => row.value), ['—', '—', '15', '1.40']);
});

test('charge detail keeps unknown duration and energy as a dash', () => {
  const rows = chargeDetailRows({ volts: null, amps: null, elapsed: null, added: null });
  assert.deepEqual(rows, [
    { label: '电压', value: '—' },
    { label: '电流', value: '—' },
    { label: '充电时长', value: '—' },
    { label: '本次充入', value: '—' },
  ]);
});

test('charge signals only appear while charging and normalise negative current', () => {
  assert.deepEqual(chargeSignals('charging', 220, -28.6), { chargingVoltageV: 220, chargingCurrentA: 28.6 });
  assert.deepEqual(chargeSignals('charging', null, null), { chargingVoltageV: null, chargingCurrentA: null });
  assert.deepEqual(chargeSignals('unplugged', 220, 0), { chargingVoltageV: null, chargingCurrentA: null });
  assert.deepEqual(chargeSignals('plugged', 220, 5), { chargingVoltageV: null, chargingCurrentA: null });
});
