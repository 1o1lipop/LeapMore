export type ChargeDetailReading = { label: string; value: string; unit?: string };

/** Four fixed columns so the upper dividers align with the mileage strip
 * underneath; a missing reading is shown as a dash rather than dropped. */
export function chargeDetailRows(reading: {
  volts: number | null; amps: number | null; elapsed: number | null; added: number | null;
}): ChargeDetailReading[] {
  return [
    reading.volts === null
      ? { label: '电压', value: '—' }
      : { label: '电压', value: reading.volts.toFixed(1), unit: 'V' },
    reading.amps === null
      ? { label: '电流', value: '—' }
      : { label: '电流', value: reading.amps.toFixed(1), unit: 'A' },
    reading.elapsed === null
      ? { label: '充电时长', value: '—' }
      : { label: '充电时长', value: reading.elapsed.toFixed(0), unit: '分钟' },
    reading.added === null
      ? { label: '本次充入', value: '—' }
      : { label: '本次充入', value: reading.added.toFixed(2), unit: 'kWh' },
  ];
}
