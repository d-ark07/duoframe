// Browser check for disconnection handling: the guest's network drops mid-session, the host's UI reports it, the
// host keeps working, and when the guest comes back their page re-syncs on its own and shows the current state.
//   cd <dir with playwright-core> && node /path/to/e2e-reconnect.mjs [baseUrl] [outDir]
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const require = createRequire(join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright-core');
const BASE = process.argv[2] ?? 'http://localhost:8080';
const OUT = process.argv[3] ?? '/tmp/duoframe-shots';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});
const errors = [];
async function person(name, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  await context.grantPermissions(['camera'], { origin: BASE });
  await context.addInitScript(() => localStorage.setItem('duoframe.timer', 'off'));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  return { name, context, page };
}
const log = (m) => console.log('ok   ', m);

try {
  const host = await person('Host', { width: 390, height: 844 });
  const guest = await person('Guest', { width: 390, height: 844 });

  await host.page.goto(BASE);
  await host.page.getByLabel('Your name').fill('Asha');
  await host.page.getByRole('button', { name: 'Create a Room' }).click();
  await host.page.waitForURL(/\/r\/[A-Z0-9]{6}$/);
  const code = host.page.url().split('/r/')[1];

  await guest.page.goto(`${BASE}/r/${code}`);
  await guest.page.getByLabel('Your name').fill('Ben');
  await guest.page.getByRole('button', { name: 'Join the booth' }).click();
  await host.page.waitForFunction(() => document.querySelector('.person[data-role="GUEST"] .presence--online'));
  log('both connected');

  // Guest loses the network.
  await guest.context.setOffline(true);
  await guest.page.evaluate(() => window.duoframe.booth.socket.ws.close()); // simulate the dropped socket
  await guest.page.locator('[data-banner]:not([hidden])').waitFor({ timeout: 5000 });
  log('guest sees the reconnect banner');
  await guest.page.screenshot({ path: join(OUT, 'reconnect-guest-offline.png') });

  await host.page.waitForFunction(() => document.querySelector('.person[data-role="GUEST"] .presence--offline'), null, { timeout: 15000 });
  log('host sees the partner go offline after the grace period');
  await host.page.screenshot({ path: join(OUT, 'reconnect-host-sees-offline.png') });

  // Host keeps shooting while the guest is away.
  await host.page.getByRole('button', { name: /open the camera/i }).click();
  await host.page.waitForFunction(() => !document.querySelector('[data-shutter]').disabled);
  for (let i = 0; i < 2; i++) {
    await host.page.locator('[data-shutter]').click();
    await host.page.getByRole('button', { name: 'Use photo' }).click();
  }
  await host.page.waitForFunction(() => document.querySelector('[data-counter]')?.textContent === '3/4');
  log('host took 2 photos while the partner was offline');

  // Guest comes back: the socket reconnects by itself and the page shows 2/4.
  await guest.context.setOffline(false);
  await guest.page.waitForFunction(() => document.querySelectorAll('.person[data-role="HOST"] .slots__dot.is-filled').length === 2, null, { timeout: 20000 });
  await guest.page.locator('[data-banner]').waitFor({ state: 'hidden' });
  log('guest reconnected automatically and caught up (2/4)');
  await host.page.waitForFunction(() => document.querySelector('.person[data-role="GUEST"] .presence--online')
      || window.duoframe.booth.state.guest.online, null, { timeout: 10000 });
  log('host sees the partner back online');

  // A full reload also restores the seat.
  await guest.page.reload();
  await guest.page.getByText('is taking').waitFor();
  log('guest reload restores their seat without re-joining');
  await guest.page.screenshot({ path: join(OUT, 'reconnect-guest-back.png') });
} catch (err) {
  errors.push(err.message);
} finally {
  await browser.close();
}
if (errors.length) {
  console.error('FAILED:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('Reconnect E2E passed.');
