import sizes from '../../data/widgetLayout.json';

export const widgetSizes = ['small', 'medium', 'large'] as const;
export type WidgetSize = typeof widgetSizes[number];
export const widgetSizeNames = { small: '小号', medium: '中号', large: '大号' };
export const fieldNames = { tires: '胎压', doors: '车门', temperature: '车温', mileage: '里程' };
export type WidgetField = keyof typeof fieldNames;
export const widgetFields = Object.keys(fieldNames) as WidgetField[];
export type WidgetTuning = { upperScale: number; upperRatio: number; buttonScale: number; fields: WidgetField[] };
export type WidgetLayouts = Record<WidgetSize, WidgetTuning>;

export const ratios = sizes.ratios;

export function widgetLayouts(saved?: Partial<WidgetLayouts>, legacyScale = 1): WidgetLayouts {
  function clamp(value: number | undefined, min: number, max: number, fallback: number) {
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
  }
  function forSize(size: WidgetSize): WidgetTuning {
    const current = saved?.[size];
    const ratio = ratios[size];
    // An explicitly empty selection hides every optional field, even on a large card.
    const fields = Array.isArray(current?.fields) ? current.fields : size === 'large' ? widgetFields : [];
    return {
      upperScale: clamp(current?.upperScale ?? legacyScale, .85, 1.15, 1),
      upperRatio: Math.round(clamp(current?.upperRatio, ratio.min, ratio.max, ratio.standard)),
      buttonScale: clamp(current?.buttonScale, .75, 1.25, 1),
      fields: [...new Set(fields.filter(field => widgetFields.includes(field)))],
    };
  }
  return { small: forSize('small'), medium: forSize('medium'), large: forSize('large') };
}

// Give the full cell to the tap target. Fit the badge and caption inside it
// even when the launcher is shorter than the reference preview.
export function widgetBar(family: WidgetSize, width: number, height: number,
  layout: ReturnType<typeof widgetLayout>, tuning: WidgetTuning) {
  const small = family === 'small';
  const cell = Math.max(48, (width - layout.side * 2) / (small ? 2 : 4));
  const bar = Math.max(48, Math.min(height - ratios[family].minOverview,
    Math.round(height * (100 - tuning.upperRatio) / 100)));
  const scale = Math.min(tuning.buttonScale,
    (cell - (small ? 8 : 4)) / (layout.badge + (small ? 2 * layout.label : 0)),
    (bar - 3) / (layout.badge + (small ? 0 : 1.4 * layout.label)));
  const label = Math.max(9, Math.round(layout.label * scale));
  const badge = Math.round(layout.badge * scale);
  return { bar, label, badge, icon: Math.round(layout.icon * scale) };
}

// Native sync compiles this same table to platform values. Inputs are logical units,
// so display zoom is already reflected in width and height, never applied twice.
export function widgetLayout(family: WidgetSize, width: number, height: number, fontScale: number) {
  const reserve = sizes.fontReserve;
  const extra = Math.max(0, Math.min(reserve.maxScale, fontScale) - 1);
  const w = width - reserve.width * extra, h = height - reserve.height * extra;
  const rows = sizes[family];
  const fits = (row: typeof rows[number]) => w >= row.width && h >= row.height;
  const tier = fits(rows[2]) ? 2 : fits(rows[1]) ? 1 : 0;
  const tight = h < sizes.shortMedium.height;
  const row = tight && family === 'medium' ? sizes.shortMedium : rows[tier];
  return { ...row, tier, tight };
}
