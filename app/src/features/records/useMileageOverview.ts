import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useModelContext } from '../context';
import { localDay, numberOf } from '../../data/ha/measurements';
import { energyWindow } from '../../data/energyComposition';
import { chargeCycleMetrics } from '../../data/chargeCycleMetrics';
import { cloudDay } from '../../data/cloud/records';

/**
 * Home mileage strip reading the same sources as the statistics cards:
 * 总里程 = 「累计里程」(mileage summary, then odometer fallback);
 * 充电后行驶 = 「上次充电后里程」(charge cycle odometer delta).
 */
export function useMileageOverview(active: boolean) {
  const m = useModelContext();
  const mileage = m.canSee('mileage');
  const today = m.mode === 'ha' || m.simulated ? localDay(Date.now()) : cloudDay(Date.now());
  const useCloud = mileage && !!m.client && !m.expired;
  const monthStart = energyWindow('month', today).from;
  const summary = useQuery({
    queryKey: ['cloud', 'mileage-summary', m.cloudKey, monthStart],
    queryFn: ({ signal }) => m.readCloudVehicle(signal, live => live.getMileageSummary(m.vehicleId, signal)),
    enabled: active && useCloud, retry: false, staleTime: 300_000,
  });

  const readCharges = m.live && (m.mode !== 'backend' || m.ha.autoSync || m.usesPhone);
  const waitingForCharges = readCharges && m.cloudRecords.awaitingOfficialCharges;

  const liveTrip = (m.usesPhone && m.cloudRecords.activeTrip) || (m.usesHA && m.ha.activeTrip) || undefined;
  const cycle = useMemo(() => mileage ? chargeCycleMetrics(m.records.charges, m.records.trips,
    liveTrip ? { ...liveTrip.record, distanceKm: liveTrip.distanceKm } : undefined, [
      { history: m.cloudRecords.frames, current: m.current.reportedAt ? [{ at: m.current.reportedAt,
        changed: ['odometer'], data: { odometer: m.current.odometer } }] : [] },
      ...(m.usesHA && m.ha.connected ? [{ history: m.ha.frames, current: m.ha.currentFrames }] : []),
    ]) : null, [mileage, m.records, liveTrip, m.cloudRecords.frames, m.current.reportedAt, m.current.odometer,
    m.usesHA, m.ha.connected, m.ha.frames, m.ha.currentFrames]);

  const haReading = m.usesHA && mileage ? m.ha.currentReading : undefined;
  const totalKm = summary.data?.totalKm ?? m.current.odometer ?? numberOf(haReading?.odometer);
  return {
    mileage,
    totalKm,
    totalPending: summary.isLoading,
    sinceChargeKm: cycle?.km.value ?? null,
    sinceChargePending: m.tripsLoading || waitingForCharges,
  };
}
