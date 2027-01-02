export class WidgetValues {
  dimension: number = 2;
  fontScale: number = 1;
  upperScale: number = 1;
  upperRatio: number = 0;
  buttonScale: number = 1;
  fields: string[] = [];
  vehicleName: string = '';
  vehicleArt: string = '';
  simulated: boolean = false;
  canLocate: boolean = false;
  mapImage: string = '';
  reportTime: string = '';
  tireBars: string[] = [];
  tireAlert: boolean = false;
  range: string = '— km';
  electricRange: string = '';
  fuelRange: string = '';
  rangeLabel: string = '续航';
  soc: string = '—';
  fuel: string = '';
  charging: string = '状态未知';
  chargeStatus: string = '';
  state: string = '待同步';
  stale: boolean = true;
  sentry: boolean = false;
  power: string = '';
  locked: string = '—';
  inside: string = '—';
  odometer: string = '';
  colorScheme: string = 'system';
  lockAction: string = '解锁';
  climateOn: boolean = false;
  trunkOpen: boolean = false;
  canLock: boolean = false;
  canControl: boolean = false;
  canTrunk: boolean = false;
  canFind: boolean = false;
  directTarget: string = '';
  directFeedback: string = '';
  directLock: string = '';
  directClimate: string = '';
  directTrunk: string = '';
  directFind: string = '';
}

// The host may restore a missing or outdated binding before the provider
// publishes its first frame. Keep that state readable and non-interactive.
export function decodeWidget(snapshot: string): WidgetValues {
  if (snapshot) {
    try {
      const value = JSON.parse(snapshot) as WidgetValues;
      if ([2, 3, 4].includes(value.dimension) && Array.isArray(value.fields) && Array.isArray(value.tireBars) &&
          typeof value.range === 'string' && typeof value.vehicleName === 'string' &&
          typeof value.canLock === 'boolean' && typeof value.canControl === 'boolean' &&
          typeof value.canTrunk === 'boolean' && typeof value.canFind === 'boolean') return value;
    } catch {}
  }
  return new WidgetValues();
}
