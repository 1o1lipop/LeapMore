import type { CarState } from '../types.ts';

/** Charge voltage (V) and current (A) are only meaningful while charging; a
 * vehicle that reports no meter values leaves them null so the UI hides them. */
export function chargeSignals(charging: CarState['charging'], voltage: number | null, current: number | null) {
  if (charging !== 'charging') return { chargingVoltageV: null, chargingCurrentA: null };
  return {
    chargingVoltageV: voltage,
    chargingCurrentA: current === null ? null : Math.abs(current),
  };
}
