import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TauriCapabilities, TauriServiceGlobalOptions } from '@wdio/tauri-service';

const root = fileURLToPath(new URL('../..', import.meta.url));

// The folder the app keeps its state and webview data in, and reads its dialog answers from. The runner's workers
// load this file again and keep the folder the launcher made, which the app was started with.
process.env.WENPAD_E2E_DATA ??= mkdtempSync(join(tmpdir(), 'wenpad-e2e-'));

export const service: TauriServiceGlobalOptions = { driverProvider: 'embedded' };

export const app: TauriCapabilities = {
  browserName: 'tauri',
  'tauri:options': {
    application: join(root, 'src-tauri', 'target', 'debug', process.platform === 'win32' ? 'wenpad.exe' : 'wenpad'),
  },
};

export const config: WebdriverIO.Config = {
  runner: 'local',
  specs: ['./**/*.e2e.ts'],
  maxInstances: 1,
  capabilities: [app],
  services: [['@wdio/tauri-service', service]],
  framework: 'mocha',
  reporters: ['spec'],
  mochaOpts: { ui: 'bdd', timeout: 60000 },
  logLevel: 'warn',
  // Commands go to the app's one window, not to a window the service finds by the page's title.
  beforeSuite: async () => { await browser.tauri.switchWindow('main'); },
};
