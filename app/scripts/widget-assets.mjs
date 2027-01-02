import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeWidgetLayout } from './widget-layout.mjs';
import { widgetVectorSvg } from './widget-vector.mjs';

// Export the preview's theme and the Android line artwork as native resources.
const vectors = 'native/android/res/drawable';
const platform = process.argv[2];
if (!['android', 'ios', 'harmony'].includes(platform)) throw Error('未知桌面卡片平台');
writeWidgetLayout(platform);
const ios = platform === 'ios';
const destination = ios ? 'ios/App/LeapWidget/WidgetAssets.xcassets' : 'openharmony/entry/src/main/resources/base/media';
const info = { author: 'xcode', version: 1 };
const themes = JSON.parse(readFileSync('src/data/widgetPalette.json', 'utf8'));
if (platform === 'harmony') {
  // ArkUI interpolates the RGB of transparent stops too. Transparent black
  // otherwise creates a grey band across the light map.
  for (const roles of Object.values(themes)) roles.overview_clear = '#00' + roles.overview.slice(1);
}
const colors = Object.entries(themes).flatMap(([theme, roles]) => Object.entries(roles).map(([role, value]) =>
  ({ name: 'widget_' + role + '_' + theme, value })));
// Never pick up a local vehicle render from a previous review build.
const localCars = process.env.LEAPMORE_LOCAL_CAR_ASSETS === '1';
const androidArt = 'android/app/src/main/res/drawable-nodpi';
if (platform === 'android') mkdirSync(androidArt, { recursive: true });
else mkdirSync(destination, { recursive: true });
for (const [model, file] of [['c10', 'c10-widget'], ['b10', 'b10']]) {
  const name = 'widget_vehicle_' + model;
  const source = 'public/assets/' + file + '.png';
  const target = ios ? iosImage(name, '.png') : platform === 'android' ?
    join(androidArt, 'leap_' + name + '.png') : join(destination, name + '.png');
  // The native layouts reference both resource names even in builds with no local cars.
  copyFileSync(localCars && existsSync(source) ? source : '../icons/brand/leaplink-icon-simple.png', target);
}

// Only the simulated location uses this illustration. No GPS data is embedded.
{
  const roads = JSON.parse(readFileSync('src/data/roadIllustration.json', 'utf8'));
  for (const theme of ['light', 'dark']) {
    const name = 'widget_roads_' + theme;
    const paths = roads.map(road => {
      const color = road[theme];
      if (platform !== 'android') return '<path d="' + road.path + '" ' + (road.width
        ? 'fill="none" stroke="' + color + '" stroke-width="' + road.width + '" stroke-linejoin="round" stroke-linecap="round"'
        : 'fill="' + color + '"') + '/>';
      return '<path android:pathData="' + road.path + '" ' + (road.width
        ? 'android:strokeColor="' + color + '" android:strokeWidth="' + road.width + '" android:strokeLineJoin="round" android:strokeLineCap="round"'
        : 'android:fillColor="' + color + '"') + '/>';
    }).join('\n');
    if (platform !== 'android') {
      writeFileSync(ios ? iosImage(name, '.svg') : join(destination, name + '.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="354" height="198" viewBox="0 0 354 198">' + paths + '</svg>');
    } else {
      const directory = 'android/app/src/main/res/drawable';
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, 'leap_' + name + '.xml'), '<vector xmlns:android="http://schemas.android.com/apk/res/android" ' +
        'android:width="354dp" android:height="198dp" android:viewportWidth="354" android:viewportHeight="198">' + paths + '</vector>');
    }
  }
}
if (platform === 'android') {
  const values = 'android/app/src/main/res/values';
  mkdirSync(values, { recursive: true });
  writeFileSync(join(values, 'leap_widget_colors.xml'), '<resources>\n' +
    colors.map(({ name, value }) => `  <color name="${name}">${value}</color>`).join('\n') + '\n</resources>\n');
  process.exit(0);
}
if (ios) {
  writeFileSync(join(destination, 'Contents.json'), JSON.stringify({ info }));
  for (const { name, value } of colors) {
    const folder = join(destination, name + '.colorset');
    const components = { red: '0x' + value.slice(1, 3), green: '0x' + value.slice(3, 5), blue: '0x' + value.slice(5), alpha: '1.000' };
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'Contents.json'), JSON.stringify({ info, colors: [
      { idiom: 'universal', color: { 'color-space': 'srgb', components } },
    ] }));
  }
} else {
  // The launcher resolves unqualified colors and artwork even when the app is
  // suspended. Keep the explicitly themed variants for manual overrides.
  for (const [folder, scheme] of [['base', 'light'], ['dark', 'dark']]) {
    const root = join('openharmony/entry/src/main/resources', folder);
    mkdirSync(join(root, 'element'), { recursive: true });
    mkdirSync(join(root, 'media'), { recursive: true });
    const automatic = Object.entries(themes[scheme]).map(([role, value]) => ({ name: 'widget_' + role, value }));
    const color = folder === 'base' ? [...colors, ...automatic] : automatic;
    writeFileSync(join(root, 'element/widget_colors.json'), JSON.stringify({ color }));
    copyFileSync(join(destination, 'widget_roads_' + scheme + '.svg'), join(root, 'media/widget_roads.svg'));
  }
}

function iosImage(name, extension) {
  const folder = join(destination, name + '.imageset');
  mkdirSync(folder, { recursive: true });
  const filename = name + extension;
  writeFileSync(join(folder, 'Contents.json'), JSON.stringify({
    images: [{ idiom: 'universal', filename }], info,
    ...(extension === '.svg' && { properties: { 'preserves-vector-representation': true } }),
  }));
  return join(folder, filename);
}

// ArkUI fillColor fills the hollow part of a stroked SVG and can leave its
// outline black. Tint the actual strokes and preserve fill="none" instead.
const iconRoles = {
  battery: ['power', 'muted'], plug: ['muted', 'power', 'ink', 'accent'], fuel: ['fuel'],
  lock: ['accent'], unlock: ['ink'], fan: ['ink', 'accent'], find: ['ink'],
  tailgate: ['ink'], tailgate_open: ['accent'], car: ['white', 'accent'],
};
const iconMethods = [];
for (const file of readdirSync(vectors).filter(name => name.startsWith('leap_widget_icon_'))) {
  const name = file.slice('leap_'.length, -4);
  const xml = readFileSync(join(vectors, file), 'utf8');
  const svg = widgetVectorSvg(xml);
  if (ios) {
    writeFileSync(iosImage(name, '.svg'), svg);
    continue;
  }
  const icon = name.slice('widget_icon_'.length);
  const dark = join(destination, '../../dark/media');
  const draw = (folder, key, color) => writeFileSync(join(folder, key + '.svg'), svg.replaceAll('"black"', '"' + color + '"'));
  // Shortcuts use the plain name. Cards can additionally force either theme.
  draw(destination, name, themes.light.ink);
  draw(dark, name, themes.dark.ink);
  for (const role of iconRoles[icon] ?? []) {
    const key = name + '_' + role;
    if (role === 'white') {
      draw(destination, key, '#ffffff');
      continue;
    }
    for (const [scheme, palette] of Object.entries(themes)) {
      draw(scheme === 'dark' ? dark : destination, key, palette[role]);
      draw(destination, key + '_' + scheme, palette[role]);
    }
    iconMethods.push(`  static ${icon}_${role}(scheme: string): Resource {
    return scheme === 'dark' ? $r('app.media.${key}_dark') :
      scheme === 'light' ? $r('app.media.${key}_light') : $r('app.media.${key}');
  }`);
  }
}
if (!ios) writeFileSync('openharmony/entry/src/main/ets/widget/WidgetIcons.ets',
  '// Generated by scripts/widget-assets.mjs\nexport class WidgetIcons {\n' + iconMethods.join('\n') + '\n}\n');
