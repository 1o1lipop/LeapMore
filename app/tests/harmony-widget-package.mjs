// Run against an assembled, unobfuscated HAP using the SDK's ark_disasm.
// A successful ArkTS build alone does not guarantee the widget retained
// the same implementation as the app's offscreen preview.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [, , input] = process.argv;
if (!input) throw new Error('Usage: node tests/harmony-widget-package.mjs <file.hap>');
const extract = name => execFileSync('unzip', ['-p', resolve(input), name], { maxBuffer: 32 * 1024 * 1024 });
const ark = process.env.DEVECO_SDK_HOME
  ? join(process.env.DEVECO_SDK_HOME, 'default/openharmony/toolchains/ark_disasm') : 'ark_disasm';
const tmp = mkdtempSync(join(tmpdir(), 'leap-widget-'));
try {
  const manifest = JSON.parse(extract('module.json'));
  const extension = manifest.module.extensionAbilities.find(item => item.name === 'WidgetAbility');
  assert.equal(extension.type, 'form');
  assert.ok(extension.metadata.some(item => item.name === 'ohos.extension.form' && item.resource === '$profile:leap_widget'));
  const { forms } = JSON.parse(extract('resources/base/profile/leap_widget.json'));
  const card = forms.find(item => item.name === 'LeapMoreVehicle');
  assert.equal(card.uiSyntax, 'arkts');
  assert.equal(card.src, './ets/widget/WidgetCard.ets');
  assert.equal(card.isDynamic, true);
  assert.equal(card.defaultDimension, '2*4');
  assert.deepEqual(card.supportDimensions, ['2*2', '2*4', '4*4']);
  // DevEco can remove custom getters from @Component structs while leaving
  // all uses in place. Check function definitions, not just string constants.
  const source = readFileSync(new URL('../native/harmony/WidgetBody.ets', import.meta.url), 'utf8');
  const expected = [...source.matchAll(/^  private (?:get )?(\w+)\(/gm)].map(match => match[1]);
  assert.ok(expected.includes('barHeight') && expected.includes('ink'));
  for (const unit of ['widgets', 'modules']) {
    const file = join(tmp, unit + '.abc');
    writeFileSync(file, extract('ets/' + unit + '.abc'));
    execFileSync(ark, [file, file + '.pa']);
    const code = readFileSync(file + '.pa', 'utf8');
    const methods = new Set([...code.matchAll(/^\.function .*?\bwidget\.WidgetBody&\.[^\s(]*#(\w+)\(/gm)].map(match => match[1]));
    const absent = expected.filter(name => !methods.has(name));
    assert.deepEqual(absent, [], unit + '.abc missing WidgetBody methods: ' + absent.join(', '));
    console.log(unit + '.abc contains all ' + expected.length + ' WidgetBody methods');
  }
  const palette = JSON.parse(readFileSync(new URL('../src/data/widgetPalette.json', import.meta.url), 'utf8'));
  for (const [dir, theme] of [['base', 'light'], ['dark', 'dark']]) {
    assert.deepEqual(extract('resources/' + dir + '/media/widget_roads.svg'), extract('resources/base/media/widget_roads_' + theme + '.svg'));
    for (const [icon, role] of [['unlock', 'ink'], ['lock', 'accent'], ['fan', 'ink'], ['fan', 'accent'],
      ['tailgate', 'ink'], ['tailgate_open', 'accent'], ['find', 'ink'], ['battery', 'power'], ['plug', 'muted']]) {
      const id = 'widget_icon_' + icon + '_' + role;
      const svg = extract('resources/' + dir + '/media/' + id + '.svg');
      assert.deepEqual(svg, extract('resources/base/media/' + id + '_' + theme + '.svg'), id);
      assert.ok(svg.includes('stroke="' + palette[theme][role] + '"'), id);
      assert.ok(svg.includes('fill="none"'), id);
      assert.ok(!svg.includes('stroke="black"'), id);
    }
  }
  console.log('PASS form registration, dimensions, compiled rendering and themed artwork');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
