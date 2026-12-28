export const tirePositions = ['左前', '右前', '左后', '右后'] as const;

export function isPressureReading(n: number | null | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

// Keep the telemetry order (front-left, front-right, rear-left, rear-right)
// explicit so the home tile and the detail view can never swap left/right.
export function tireRows(readings: readonly (number | null | undefined)[]) {
  const four = tirePositions.map((label, index) => {
    const reading = readings[index];
    return { label, value: isPressureReading(reading) ? reading : null };
  });
  return [[four[0], four[1]], [four[2], four[3]]] as const;
}

export function tireSummary(readings: readonly (number | null)[], range: { min: number; max: number }) {
  const reported = readings.slice(0, 4).filter(isPressureReading);
  return {
    lowest: reported.length ? Math.min(...reported) : null,
    alert: reported.some(n => n < range.min || n > range.max),
  };
}
