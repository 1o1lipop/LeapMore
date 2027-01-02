import { useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { Icon } from '../../ui/Icon';
import { SettingsFold } from '../settings/SettingsPage';
import type { useWidgetLayouts } from './NativeWidgetPreview';
import { fieldNames, ratios, widgetFields, widgetLayouts, widgetSizeNames } from './widgetLayout';
import type { WidgetField, WidgetSize, WidgetTuning } from './widgetLayout';

type Panel = 'fields' | 'scale';
type Readings = Record<WidgetField, string>;
type Editor = ReturnType<typeof useWidgetLayouts>;

// Only the handle takes ownership of a drag. The rest of a row scrolls normally.
// Keep the original slots until release so cancelling never publishes a new order.
function FieldList({ fields, readings, update }: {
  fields: WidgetField[]; readings: Readings; update: (fields: WidgetField[]) => void;
}) {
  const [arrows, setArrows] = useState<WidgetField>();
  const [drag, setDrag] = useState<{ from: number; to: number; delta: number; height: number }>();
  const press = useRef<{ pointer: number; from: number; y: number; height: number }>();
  const moved = useRef(false);
  const allowed = (key: WidgetField) => key !== 'mileage' || !!readings.mileage;
  const selected = fields.filter(allowed);
  const rows = [...selected, ...widgetFields.filter(field => !selected.includes(field))];

  function move(from: number, to: number) {
    if (from === to || from >= selected.length || to < 0 || to >= selected.length) return;
    const next = [...selected];
    next.splice(to, 0, ...next.splice(from, 1));
    // A restricted vehicle may share these settings with a fully authorised one.
    let i = 0;
    update(fields.map(field => allowed(field) ? next[i++] : field));
  }
  function start(event: PointerEvent<HTMLButtonElement>, index: number) {
    if (!event.isPrimary || event.button !== 0 || press.current) return;
    const height = event.currentTarget.parentElement!.getBoundingClientRect().height;
    event.currentTarget.setPointerCapture(event.pointerId);
    moved.current = false;
    press.current = { pointer: event.pointerId, from: index, y: event.clientY, height };
  }
  function follow(event: PointerEvent<HTMLButtonElement>) {
    const p = press.current;
    if (!p || p.pointer !== event.pointerId) return;
    const { from, y, height } = p;
    const delta = Math.max(-from * height, Math.min((selected.length - 1 - from) * height, event.clientY - y));
    if (!moved.current && Math.abs(event.clientY - y) < 5) return;
    moved.current = true;
    setArrows(undefined);
    setDrag({ from, to: from + Math.round(delta / height), delta, height });
  }
  function end(event: PointerEvent<HTMLButtonElement>) {
    if (press.current?.pointer !== event.pointerId) return;
    press.current = undefined;
    if (drag && event.type === 'pointerup') move(drag.from, drag.to);
    setDrag(undefined);
  }
  function offset(index: number) {
    if (!drag) return 0;
    const { from, to, delta, height } = drag;
    if (index === from) return delta;
    if (from < index && index <= to) return -height;
    if (to <= index && index < from) return height;
    return 0;
  }

  return <div className="widget-fields" data-no-tab-swipe data-reordering={!!drag || undefined}>
    {rows.map((field, i) => {
      const label = fieldNames[field], checked = selected.includes(field);
      const sortable = checked && selected.length > 1;
      return <div key={field} className="widget-field" data-field={field} data-dragging={drag?.from === i || undefined}
        style={drag ? { transform: 'translateY(' + offset(i) + 'px)' } : undefined}>
        <button type="button" role="checkbox" aria-checked={checked} aria-label={label}
          aria-description={allowed(field) ? readings[field] : '无查看权限'}
          disabled={!allowed(field)} onClick={() => {
            setArrows(undefined);
            update(checked ? fields.filter(k => k !== field) : [...fields, field]);
          }}>
          <span className="widget-tick">{checked && <Icon name="check" size={15} />}</span>
          {label}<small>{allowed(field) ? readings[field] : '无查看权限'}</small>
        </button>
        {sortable && arrows === field && <>
          <button type="button" aria-label={'上移' + label} disabled={!i} onClick={() => move(i, i - 1)}><Icon name="up" /></button>
          <button type="button" aria-label={'下移' + label} disabled={i === selected.length - 1} onClick={() => move(i, i + 1)}><Icon name="down" /></button>
        </>}
        {sortable && <button type="button" className="widget-grip" aria-label={'调整' + label + '顺序'}
          aria-expanded={arrows === field} aria-keyshortcuts="ArrowUp ArrowDown"
          onClick={e => { if (!moved.current || !e.detail) setArrows(arrows === field ? undefined : field); }}
          onKeyDown={e => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              move(i, i + (e.key === 'ArrowUp' ? -1 : 1));
            }
          }}
          onPointerDown={e => start(e, i)} onPointerMove={follow} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
          <Icon name="grip" size={22} />
        </button>}
      </div>;
    })}
    <span className="sr-only" role="status">{selected.length ? '显示顺序为' + selected.map(k => fieldNames[k]).join('、') : '仅显示基础信息'}</span>
  </div>;
}

export function WidgetEditor({ size, editor, readings }: { size: WidgetSize; editor: Editor; readings: Readings }) {
  const [panel, setPanel] = useState<Panel>();
  const { layouts, change, commit } = editor;
  const current = layouts[size];
  const defaults = widgetLayouts()[size];
  const ratio = ratios[size];
  const name = widgetSizeNames[size];
  const visible = current.fields.filter(k => k !== 'mileage' || !!readings.mileage);
  const scaled = current.upperScale !== 1 || current.buttonScale !== 1 || current.upperRatio !== defaults.upperRatio;
  function update(fields: WidgetField[]) {
    change(size, { ...current, fields });
    commit();
  }
  function slider(key: Exclude<keyof WidgetTuning, 'fields'>, label: string, min: number, max: number) {
    const split = key === 'upperRatio';
    const percent = split ? current[key] : Math.round(current[key] * 100);
    const value = split ? percent + ' / ' + (100 - percent) : percent + '%';
    return <label>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={split ? 1 : 5} value={percent}
        style={{ '--fill': (percent - min) / (max - min) * 100 + '%' } as CSSProperties}
        aria-label={label} aria-valuetext={split ? '上方 ' + percent + '%，下方 ' + (100 - percent) + '%' : value}
        onChange={e => change(size, { ...current, [key]: Number(e.currentTarget.value) / (split ? 1 : 100) })}
        onPointerUp={commit} onBlur={commit} />
      <output>{value}</output>
    </label>;
  }
  return <div className="widget-editor" role="group" aria-label={name + '卡片设置'}>
    <SettingsFold className="widget-fields-fold" icon="layers" title="显示内容"
      value={visible.length ? '已选 ' + visible.length + ' 项' : '仅基础信息'}
      open={panel === 'fields'} toggle={() => setPanel(panel === 'fields' ? undefined : 'fields')}>
      {panel === 'fields' && <div className="widget-options">
        <FieldList key={size} fields={current.fields} readings={readings} update={update} />
        <div className="widget-editor-footer">
          <button className="link" type="button" disabled={current.fields.join() === defaults.fields.join()}
            onClick={() => update(defaults.fields)}>恢复默认</button>
        </div>
      </div>}
    </SettingsFold>
    <SettingsFold className="widget-scale-fold" icon="periodFilter" title="布局调整" value={scaled ? '自定义' : '默认'}
      open={panel === 'scale'} toggle={() => setPanel(panel === 'scale' ? undefined : 'scale')}>
      {panel === 'scale' && <div className="widget-scale" role="group" aria-label={name + '卡片布局'}>
        {slider('upperScale', '上半部分缩放', 85, 115)}
        {slider('upperRatio', '上下比例', ratio.min, ratio.max)}
        {slider('buttonScale', '按钮缩放', 75, 125)}
        <div className="widget-editor-footer">
          <button type="button" className="link" disabled={!scaled}
            onClick={() => { change(size, { ...defaults, fields: current.fields }); commit(); }}>恢复默认</button>
        </div>
      </div>}
    </SettingsFold>
  </div>;
}
