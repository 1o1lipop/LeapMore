import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';

// Only native system controls load this local bundle. The platform supplies its transport.
export function buildQuickWorker(write = true, platform = 'android') {
  const harmony = platform === 'harmony';
  return build({
    configFile: false, publicDir: false, logLevel: write ? 'info' : 'silent',
    define: harmony ? { QuickHost: 'widgetHost', crypto: 'widgetEnvironment.crypto', TextEncoder: 'widgetEnvironment.TextEncoder',
      atob: 'widgetEnvironment.atob', btoa: 'widgetEnvironment.btoa' } : undefined,
    resolve: { alias: [{ find: './liveHttp', replacement: resolve('native/quick/http.ts') }] },
    build: { target: 'es2019', outDir: 'dist/native', emptyOutDir: false, write,
      rollupOptions: harmony ? { output: { intro: 'let widgetHost, widgetEnvironment;' } } : undefined,
      lib: { entry: resolve(harmony ? 'native/quick/harmony.ts' : platform === 'ios' ? 'native/quick/ios.ts' : 'native/quick/worker.ts'),
        name: 'LeapDirect', formats: [harmony ? 'es' : 'iife'], fileName: () => harmony ? 'WidgetWorker.js' : 'quick.js' } },
  });
}
// This bundle is installed as an ArkTS module only. The widget and recorder
// must not share mutable session/transport state even in the same process.
export function buildRecorderWorker(write = true) {
  return build({
    configFile: false, publicDir: false, logLevel: write ? 'info' : 'silent',
    define: { QuickHost: 'recorderHost', crypto: 'recorderEnv.crypto', TextEncoder: 'recorderEnv.TextEncoder',
      atob: 'recorderEnv.atob', btoa: 'recorderEnv.btoa' },
    resolve: { alias: [{ find: './liveHttp', replacement: resolve('native/quick/http.ts') }] },
    build: { target: 'es2019', outDir: 'dist/native', emptyOutDir: false, write,
      rollupOptions: { output: { intro: 'let recorderHost, recorderEnv;' } },
      lib: { entry: resolve('native/harmony/core/recorder.ts'), formats: ['es'], fileName: () => 'RecorderWorker.js' } },
  });
}
export function buildKeyWorker(write = true) {
  return build({
    configFile: false, publicDir: false, logLevel: write ? 'info' : 'silent',
    build: { target: 'es2019', outDir: 'dist/native', emptyOutDir: false, write,
      lib: { entry: resolve('native/harmony/core/keyDriver.ts'), formats: ['es'], fileName: () => 'KeyWorker.js' } },
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await buildQuickWorker(true, process.argv[2]);
  if (process.argv[2] === 'harmony') {
    await buildRecorderWorker();
    await buildKeyWorker();
  }
}
