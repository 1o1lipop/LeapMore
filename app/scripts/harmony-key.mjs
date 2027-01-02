import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

// Pin the same source distribution and portable SM adapter as the iOS build.
export function prepareVehicleCipher(dir, raw) {
  const pins = readFileSync('scripts/ios-gmssl.rb', 'utf8');
  const rev = /REVISION = '([a-f0-9]{40})'/.exec(pins)?.[1];
  const hash = /SHA256 = '([a-f0-9]{64})'/.exec(pins)?.[1];
  const names = /SOURCES = %w\[([\s\w]+)\]/.exec(pins)?.[1].trim().split(/\s+/);
  if (!rev || !hash || !names?.includes('rand_apple')) throw Error('Missing pinned GmSSL source list');
  const archive = 'gmssl-' + rev + '.tar.gz';
  const correct = (path) => existsSync(path) && createHash('sha256').update(readFileSync(path)).digest('hex') === hash;
  let source = [resolve('ios/App', archive), resolve('openharmony', archive)].find(correct);
  if (!source) {
    source = resolve('openharmony', archive);
    const temp = source + '.' + process.pid;
    execFileSync('curl', [
      '--fail',
      '--silent',
      '--show-error',
      '--location',
      '--max-time',
      '90',
      '--retry',
      '2',
      '-o',
      temp,
      'https://codeload.github.com/guanzhi/GmSSL/tar.gz/' + rev,
    ]);
    if (!correct(temp)) throw Error('GmSSL archive checksum failed');
    renameSync(temp, source);
  }
  const files = names.map((x) => 'src/' + (x === 'rand_apple' ? 'rand_unix' : x) + '.c');
  mkdirSync(dir, { recursive: true });
  execFileSync('tar', [
    '-xzf',
    source,
    '-C',
    dir,
    '--strip-components=1',
    ...[...files, 'include', 'LICENSE'].map((file) => 'GmSSL-' + rev + '/' + file),
  ]);
  for (const f of ['VehicleSM.c', 'VehicleSM.h']) copyFileSync('native/ios/VehicleSM/' + f, dir + '/' + f);
  copyFileSync('native/harmony/key/VehicleCipher.cpp', dir + '/VehicleCipher.cpp');
  if (raw) copyFileSync(dir + '/LICENSE', raw + '/GmSSL-LICENSE.txt');
  return files;
}

export function installVehicleCipher(capacitor, entry) {
  const cpp = capacitor + '/src/main/cpp';
  const files = prepareVehicleCipher(cpp + '/vehicle', entry + '/resources/rawfile');
  const add = (file, marker, change) => {
    const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    if (source.includes(marker)) return;
    const updated = change(source);
    if (!updated.includes(marker)) throw Error('Unsupported Harmony host: ' + file);
    writeFileSync(file, updated);
  };
  add(
    cpp + '/CMakeLists.txt',
    'vehicle/VehicleCipher.cpp',
    (source) =>
      source +
      '\nadd_library(vehicle_sm STATIC vehicle/VehicleSM.c\n    ' +
      files.map((f) => 'vehicle/' + f).join('\n    ') +
      ')\ntarget_include_directories(vehicle_sm PRIVATE vehicle/include)\n' +
      'target_compile_options(vehicle_sm PRIVATE -fvisibility=hidden -ffunction-sections -fdata-sections)\n' +
      'target_sources(capacitor PRIVATE vehicle/VehicleCipher.cpp)\n' +
      'target_link_libraries(capacitor PRIVATE vehicle_sm)\n'
  );
  add(
    cpp + '/CMakeLists.txt',
    'target_compile_definitions(vehicle_sm',
    (source) => source + 'target_compile_definitions(vehicle_sm PRIVATE DEBUG=0 ENABLE_SHA2)\n'
  );
  add(
    cpp + '/CMakeLists.txt',
    'target_link_options(capacitor PRIVATE -Wl,--gc-sections)',
    (source) => source + 'target_link_options(capacitor PRIVATE -Wl,--gc-sections)\n'
  );
  add(cpp + '/napi_init.cpp', 'OpenVehicleCipher', (source) =>
    source
      .replace(
        'EXTERN_C_START\nstatic napi_value Init',
        'napi_value OpenVehicleCipher(napi_env, napi_callback_info);\nEXTERN_C_START\nstatic napi_value Init'
      )
      .replace(
        '{"RegisterCustomSchemes",',
        '{"OpenVehicleCipher", nullptr, OpenVehicleCipher, nullptr, nullptr, nullptr, napi_default, nullptr},\n        {"RegisterCustomSchemes",'
      )
  );
  add(
    cpp + '/types/libcapacitor/Index.d.ts',
    'OpenVehicleCipher',
    (source) =>
      source +
      `
export interface VehicleCipher {
  prefix: Uint8Array;
  transform(encrypt: boolean, input: Uint8Array): Uint8Array;
  close(): void;
}
export const OpenVehicleCipher: (sm: boolean, vin: Uint8Array, peer: Uint8Array, card: Uint8Array) => VehicleCipher;
`
  );
  add(
    capacitor + '/Index.ets',
    'openVehicleCipher',
    (source) =>
      source.replace(
        'import capacitor from "libcapacitor.so"',
        'import capacitor, { VehicleCipher } from "libcapacitor.so"'
      ) +
      `
export function openVehicleCipher(sm: boolean, vin: Uint8Array, peer: Uint8Array, card: Uint8Array): VehicleCipher {
  return capacitor.OpenVehicleCipher(sm, vin, peer, card);
}
`
  );
}
