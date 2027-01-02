import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chargeEstimate } from '../src/data/chargeEstimate.ts';

const reading = { soc: 42, power: 6.3 };

test('优先使用车辆上报的剩余时间，无需已知充电上限和电池容量', () => {
  assert.deepEqual(chargeEstimate({ ...reading, remainingChargeMinutes: 38 }, 90, 55),
    { minutes: 38, source: 'vehicle', target: 90 });
  assert.deepEqual(chargeEstimate({ soc: null, power: null, remainingChargeMinutes: 14 }, null, null),
    { minutes: 14, source: 'vehicle', target: null });
});

test('缺少有效上报时按当前电池功率估至设定上限，不重复扣除充电损耗', () => {
  for (const remainingChargeMinutes of [null, undefined, 0, -1, 65535, NaN]) {
    assert.deepEqual(chargeEstimate({ ...reading, remainingChargeMinutes }, 90, 55),
      { minutes: 252, source: 'power', target: 90 });
  }
  assert.equal(chargeEstimate({ soc: 79.9, power: 48 }, 80, 55)?.minutes, 1);
  assert.equal(chargeEstimate({ soc: 80, power: 1 }, 80, 55)?.source, 'reached');
});

test('没有可靠的目标、电量、容量或功率时不编造剩余时长', () => {
  assert.equal(chargeEstimate(reading, null, 55), null);
  assert.equal(chargeEstimate(reading, 90, null), null);
  assert.equal(chargeEstimate({ ...reading, soc: null }, 90, 55), null);
  for (const power of [null, 0, -1, NaN, Infinity]) assert.equal(chargeEstimate({ ...reading, power }, 90, 55), null);
});
