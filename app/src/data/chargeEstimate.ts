import { estimateSocEnergy, socPercent } from './vehicleEnergy.ts';

type ChargeReading = {
  remainingChargeMinutes?: number | null;
  soc: number | null;
  power: number | null;
};

export function chargeEstimate(reading: ChargeReading, limit: number | null, capacityKwh: number | null) {
  const soc = socPercent(reading.soc);
  const target = socPercent(limit);
  const { remainingChargeMinutes: reported, power } = reading;
  // The car can account for tapering and balancing, even when no plan is available.
  if (reported != null && reported > 0 && reported < 0xffff) {
    return { minutes: Math.ceil(reported), source: 'vehicle' as const,
      target: target && (soc === null || soc < target) ? target : null };
  }
  if (target && soc !== null && soc >= target) return { minutes: 0, source: 'reached' as const, target };
  // Signals 1177 × 1178 give battery-side power. Grid charging losses are
  // already excluded, so don't apply the tariff's charging efficiency again.
  const kwh = estimateSocEnergy(soc, target, capacityKwh);
  if (!kwh || kwh < 0 || !Number.isFinite(kwh) || !power || power < 0 || !Number.isFinite(power)) return null;
  const minutes = Math.ceil(kwh * 60 / power);
  return Number.isSafeInteger(minutes) ? { minutes, source: 'power' as const, target } : null;
}
