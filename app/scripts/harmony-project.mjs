import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

import { installVehicleCipher } from './harmony-key.mjs';
const entry = 'openharmony/entry/src/main';
const { version, buildNumber } = JSON.parse(readFileSync('package.json', 'utf8'));
const overlay = 'native/harmony';
const ets = entry + '/ets';
for (const [file, folder] of [['LeapNative.ets', 'plugins'], ['CheckIn.ets', 'plugins'], ['WidgetCard.ets', 'widget'],
  ['WidgetValues.ets', 'widget'], ['WidgetBody.ets', 'widget'], ['WidgetAbility.ets', 'widget'], ['WidgetDirect.ets', 'widget'], ['WidgetBackend.ets', 'widget'], ['WidgetWorker.d.ts', 'widget']]) {
  mkdirSync(ets + '/' + folder, { recursive: true });
  copyFileSync(overlay + '/' + file, ets + '/' + folder + '/' + file);
}
copyFileSync('dist/native/WidgetWorker.js', ets + '/widget/WidgetWorker.js');
for (const file of ['Background.ets', 'LeapRecorder.ets', 'RecorderWorker.d.ts',
  'VehicleBluetooth.ets','KeyIssuer.ets','KeyRadio.ets','KeyWorker.d.ts']) {
  copyFileSync(overlay + '/' + file, ets + '/plugins/' + file);
}
copyFileSync('dist/native/RecorderWorker.js', ets + '/plugins/RecorderWorker.js');
copyFileSync('dist/native/KeyWorker.js', ets + '/plugins/KeyWorker.js');
function edit(file, edit) { writeFileSync(file, edit(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'))); }

edit(ets + '/pages/Index.ets', source => {
  if (source.includes('import { LeapAuth')) return source;
  return source.replace('import { MainPage', "import { common } from '@kit.AbilityKit';\nimport { LeapAuth, LeapNet, LeapVault, LeapWidget } from '../plugins/LeapNative';\nimport { MainPage")
    .replace('cordovaPlugs:Array< PluginEntry> = [];', `capacitorPlugins: Array<PluginEntry> = [];
  aboutToAppear(): void {
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    this.capacitorPlugins = [
      { pluginName: 'LeapAuth', pluginObject: new LeapAuth(context) },
      { pluginName: 'LeapNet', pluginObject: new LeapNet() },
      { pluginName: 'LeapVault', pluginObject: new LeapVault(context) },
      { pluginName: 'LeapWidget', pluginObject: new LeapWidget(context) }
    ];
  }`)
    .replace('cordovaPlugs:this.cordovaPlugs', 'capacitorPlugins:this.capacitorPlugins');
});
edit(ets + '/pages/Index.ets', source => source.replace('new LeapVault()', 'new LeapVault(context)'));
edit(ets + '/pages/Index.ets', source => source.includes("pluginName: 'LeapSettings'") ? source : source
  .replace('LeapAuth, LeapNet, LeapVault, LeapWidget', 'LeapAuth, LeapNet, LeapSettings, LeapVault, LeapWidget')
  .replace("{ pluginName: 'LeapNet', pluginObject: new LeapNet() },", "{ pluginName: 'LeapNet', pluginObject: new LeapNet() },\n      { pluginName: 'LeapSettings', pluginObject: new LeapSettings(context) },"));
edit(ets + '/pages/Index.ets', source => source.includes("from '../plugins/CheckIn'") ? source : source
  .replace("import { MainPage", "import { CheckInSurface, LeapCheckIn } from '../plugins/CheckIn';\nimport { MainPage")
  .replace("{ pluginName: 'LeapNet', pluginObject: new LeapNet() },", "{ pluginName: 'LeapNet', pluginObject: new LeapNet() },\n      { pluginName: 'LeapCheckIn', pluginObject: new LeapCheckIn(context) },")
  .replace('    RelativeContainer() {', '    RelativeContainer() {\n      CheckInSurface()'));
edit(ets + '/pages/Index.ets', source => source.includes('this.settings?.handleBack()') ? source : source
  .replace('  aboutToAppear(): void {', '  private settings?: LeapSettings;\n  aboutToAppear(): void {')
  .replace('    this.capacitorPlugins = [', '    const settings = new LeapSettings(context);\n    this.settings = settings;\n    this.capacitorPlugins = [')
  .replace('pluginObject: new LeapSettings(context)', 'pluginObject: settings')
  .replace('return this.mainPageOnBackPress.backPress();', 'return this.settings?.handleBack() ?? this.mainPageOnBackPress.backPress();')
  .replace('    pageShowEvent();', '    this.settings?.pageFocus(true);\n    pageShowEvent();')
  .replace('    pageHideEvent();', '    this.settings?.pageFocus(false);\n    pageHideEvent();'));
// ArkUI snapshots require a component-local @Builder bound to the live UIContext.
edit(ets + '/pages/Index.ets', source => source.includes('drawWidgetPreview(') ? source : source
  .replace('import { MainPage', "import { WidgetBody } from '../widget/WidgetBody';\nimport { WidgetValues } from '../widget/WidgetValues';\nimport { MainPage")
  .replace('  aboutToAppear(): void {', `  @Builder drawWidgetPreview(data: WidgetValues, width: number, height: number) {
    Stack() {
      WidgetBody({ data: data, initialWidth: width, initialHeight: height })
    }.width(width).height(height).hitTestBehavior(HitTestMode.None)
  }
  aboutToAppear(): void {`)
  .replace('new LeapWidget(context)', `new LeapWidget(context, (data: WidgetValues, width: number, height: number) =>
        this.getUIContext().getComponentSnapshot().createFromBuilder(
          () => this.drawWidgetPreview(data, width, height), 100, true, { waitUntilRenderFinished: true }))`));
edit(ets + '/pages/Index.ets', source => source.includes('new LeapRecorder(') ? source : source
  .replace('import { MainPage', "import { LeapRecorder } from '../plugins/LeapRecorder';\nimport { MainPage")
  .replace("      { pluginName: 'LeapNet'", "      { pluginName: 'LeapRecorder', pluginObject: new LeapRecorder(context) },\n      { pluginName: 'LeapNet'"));
edit(ets + '/pages/Index.ets', source => source.includes('new VehicleKeys(') ? source : source
  .replace('import { MainPage', "import { VehicleKeys } from '../plugins/VehicleBluetooth';\nimport { MainPage")
  .replace('    this.capacitorPlugins = [', `    const keys = new VehicleKeys(context);
    this.capacitorPlugins = [
      { pluginName: 'VehicleBluetooth', pluginObject: keys.direct },
      { pluginName: 'DelegatedVehicleBluetooth', pluginObject: keys.paired },`));
edit(ets + '/entryability/EntryAbility.ets', source => source.includes('keyVisibility(') ? source : source
  .replace('const DOMAIN', "import { keyVisibility } from '../plugins/VehicleBluetooth';\n\nconst DOMAIN")
  .replace('  onForeground(): void {', '$&\n    keyVisibility(true);')
  .replace('  onBackground(): void {', '$&\n    keyVisibility(false);'));
edit(ets + '/entryability/EntryAbility.ets', source => {
  if (source.includes('acceptWidgetAction')) return source;
  return source.replace("const DOMAIN", "import { acceptWidgetAction } from '../plugins/LeapNative';\n\nconst DOMAIN")
    .replace('    webview.WebviewController.initializeWebEngine();', '    this.widget(want);\n    webview.WebviewController.initializeWebEngine();')
    .replace('  onDestroy(): void', `  onNewWant(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    this.widget(want);
  }

  private widget(want: Want): void {
    const action = want.parameters?.['leapWidgetAction'];
    const slot = want.parameters?.['leapShortcut'];
    acceptWidgetAction(typeof action === 'string' ? action : undefined, want.uri, typeof slot === 'string' ? slot : undefined);
  }

  onDestroy(): void`);
});
// Update existing generated projects as well as fresh hionic templates.
edit(ets + '/pages/Index.ets', source => source.includes('if (this.capacitorPlugins.length)') ? source :
  source.replace('  aboutToAppear(): void {', '$&\n    if (this.capacitorPlugins.length) return;'));
edit(ets + '/entryability/EntryAbility.ets', source => source.includes('disposeVehicleKeys') ? source : source
  .replace("import { keyVisibility }", "import { disposeRecorder } from '../plugins/LeapRecorder';\nimport { keyVisibility, disposeVehicleKeys }")
  .replace('  onDestroy(): void {', `  async onDestroy(): Promise<void> {
    await Promise.all([disposeVehicleKeys().catch(() => {}), disposeRecorder().catch(() => {})]);`));
edit(ets + '/entryability/EntryAbility.ets', source => source.replace("    if (typeof action === 'string') acceptWidgetAction(action);",
  "    const slot = want.parameters?.['leapShortcut'];\n    acceptWidgetAction(typeof action === 'string' ? action : undefined, want.uri, typeof slot === 'string' ? slot : undefined);"));
const quickSlots = Object.entries(JSON.parse(readFileSync('src/platform/quickSlots.json', 'utf8')));
const shortcutName = id => 'leap_shortcut_' + id.replaceAll('-', '_');
const shortcuts = quickSlots.map(([id]) => {
  const icon = id.startsWith('prepare') ? 'car' : id === 'find' ? 'find' : id === 'lock-only' ? 'lock' : id.startsWith('window-') ? 'car' : 'fan';
  return { shortcutId: 'leap-' + id, label: '$string:' + shortcutName(id), icon: '$media:widget_icon_' + icon,
    visible: ['prepare', 'climate-on', 'lock-only', 'find'].includes(id),
    wants: [{ bundleName: 'com.leapmore.app', moduleName: 'entry', abilityName: 'EntryAbility', parameters: { leapShortcut: id } }] };
});
writeFileSync(entry + '/resources/base/profile/leap_shortcuts.json', JSON.stringify({ shortcuts }, null, 2) + '\n');
edit(entry + '/module.json5', source => {
  const header = /("name"\s*:\s*"EntryAbility",)(?:\s*(?:"orientation"\s*:\s*"[^"]*"|"backgroundModes"\s*:\s*\[[^\]]*\]),)*/;
  let result = source.replace(/\s*"metadata": \[\{ "name": "ohos\.ability\.shortcuts", "resource": "\$profile:leap_shortcuts" \}\],/, '').replace(header, '$1\n        "orientation": "portrait",\n        "backgroundModes": ["dataTransfer", "bluetoothInteraction"],');
  if (!result.includes('ohos.ability.shortcuts')) result = result.replace('"orientation": "portrait",',
    '$&\n        "metadata": [{ "name": "ohos.ability.shortcuts", "resource": "$profile:leap_shortcuts" }],');
  if (!result.includes('"host": "pair"')) result = result.replace(/"skills"\s*:\s*\[/, '$&\n          { "actions": ["ohos.want.action.viewData"], "entities": ["entity.system.browsable"], "uris": [{ "scheme": "com.leapmore.app", "host": "pair" }] },');
  return result;
});
edit(entry + '/module.json5', source => {
  if (source.includes('WidgetAbility')) return source;
  return source.replace('"extensionAbilities": [', `"extensionAbilities": [
      {
        "name": "WidgetAbility",
        "srcEntry": "./ets/widget/WidgetAbility.ets",
        "type": "form",
        "exported": true,
        "metadata": [{ "name": "ohos.extension.form", "resource": "$profile:leap_widget" }]
      },`)
    .replace('"exported": true,\n        "skills"', '"exported": true,\n        "launchType": "singleton",\n        "skills"');
});
writeFileSync(entry + '/resources/base/profile/leap_widget.json', JSON.stringify({
  forms: [{
    name: 'LeapMoreVehicle', displayName: 'LeapMore 车辆', description: '查看车辆续航、充电与车况',
    src: './ets/widget/WidgetCard.ets', uiSyntax: 'arkts', isDynamic: true, isDefault: true,
    updateEnabled: true, updateDuration: 1, defaultDimension: '2*4', supportDimensions: ['2*2', '2*4', '4*4'],
  }],
}, null, 2));

edit(entry + '/resources/rawfile/www/index.html', html => html.includes('CapacitorCustomPlatform') ? html :
  html.replace('<head>', '<head>\n<script>window.CapacitorCustomPlatform = { name: "openharmony" };</script>'));
edit(entry + '/module.json5', source => source.includes('ohos.permission.INTERNET') ? source :
  source.replace('"module": {', '"module": {\n    "requestPermissions": [{ "name": "ohos.permission.INTERNET" }],'));
edit(entry + '/module.json5', source => source.replace(
  /,\s*\{ "name": "ohos\.permission\.(?:APPROXIMATELY_)?LOCATION", "reason": "\$string:EntryAbility_location",\s*"usedScene": \{[^}]*\} \}/g, ''));
edit(entry + '/resources/base/element/string.json', source => {
  const values = JSON.parse(source);
  values.string = values.string.filter(item => !['EntryAbility_location', 'bluetooth_diagnostics_reason'].includes(item.name));
  values.string = values.string.filter(item => !item.name.startsWith('leap_shortcut_'));
  for (const [id, value] of quickSlots) values.string.push({ name: shortcutName(id), value });
  values.string.push({ name: 'bluetooth_diagnostics_reason', value: '连接已授权的车辆。开启自动解闭锁后，后台也会查找并连接本车。' });
  return JSON.stringify(values, null, 2) + '\n';
});
edit(entry + '/module.json5', source => source.includes('ohos.permission.GET_NETWORK_INFO') ? source :
  source.replace(/"requestPermissions"\s*:\s*\[/, '$&\n      { "name": "ohos.permission.GET_NETWORK_INFO" },'));
edit(entry + '/module.json5', source => source.includes('ohos.permission.ACCESS_BIOMETRIC') ? source :
  source.replace(/"requestPermissions"\s*:\s*\[/, '$&\n      { "name": "ohos.permission.ACCESS_BIOMETRIC" },'));
edit(entry + '/module.json5', source => source.includes('ohos.permission.ACCESS_BLUETOOTH') ?
  source.replace(/("ohos\.permission\.ACCESS_BLUETOOTH"[^}]*"when"\s*:\s*)"inuse"/, '$1"always"') :
  source.replace(/"requestPermissions"\s*:\s*\[/, '$&\n      { "name": "ohos.permission.ACCESS_BLUETOOTH", "reason": "$string:bluetooth_diagnostics_reason", "usedScene": { "abilities": ["EntryAbility"], "when": "always" } },'));
edit(entry + '/module.json5', source => source.includes('ohos.permission.KEEP_BACKGROUND_RUNNING') ? source :
  source.replace(/"requestPermissions"\s*:\s*\[/, '$&\n      { "name": "ohos.permission.KEEP_BACKGROUND_RUNNING" },'));


// hionic's npm installer does not support this pnpm workspace layout. Use the
// pinned plugin sources and the registration points from their plugin.xml files.
const capacitor = 'openharmony/capacitor';
edit(capacitor + '/src/main/ets/components/MainPage.ets', source => {
  // ArkWeb should expose the system theme without recoloring the page.
  // Let the Web background extend behind the bars. The viewport's CSS
  // safe-area insets keep controls clear, and the keyboard still resizes it.
  const modifiers = [
    ['.domStorageAccess(true)', '.darkMode(WebDarkMode.Auto)'],
    ['.darkMode(WebDarkMode.Auto)', '.forceDarkAccess(false)'],
    ['.keyboardAvoidMode(this.webKeyboardAvoidMode)',
      '.expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])'],
  ];
  for (const [marker, modifier] of modifiers) {
    if (source.includes(modifier)) continue;
    if (!source.includes(marker)) throw new Error('Unsupported Harmony Web template, missing ' + marker);
    source = source.replace(marker, '$&\n          ' + modifier);
  }
  return source;
});
installVehicleCipher(capacitor, entry);
const plugins = [
  { name: 'filesystem', classpath: 'Filesystem', action: 'FilesystemAction' },
];
edit(capacitor + '/src/main/cpp/CMakeLists.txt', source => source.replace(
  /^[ \t]*(?:add_subdirectory\(Geolocation\)|Geolocation)[ \t]*\n/gm, ''));
edit(capacitor + '/src/main/cpp/CMakeLists.txt', source => {
  if (source.includes('set(CMAKE_SKIP_RPATH TRUE)')) return source;
  const marker = 'set(NATIVERENDER_ROOT_PATH ${CMAKE_CURRENT_SOURCE_DIR})';
  if (!source.includes(marker)) throw new Error('Unsupported Harmony CMake configuration');
  return source.replace(marker, [marker,
    'set(CMAKE_SKIP_RPATH TRUE)',
    'add_compile_options("-ffile-prefix-map=${CMAKE_CURRENT_SOURCE_DIR}=." "-ffile-prefix-map=$ENV{HOME}=/build")',
  ].join('\n'));
});
edit(capacitor + '/build-profile.json5', source => source.replace(
  /^[ \t]*"\.\/src\/main\/ets\/components\/Geolocation\/Geolocation\.ets",\n/gm, ''));
for (const { name, classpath, action } of plugins) {
  const plugin = `node_modules/@capacitor-ohos/${name}`;
  for (const part of ['cpp', 'ets/components']) {
    const path = `src/main/${part}/${classpath}`;
    cpSync(`${plugin}/${path}`, `${capacitor}/${path}`, { recursive: true });
  }
  edit(capacitor + '/src/main/cpp/CMakeLists.txt', source => source.includes(`add_subdirectory(${classpath})`) ? source :
    source.replace('#END_ADD_SUBDIRECTORY', `add_subdirectory(${classpath})\n#END_ADD_SUBDIRECTORY`)
      .replace('    "-Wl,--no-whole-archive"', `    ${classpath}\n    "-Wl,--no-whole-archive"`));
  const runtimePath = `./src/main/ets/components/${classpath}/${action}.ets`;
  edit(capacitor + '/build-profile.json5', source => source.includes(runtimePath) ? source :
    source.replace('"./src/main/ets/components/Permission/PermissionAction.ets"',
      `"${runtimePath}",\n          "./src/main/ets/components/Permission/PermissionAction.ets"`));
}

// The upstream bridge logs complete plugin results and Cordova arguments, and
// its filesystem implementation logs file contents. These can include login
// responses, control parameters and exported data, even in release builds.
// Patch the generated project, not the pinned dependency in node_modules.
function stripHarmonyPayloadLogs(source, kind) {
  if (kind === 'cpp') return source.replace(/OH_LOG_Print\([\s\S]*?\);/g, '(void)0; /* Native bridge log removed for privacy. */');
  if (kind === 'ets') return source.replace(/^\s*console\.(?:log|info|warn|error|debug)\([^\n]*\);?\s*$/gm, '');
  if (kind === 'bridge') return source.replace(/if \(cap\.isLoggingEnabled && (pluginName|result\.pluginId) !== 'Console'\)/g, "if (false && $1 !== 'Console')");
  throw new Error('Unknown Harmony log source');
}
for (const file of [
  'src/main/cpp/getcapacitor/MessageHandler.cpp', 'src/main/cpp/getcapacitor/MessageQueue.cpp',
  'src/main/cpp/getcapacitor/MessageQueue.h', 'src/main/cpp/NativeToJsMessageQueue.cpp',
  'src/main/cpp/NativeToJsMessageQueue.h', 'src/main/cpp/ConnPool.cpp',
]) edit(capacitor + '/' + file, source => stripHarmonyPayloadLogs(source, 'cpp'));
for (const file of ['src/main/ets/components/Filesystem/FilesystemAction.ets', 'src/main/ets/components/PluginAction/PluginAction.ets']) {
  edit(capacitor + '/' + file, source => stripHarmonyPayloadLogs(source, 'ets'));
}
for (const file of [capacitor + '/src/main/resources/rawfile/native-bridge.js', entry + '/resources/rawfile/www/native-bridge.js']) {
  edit(file, source => stripHarmonyPayloadLogs(source, 'bridge'));
}
edit(entry + '/resources/rawfile/capacitor.plugins.json', source => {
  const values = JSON.parse(source).filter(item => item.classpath !== 'Geolocation');
  for (const { name, classpath } of plugins) {
    if (!values.some(item => item.classpath === classpath)) values.push({ pkg: `@capacitor/${name}`, classpath });
  }
  return JSON.stringify(values, null, 2) + '\n';
});

const ssl = process.env.LEAPMORE_OHOS_OPENSSL_DIR;
if (ssl) {
  for (const abi of ['arm64-v8a', 'x86_64']) {
    const abiDir = capacitor + '/libs/' + abi;
    mkdirSync(abiDir, { recursive: true });
    for (const name of ['libssl.so.3', 'libcrypto.so.3']) {
      copyFileSync(ssl + '/libs/' + abi + '/' + name, abiDir + '/' + name);
    }
    // Older generated projects contain optional modules from the prebuilt OpenSSL bundle.
    for (const folder of ['engines-3', 'ossl-modules']) rmSync(abiDir + '/' + folder, { recursive: true, force: true });
    cpSync(ssl + '/openssl/' + abi + '/include', capacitor + '/src/main/cpp/openssl/' + abi + '/include', { recursive: true });
  }
  if (existsSync(ssl + '/LICENSE.txt')) copyFileSync(ssl + '/LICENSE.txt', entry + '/resources/rawfile/OpenSSL-LICENSE.txt');
}
edit('openharmony/build-profile.json5', source => source.replace('"5.0.0(12)"', '"6.0.0(20)"')
  .replace('"5.0.5(17)"', '"6.0.0(20)"'));

for (const folder of ['openharmony/AppScope/resources/base/media', entry + '/resources/base/media']) {
  if (!existsSync(folder)) continue;
  copyFileSync('public/assets/leaplink-icon-simple.png', folder + '/leapmore.png');
}
copyFileSync('public/assets/leaplink-icon.png', 'openharmony/AppScope/resources/base/media/leapmore_original.png');
edit('openharmony/AppScope/app.json5', source => source.replace(/"versionName"\s*:\s*"[^"]+"/, `"versionName": "${version}"`)
  .replace(/"versionCode"\s*:\s*\d+/, `"versionCode": ${1000000 + buildNumber}`)
  .replace('"vendor": "example"', '"vendor": "LeapMore"')
  .replace('"$media:layered_image"', '"$media:leapmore"'));
edit('openharmony/AppScope/app.json5', source => source.includes('"alternateIcons"') ? source :
  source.replace('"app": {', '$&\n    "alternateIcons": [{ "name": "original", "icon": "$media:leapmore_original" }],'));
edit(entry + '/module.json5', source => source.replace('"$media:layered_image"', '"$media:leapmore"')
  .replace('"$media:startIcon"', '"$media:leapmore"'));
