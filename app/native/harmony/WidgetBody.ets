import { WidgetLayout } from './WidgetLayout';
import { WidgetValues } from './WidgetValues';
import { WidgetIcons } from './WidgetIcons';

// A single object literal binds an ArkUI @Builder argument by reference.
// Positional arguments capture the placeholder on the first launcher frame.
interface ActionOptions {
  key: string;
  label: string;
  direct: string;
  enabled: boolean;
  active: boolean;
  image: Resource;
}
interface Reading { label: string; value: string; }
interface FieldList { fields: string[]; }

// Shared by the FormExtension and an offscreen ArkUI builder. The latter
// receives no action dispatcher and never touches form storage.
@Component
export struct WidgetBody {
  @Prop @Watch('refreshLayout') data: WidgetValues = new WidgetValues();
  initialWidth: number = 0;
  initialHeight: number = 0;
  dispatch: (key: string, direct: string) => void = () => {};

  @State private measuredWidth: number = 0;
  @State private measuredHeight: number = 0;
  @State private metrics: WidgetLayout = new WidgetLayout(2, 156, 156, 1);

  aboutToAppear(): void {
    this.measuredWidth = this.initialWidth;
    this.measuredHeight = this.initialHeight;
    this.refreshLayout();
  }

  // ArkUI can omit custom struct getters from the generated ViewPU, leaving
  // undefined dimensions and colors in both the launcher and the app preview.
  private upperScale(): number {
    const limit = this.inlineRows() > 0 && this.cardHeight() - this.barHeight() < 80 ? 1 : 1.15;
    return Number.isFinite(this.data.upperScale) ? Math.min(limit, Math.max(0.85, this.data.upperScale)) : 1;
  }

  // Lay out within the usable upper rectangle first. The button bar and its
  // hit targets stay outside this transform, even at a larger scale.
  private upperSize(): string { return (100 / this.upperScale()) + '%'; }
  private cardWidth(): number { return this.measuredWidth || (this.small() ? 156 : 328); }
  private cardHeight(): number { return this.measuredHeight || (this.large() ? 328 : 156); }
  private barHeight(): number {
    const ratio = this.data.upperRatio || this.metrics.defaultRatio;
    return Math.max(48, Math.min(this.cardHeight() - this.metrics.minOverview, Math.round(this.cardHeight() * (100 - ratio) / 100)));
  }

  private buttonScale(): number {
    const cell = (this.cardWidth() - this.metrics.side * 2) / (this.small() ? 2 : 4);
    const horizontal = (cell - (this.small() ? 8 : 4)) / (this.metrics.badge + (this.small() ? 2 * this.metrics.label : 0));
    const vertical = (this.barHeight() - 3) / (this.metrics.badge + (this.small() ? 0 : 1.4 * this.metrics.label));
    return Math.min(horizontal, vertical, Math.min(1.25, Math.max(0.75, this.data.buttonScale)));
  }

  private badge(): number { return this.metrics.badge * this.buttonScale(); }
  private buttonLabel(): number { return Math.max(9, this.metrics.label * this.buttonScale()); }
  private bottom(): number { return this.metrics.tight ? 1 : this.compact() ? 3 : 5; }
  private bodyWidth(): number { return (this.cardWidth() - 2 * this.metrics.contentSide) / this.upperScale(); }
  private bodyHeight(): number { return (this.cardHeight() - this.barHeight() - this.metrics.top - this.bottom()) / this.upperScale(); }
  private detailRoom(): number { return this.bodyHeight() - this.summaryHeight() - (this.compact() ? 18 : 22); }
  private chipGap(): number { return this.detailRoom() >= 130 ? 4 : 2; }
  private chipHeight(): number { return Math.max(14, Math.min(30, (this.detailRoom() - 3 * this.chipGap()) / 5.5)); }
  private chipInset(): number { return this.bodyWidth() < 230 ? 5 : 9; }
  private chipLabel(): number { return Math.min(this.detailLabel(), Math.max(8, this.detailValue() * 0.84)); }

  // The first frame uses typical card dimensions. The root's onSizeChange
  // supplies the actual form size in vp, independent of launcher position.
  private selectLayout(): WidgetLayout {
    return new WidgetLayout(this.data.dimension, this.cardWidth(), this.cardHeight(), this.data.fontScale);
  }

  private refreshLayout(): void {
    this.metrics = this.selectLayout();
  }

  private resize(size: SizeOptions): void {
    const width = Number(size.width), height = Number(size.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
    if (width === this.measuredWidth && height === this.measuredHeight) return;
    this.measuredWidth = width;
    this.measuredHeight = height;
    const next = this.selectLayout();
    // Within one family only crossing a breakpoint changes the rule table.
    if (next.tier !== this.metrics.tier || next.tight !== this.metrics.tight) this.metrics = next;
  }

  private small(): boolean { return this.data.dimension === 2; }
  private large(): boolean { return this.data.dimension === 4; }
  private hasArt(): boolean { return this.data.vehicleArt === 'c10' || this.data.vehicleArt === 'b10'; }
  private showTime(): boolean {
    return !this.small() && !this.metrics.tight && !(this.compact() && this.data.sentry) && !!this.data.reportTime && !this.data.directFeedback;
  }
  private liveMap(): boolean { return this.large() && this.data.canLocate && !this.data.simulated && !!this.data.mapImage; }
  private demoMap(): boolean { return this.large() && this.data.canLocate && this.data.simulated; }
  private inlineRows(): number {
    return this.large() || !this.data.fields.length ? 0 : this.small() && this.data.fields.length > 2 ? 2 : 1;
  }
  private inlineHeight(): number {
    return Math.max(12, Math.min(this.small() ? 20 : 24, (this.bodyHeight() - 35) / Math.max(1, this.inlineRows()) - 2));
  }
  private condensed(): boolean {
    return this.inlineRows() > 0 && this.bodyHeight() - (this.compact() ? 14 : 16) - this.inlineRows() * (this.inlineHeight() + 2) < 35;
  }
  private columnSplit(): number {
    const fields = this.data.fields;
    return fields[0] === 'tires' ? 1 : fields[fields.length - 1] === 'tires' ? fields.length - 1 : Math.ceil(fields.length / 2);
  }
  private compact(): boolean { return this.metrics.tier === 0; }
  private splitRange(): boolean { return !this.small() && !!this.data.electricRange && !!this.data.fuelRange; }
  private detailLabel(): number { return this.compact() ? 10 : this.metrics.tier === 2 ? 12 : 11; }
  private detailValue(): number { return Math.max(9, Math.min(this.compact() ? 12 : 14, this.chipHeight() * 0.69, this.bodyWidth() / 18)); }
  private socSize(): number {
    return this.small() ? (this.compact() ? 12 : 14) : (this.compact() ? 14 : 16);
  }
  private rangeSize(): number { return this.metrics.range; }
  private summaryHeight(): number { return Math.max(40, Math.min(this.compact() ? 52 : 66, this.bodyHeight() * 0.28)); }
  private actionGap(): number { return this.small() ? 3 : this.metrics.tight ? 1 : 2; }
  private titleSize(): number { return this.small() ? (this.compact() ? 11 : 12) : this.compact() ? 12 : this.large() ? 15 : 13; }
  private scheme(light: Resource, dark: Resource, automatic: Resource): Resource {
    return this.data.colorScheme === 'dark' ? dark : this.data.colorScheme === 'light' ? light : automatic;
  }
  private surface(): Resource { return this.scheme($r('app.color.widget_surface_light'), $r('app.color.widget_surface_dark'), $r('app.color.widget_surface')); }
  private tile(): Resource { return this.scheme($r('app.color.widget_tile_light'), $r('app.color.widget_tile_dark'), $r('app.color.widget_tile')); }
  private ink(): Resource { return this.scheme($r('app.color.widget_ink_light'), $r('app.color.widget_ink_dark'), $r('app.color.widget_ink')); }
  private muted(): Resource { return this.scheme($r('app.color.widget_muted_light'), $r('app.color.widget_muted_dark'), $r('app.color.widget_muted')); }
  private accent(): Resource { return this.scheme($r('app.color.widget_accent_light'), $r('app.color.widget_accent_dark'), $r('app.color.widget_accent')); }
  private selected(): Resource { return this.scheme($r('app.color.widget_selected_light'), $r('app.color.widget_selected_dark'), $r('app.color.widget_selected')); }
  private overviewColor(): Resource { return this.scheme($r('app.color.widget_overview_light'), $r('app.color.widget_overview_dark'), $r('app.color.widget_overview')); }
  private overviewClear(): Resource { return this.scheme($r('app.color.widget_overview_clear_light'), $r('app.color.widget_overview_clear_dark'), $r('app.color.widget_overview_clear')); }
  private sentryInk(): Resource { return this.scheme($r('app.color.widget_sentry_light'), $r('app.color.widget_sentry_dark'), $r('app.color.widget_sentry')); }
  private chargeActive(): boolean { return this.data.chargeStatus === 'charging' || this.data.chargeStatus === 'done'; }
  private chargeInk(): Resource { return this.chargeActive() ? this.accent() : this.data.chargeStatus === 'plugged' ? this.ink() : this.muted(); }

  private socIcon(): Resource {
    if (this.condensed() && this.data.chargeStatus === 'charging') return WidgetIcons.plug_power(this.data.colorScheme);
    return this.data.soc === '—' ? WidgetIcons.battery_muted(this.data.colorScheme) : WidgetIcons.battery_power(this.data.colorScheme);
  }
  private socIconSize(): number { return this.small() || this.condensed() ? 15 : 21; }
  private chargeIcon(): Resource {
    if (this.chargeActive()) return WidgetIcons.plug_accent(this.data.colorScheme);
    return this.data.chargeStatus === 'plugged' ? WidgetIcons.plug_ink(this.data.colorScheme) : WidgetIcons.plug_muted(this.data.colorScheme);
  }

  @Builder action(options: ActionOptions) {
    Flex({ direction: this.small() ? FlexDirection.Row : FlexDirection.Column,
      justifyContent: FlexAlign.Center, alignItems: ItemAlign.Center }) {
      Row() {
        Image(options.image).objectFit(ImageFit.Contain)
          .width(this.metrics.icon * this.buttonScale()).height(this.metrics.icon * this.buttonScale())
      }.width(this.badge()).height(this.badge()).borderRadius(this.badge() / 2).flexShrink(0)
        .margin({ right: this.small() ? this.actionGap() : 0, bottom: this.small() ? 0 : this.actionGap() })
        .backgroundColor(options.active ? this.selected() : this.tile()).justifyContent(FlexAlign.Center)
      Text(options.label).fontSize(this.buttonLabel()).minFontSize(8).maxFontSize(this.buttonLabel())
        .constraintSize({ maxHeight: this.small() ? this.badge() : this.barHeight() - this.badge() - this.actionGap() })
        .fontWeight(FontWeight.Medium).fontColor(options.active ? this.accent() : this.ink()).maxLines(1)
    }.layoutWeight(1).height(this.barHeight()).opacity(options.enabled ? 1 : 0.52)
      .accessibilityGroup(true).accessibilityText(options.label)
      .onClick(() => {
        if (options.enabled) this.dispatch(options.key, options.direct);
      })
  }

  @Builder distance() {
    Text(this.data.range.endsWith(' km') ? this.data.range.slice(0, -3).trim() : this.data.range)
      .fontColor(this.ink()).fontWeight(FontWeight.Bold).fontSize(this.rangeSize())
      .minFontSize(13).maxFontSize(this.rangeSize()).maxLines(1).flexShrink(1)
      .accessibilityText(this.data.rangeLabel + ' ' + this.data.range)
    if (this.data.range.endsWith(' km')) {
      Text('km').fontSize(this.small() ? 9 : 12)
        .margin({ bottom: this.small() ? 3 : 5 }).fontColor(this.muted()).accessibilityLevel('no')
    }
  }

  @Builder socText() {
    Text(this.data.soc).fontSize(this.socSize()).minFontSize(9).maxFontSize(this.socSize())
      .flexShrink(1).fontWeight(FontWeight.Medium).fontColor(this.ink()).maxLines(1).accessibilityText('电量 ' + this.data.soc)
  }

  @Builder charge() {
    Text(this.data.power || this.data.charging).fontSize(this.small() ? this.detailLabel() + 1 : 11).minFontSize(8).maxFontSize(this.small() ? this.detailLabel() + 1 : 11)
      .flexShrink(1).fontColor(this.chargeInk()).maxLines(1).accessibilityText(this.data.charging + ' ' + this.data.power)
  }

  @Builder sentryBadge() {
    Row({ space: 3 }) {
      Row() {}.width(5).height(5).borderRadius(3).backgroundColor(this.sentryInk()).accessibilityLevel('no')
      Text('哨兵模式').fontSize(this.small() ? 9 : 11).fontColor(this.sentryInk()).fontWeight(FontWeight.Medium).maxLines(1)
    }
  }

  @Builder header() {
    Row({ space: this.small() ? 3 : 5 }) {
      if (!this.small() || !this.data.directFeedback || this.data.directFeedback.length <= 6) {
        Text(this.data.vehicleName || 'LeapMore').layoutWeight(1).maxLines(1).fontSize(this.titleSize())
          .minFontSize(9).maxFontSize(this.titleSize()).fontWeight(FontWeight.Medium).fontColor(this.ink())
      }
      if (this.showTime()) {
        this.timestamp()
      }
      if (this.data.sentry) { this.sentryBadge() }
      if (!this.small() || !this.data.sentry || this.data.state !== '已驻车' || this.data.directFeedback) {
        Row() {}.width(5).height(5).borderRadius(3).accessibilityLevel('no')
          .backgroundColor(!this.data.stale && (this.data.state === '已驻车' || this.data.state === '行驶中') ? this.accent() : this.muted())
        Text(this.data.state).layoutWeight(this.data.directFeedback ? 3 : 0).fontColor(this.data.directFeedback ? this.ink() : this.muted())
          .fontSize(this.small() ? 9 : 11).minFontSize(8).maxFontSize(this.small() ? 9 : 11).maxLines(this.data.directFeedback ? 2 : 1)
      }
    }.width('100%')
  }

  @Builder timestamp() {
    Text(this.data.reportTime + (this.compact() ? '' : ' 更新')).fontColor(this.muted()).fontSize(10)
      .maxLines(1).accessibilityText('车况上报时间 ' + this.data.reportTime)
  }

  @Builder vehicleImage(width: string) {
    Image(this.data.vehicleArt === 'c10' ? $r('app.media.widget_vehicle_c10') : $r('app.media.widget_vehicle_b10'))
      .width(width).height('100%').objectFit(ImageFit.Contain).accessibilityLevel('no')
  }

  @Builder overview() {
    Row({ space: this.small() ? 2 : 6 }) {
      Column() {
        if (!this.condensed() && this.splitRange()) {
          Text('电 ' + this.data.electricRange.replace(' km', '') + ' · 油 ' + this.data.fuelRange)
            .fontSize(this.detailLabel()).minFontSize(8).maxFontSize(this.detailLabel()).maxLines(1).fontColor(this.muted())
            .accessibilityText('纯电续航 ' + this.data.electricRange + '，燃油续航 ' + this.data.fuelRange)
        } else if (!this.condensed()) {
          Text(this.data.rangeLabel === '续航' ? '剩余续航' : this.data.rangeLabel)
            .fontSize(this.detailLabel()).minFontSize(8).maxFontSize(this.detailLabel()).maxLines(1).fontColor(this.muted())
        }
        Row({ space: 2 }) {
          this.distance()
        }.width('100%').layoutWeight(1).constraintSize({ maxHeight: this.rangeSize() * 1.2 }).alignItems(VerticalAlign.Bottom)
      }.height('100%').layoutWeight(1).alignItems(HorizontalAlign.Start).justifyContent(FlexAlign.Center)
      // Let the readings use the full width when the launcher compresses the form.
      if (!this.small() && !this.compact() && this.hasArt()) { this.vehicleImage('29%') }
      Column({ space: this.metrics.tight || (this.large() && !!this.data.fuel) ? 1 : 4 }) {
        Row({ space: 2 }) {
          Image(this.socIcon()).width(this.socIconSize()).height(this.socIconSize()).objectFit(ImageFit.Contain)
          this.socText()
        }.width('100%').justifyContent(FlexAlign.End)
        if (this.large() && this.data.fuel) {
          Row({ space: 2 }) {
            Image(WidgetIcons.fuel_fuel(this.data.colorScheme)).width(12).height(12).objectFit(ImageFit.Contain)
            Text(this.data.fuel).fontSize(this.detailLabel()).fontColor(this.muted()).maxLines(1)
              .accessibilityText('油量 ' + this.data.fuel)
          }.width('100%').justifyContent(FlexAlign.End)
        }
        if (!this.condensed()) {
          Row({ space: 2 }) {
            Image(this.chargeIcon()).width(this.small() ? 11 : 14).height(this.small() ? 11 : 14).objectFit(ImageFit.Contain)
            this.charge()
          }.width('100%').justifyContent(FlexAlign.End)
        }
      }.width(this.small() ? '46%' : '30%').alignItems(HorizontalAlign.End)
    }.width('100%').layoutWeight(1)
  }

  @Builder pressure(label: string, index: number) {
    Row({ space: 3 }) {
      Text(label).fontSize(this.chipLabel()).fontColor(this.muted()).maxLines(1)
      Text(this.data.tireBars[index] || '—').layoutWeight(1).textAlign(TextAlign.End).fontSize(this.detailValue()).minFontSize(9).maxFontSize(this.detailValue()).fontWeight(FontWeight.Bold).fontColor(this.ink()).maxLines(1)
    }.layoutWeight(1).accessibilityGroup(true)
  }

  @Builder metric(reading: Reading) {
    Row({ space: 4 }) {
      Text(reading.label).fontSize(this.chipLabel()).fontColor(this.muted()).maxLines(1)
      Text(reading.value).layoutWeight(1).textAlign(TextAlign.End).fontSize(this.detailValue()).minFontSize(9).maxFontSize(this.detailValue())
        .maxLines(1).fontWeight(FontWeight.Medium).fontColor(this.ink())
    }.width('100%').height(this.chipHeight()).padding({ left: this.chipInset(), right: this.chipInset() })
      .borderRadius(this.chipHeight() / 2).backgroundColor(this.surface()).accessibilityGroup(true)
  }

  @Builder pressures() {
    Column() {
      Row() {
        Text(this.data.tireAlert ? '胎压异常' : '胎压').fontSize(this.chipLabel())
          .fontColor(this.data.tireAlert ? this.sentryInk() : this.muted()).maxLines(1)
        Text('bar').fontSize(this.chipLabel()).fontColor(this.muted())
      }.width('100%').justifyContent(FlexAlign.SpaceBetween)
      Row({ space: 4 }) {
        this.pressure('左前', 0)
        this.pressure('右前', 1)
      }.width('100%')
      Row({ space: 4 }) {
        this.pressure('左后', 2)
        this.pressure('右后', 3)
      }.width('100%')
    }.width('100%').height(this.chipHeight() * 2.5).justifyContent(FlexAlign.SpaceEvenly)
      .padding({ left: this.chipInset(), right: this.chipInset() }).borderRadius(13).backgroundColor(this.surface())
  }

  @Builder readings(list: FieldList) {
    Column({ space: this.chipGap() }) {
      ForEach(list.fields, (field: string) => {
        if (field === 'tires') {
          this.pressures()
        } else if (field === 'doors') {
          this.metric({ label: '车门', value: this.data.locked === '锁状态未知' ? '—' : this.data.locked })
        } else if (field === 'temperature') {
          this.metric({ label: '车温', value: this.data.inside })
        } else if (field === 'mileage' && !!this.data.odometer) {
          this.metric({ label: '里程', value: this.data.odometer })
        }
      }, (field: string) => field)
    }.layoutWeight(1)
  }

  private inlineText(key: string, count: number): string {
    const width = (this.bodyWidth() + 10 - 3 * (count - 1)) / count;
    const tiny = width < 56;
    const withUnit = width >= 79 || tiny;
    if (key === 'tires') {
      if (this.data.tireAlert) return '胎压 异常';
      let lowest = Infinity;
      for (const bar of this.data.tireBars) {
        const n = Number(bar);
        if (bar && Number.isFinite(n) && n >= 0) lowest = Math.min(lowest, n);
      }
      return (tiny ? '' : '胎压 ') + (Number.isFinite(lowest) ? lowest.toFixed(2) : '—') + (withUnit ? ' bar' : '');
    }
    if (key === 'doors') return (tiny ? '' : '车门 ') + (this.data.locked === '锁状态未知' ? '—' : this.data.locked);
    if (key === 'temperature') return (tiny ? '' : '车温 ') + this.data.inside.replace('.0℃', '℃');
    const distance = this.data.odometer.replace(' km', '');
    return (tiny ? '' : '里程 ') + (width < 79 ? distance.replace(/,/g, '') : distance) + (withUnit ? ' km' : '');
  }

  @Builder inlineRow(list: FieldList) {
    Row({ space: 3 }) {
      ForEach(list.fields, (key: string) => {
        Text(this.inlineText(key, list.fields.length))
          .layoutWeight(1).height(this.inlineHeight()).textAlign(TextAlign.Center).maxLines(1)
          .minFontSize(7).maxFontSize(Math.min(this.small() ? 10 : 12, this.inlineHeight() * 0.65))
          .fontWeight(FontWeight.Medium).fontColor(key === 'tires' && this.data.tireAlert ? this.sentryInk() : this.ink())
          .padding({ left: 2, right: 2 }).borderRadius(this.inlineHeight() / 2).backgroundColor(this.surface())
      }, (key: string) => key)
    }.width(this.bodyWidth() + 10).height(this.inlineHeight()).margin({ top: 2 })
  }

  @Builder roads() {
    Image(this.liveMap() ? this.data.mapImage : (this.scheme($r('app.media.widget_roads_light'), $r('app.media.widget_roads_dark'), $r('app.media.widget_roads'))))
      .width('100%').height('100%').objectFit(ImageFit.Cover).accessibilityLevel('no')
    Row() {}.width('100%').height('100%').opacity(0.95).accessibilityLevel('no')
      .linearGradient({ direction: GradientDirection.Right,
        colors: [[this.overviewColor(), 0], [this.overviewColor(), 0.47], [this.overviewClear(), 0.76]] })
    Row() {}.width('100%').height('57%').accessibilityLevel('no')
      .linearGradient({ direction: GradientDirection.Bottom,
        colors: [[this.overviewColor(), 0], [this.overviewColor(), 0.46], [this.overviewClear(), 1]] })
  }

  @Builder exampleLocation() {
    Column() {
      // Center within the free space below the vehicle and above the caption.
      Stack({ alignContent: Alignment.Center }) {
        Row() {}.width(36).height(36).borderRadius(18).backgroundColor('#304578A3')
        Row() {
          Image($r('app.media.widget_icon_car_white')).width(16).height(16).objectFit(ImageFit.Contain)
        }.width(26).height(26).justifyContent(FlexAlign.Center).backgroundColor('#4578A3')
          .border({ width: 1, color: Color.White, radius: 13 })
      }.width('100%').layoutWeight(1)
      Column({ space: 1 }) {
        Text('世纪公园 ›').fontSize(11).fontWeight(FontWeight.Medium).fontColor(this.ink()).maxLines(1)
        Text('演示位置').fontSize(10).fontColor(this.muted()).maxLines(1)
      }.alignItems(HorizontalAlign.Start).padding({ left: 8, right: 8, top: 5, bottom: 5 })
        .margin({ bottom: 6 }).backgroundColor(this.surface()).borderRadius(8)
    }.layoutWeight(1).height('100%')
      .accessibilityGroup(true).accessibilityText('查看车辆演示位置，世纪公园').onClick(() => this.dispatch('location', ''))
  }

  @Builder liveLocation() {
    Column() {
      Column({ space: 1 }) {
        Text(this.data.stale ? '缓存位置 ›' : '车辆位置 ›').fontSize(11).fontWeight(FontWeight.Medium).fontColor(this.ink()).maxLines(1)
        Text('高德地图').fontSize(10).fontColor(this.muted()).maxLines(1)
      }.alignItems(HorizontalAlign.Start).padding({ left: 8, right: 8, top: 5, bottom: 5 })
        .margin({ bottom: 6 }).backgroundColor(this.surface()).borderRadius(8)
    }.layoutWeight(1).height('100%').justifyContent(FlexAlign.End)
      .accessibilityGroup(true).accessibilityText('查看车辆位置').onClick(() => this.dispatch('location', ''))
  }

  @Builder details() {
    Row({ space: 8 }) {
      if (this.liveMap()) {
        this.readings({ fields: this.data.fields })
        this.liveLocation()
      } else if (this.demoMap()) {
        this.readings({ fields: this.data.fields })
        this.exampleLocation()
      } else if (this.data.fields.length > 1) {
        this.readings({ fields: this.data.fields.slice(0, this.columnSplit()) })
        this.readings({ fields: this.data.fields.slice(this.columnSplit()) })
      } else {
        this.readings({ fields: this.data.fields })
      }
    }.width(this.bodyWidth() + 14).layoutWeight(1)
  }

  @Builder vehicle() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.liveMap() || this.demoMap()) { this.roads() }
      Column() {
        this.header()
        if (this.large() && (this.liveMap() || this.demoMap() || this.data.fields.length > 0)) {
          Column() { this.overview() }.width('100%').height(this.summaryHeight())
          this.details()
        } else {
          this.overview()
          if (this.inlineRows() === 2) {
            this.inlineRow({ fields: this.data.fields.slice(0, 2) })
            this.inlineRow({ fields: this.data.fields.slice(2) })
          } else if (this.inlineRows() === 1) {
            this.inlineRow({ fields: this.data.fields })
          }
        }
      }.width(this.upperSize()).height(this.upperSize())
        .padding({ left: this.metrics.contentSide / this.upperScale(), right: this.metrics.contentSide / this.upperScale(),
          top: this.metrics.top / this.upperScale(),
          bottom: this.bottom() / this.upperScale() })
        .scale({ x: this.upperScale(), y: this.upperScale(), centerX: 0, centerY: 0 })
    }.width('100%').layoutWeight(1).backgroundColor(this.overviewColor())
      .clip(true)
    Row() {
      this.action({ key: 'lock', label: this.data.lockAction, direct: this.data.directLock, enabled: this.data.canLock,
        active: this.data.lockAction === '上锁', image: this.data.lockAction === '上锁' ?
          WidgetIcons.lock_accent(this.data.colorScheme) : WidgetIcons.unlock_ink(this.data.colorScheme) })
      this.action({ key: 'climate', label: '空调', direct: this.data.directClimate, enabled: this.data.canControl,
        active: this.data.climateOn, image: this.data.climateOn ?
          WidgetIcons.fan_accent(this.data.colorScheme) : WidgetIcons.fan_ink(this.data.colorScheme) })
      if (!this.small()) {
        this.action({ key: 'trunk', label: '后备箱', direct: this.data.directTrunk, enabled: this.data.canTrunk,
          active: this.data.trunkOpen, image: this.data.trunkOpen ?
            WidgetIcons.tailgate_open_accent(this.data.colorScheme) : WidgetIcons.tailgate_ink(this.data.colorScheme) })
        this.action({ key: 'find', label: '寻车', direct: this.data.directFind, enabled: this.data.canFind,
          active: false, image: WidgetIcons.find_ink(this.data.colorScheme) })
      }
    }.width('100%').height(this.barHeight()).backgroundColor(this.surface())
      .clip(true)
      .padding({ left: this.metrics.side, right: this.metrics.side })
  }

  @Builder pending() {
    Column({ space: 6 }) {
      Image(WidgetIcons.car_accent(this.data.colorScheme)).width(28).height(28).objectFit(ImageFit.Contain)
      Text('LeapMore').fontColor(this.ink()).fontSize(15).fontWeight(FontWeight.Medium)
      Text('打开应用同步车况').fontColor(this.muted()).fontSize(12).minFontSize(9).maxFontSize(12).maxLines(1)
    }.width('100%').height('100%').padding(8).justifyContent(FlexAlign.Center).accessibilityGroup(true)
  }

  build() {
    Column() {
      if (this.data.vehicleName) {
        this.vehicle()
      } else {
        this.pending()
      }
    }.width('100%').height('100%').alignItems(HorizontalAlign.Start)
      .onSizeChange((_old: SizeOptions, size: SizeOptions) => this.resize(size))
      // The launcher supplies its own mask, which varies with display zoom.
      // Rounding twice exposes a contrasting system background in the corners.
      .backgroundColor(this.surface()).borderRadius(this.initialWidth > 0 ? 23 : 0)
      .clip(true).onClick(() => this.dispatch('open', ''))
  }
}
