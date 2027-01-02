import { WidgetBody } from './WidgetBody';
import { WidgetValues, decodeWidget } from './WidgetValues';

const binding = new LocalStorage();

@Entry(binding)
@Component
struct WidgetCard {
  // FormKit may deliver LocalStorage properties as strings. Decode one frame
  // atomically so e.g. "false" never becomes a truthy control permission.
  @LocalStorageProp('snapshot') @Watch('readSnapshot') snapshot: string = '';
  @State private values: WidgetValues = new WidgetValues();

  aboutToAppear(): void {
    this.readSnapshot();
  }

  private readSnapshot(): void {
    this.values = decodeWidget(this.snapshot);
  }

  private dispatch(key: string, direct: string): void {
    if (direct && this.values.directTarget) {
      postCardAction(this, { action: 'message', params: { slot: key, command: direct, target: this.values.directTarget } });
    } else {
      postCardAction(this, { action: 'router', abilityName: 'EntryAbility', params: { leapWidgetAction: key } });
    }
  }

  build() {
    Stack() {
      WidgetBody({ data: this.values, dispatch: (key: string, direct: string) => this.dispatch(key, direct) })
    }.width('100%').height('100%')
  }
}
