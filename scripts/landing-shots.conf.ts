import { config as app } from '../tests/app/wdio.conf';

// Regenerates the landing page's screenshots from the test app (landing-shots.e2e.ts), at two device pixels per CSS
// pixel on any screen, in British English whatever the system's language.
process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--force-device-scale-factor=2 --lang=en-GB';

export const config: WebdriverIO.Config = { ...app, specs: ['./landing-shots.e2e.ts'] };
