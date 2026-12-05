// Full two-person browser run against a live backend using real Chrome with a fake camera.
//   cd /some/dir && npm i playwright-core && node /path/to/duoframe/scripts/e2e-browser.mjs [baseUrl] [outDir]
// Uses Chrome's synthetic camera feed (--use-fake-device-for-media-stream) and auto-accepts the permission
// prompt, then walks through: create → invite → join → host shoots 4 (with one retake) → pass → guest shoots 4 →
// strip develops for both → customise → download PNG/JPEG. Screenshots are written to outDir.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright-core');

const BASE = process.argv[2] ?? 'http://localhost:8080';
const OUT = process.argv[3] ?? '/tmp/duoframe-shots';
mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

let step = 0;
const log = (msg) => console.log(`${String(++step).padStart(2, '0')}  ${msg}`);
const errors = [];

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});

async function person(name, viewport, isMobile) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile,
    hasTouch: isMobile,
    permissions: ['camera'],
    acceptDownloads: true,
  });
  await context.grantPermissions(['camera'], { origin: BASE });
  // The timer adds 3s per photo; turn it off for the test run.
  await context.addInitScript(() => localStorage.setItem('duoframe.timer', 'off'));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(`${name} console: ${m.text()}`);
  });
  return { name, context, page };
}

const shot = async (p, label, opts = {}) => {
  const file = join(OUT, `${String(step).padStart(2, '0')}-${p.name.toLowerCase()}-${label}.png`);
  await p.page.screenshot({ path: file, ...opts });
  return file;
};

async function shootFour(p, { retake = false } = {}) {
  await p.page.getByRole('button', { name: /open the camera|continue shooting/i }).click();
  await p.page.locator('.screen--camera video').waitFor();
  await p.page.waitForFunction(() => document.querySelector('[data-shutter]') && !document.querySelector('[data-shutter]').disabled, null, { timeout: 15000 });
  for (let i = 1; i <= 4; i++) {
    await p.page.waitForFunction((n) => document.querySelector('[data-counter]')?.textContent === `${n}/4`, i);
    if (i === 1) await shot(p, 'camera');
    await p.page.locator('[data-shutter]').click();
    await p.page.locator('[data-review]:not([hidden])').waitFor();
    if (i === 1) await shot(p, 'review-shot');
    if (retake && i === 2) {
      await p.page.getByRole('button', { name: 'Retake' }).click();
      await p.page.locator('[data-review]').waitFor({ state: 'hidden' });
      await p.page.locator('[data-shutter]').click();
      await p.page.locator('[data-review]:not([hidden])').waitFor();
    }
    await p.page.getByRole('button', { name: 'Use photo' }).click();
  }
  await p.page.locator('.contact-sheet').waitFor();
  await p.page.waitForFunction(() => !document.querySelector('.print.is-uploading, .print.is-queued'), null, { timeout: 15000 });
}

try {
  const host = await person('Host', { width: 390, height: 844 }, true);   // phone
  const guest = await person('Guest', { width: 1280, height: 860 }, false); // laptop

  // --- landing & create ---
  await host.page.goto(BASE);
  await host.page.locator('h1.display').waitFor();
  await host.page.waitForTimeout(600);
  log('landing page loaded'); await shot(host, 'landing');
  await guest.page.goto(BASE);
  await guest.page.waitForTimeout(800);
  await shot(guest, 'landing-desktop');

  await host.page.getByLabel('Your name').fill('Asha');
  await host.page.getByRole('button', { name: 'Create a Room' }).click();
  await host.page.waitForURL(/\/r\/[A-Z0-9]{6}$/);
  const code = host.page.url().split('/r/')[1];
  log(`room created: ${code}`);
  await host.page.locator('.invite__code').waitFor();
  await host.page.waitForFunction(() => document.querySelector('[data-conn-dot]')?.dataset.status === 'online');
  await host.page.waitForTimeout(500);
  await shot(host, 'lobby-invite', { fullPage: true });

  // --- guest opens invite link ---
  await guest.page.goto(`${BASE}/r/${code}`);
  await guest.page.getByText('Asha invited you').waitFor();
  log('guest sees invitation from Asha'); await shot(guest, 'invite');
  await guest.page.getByLabel('Your name').fill('Ben');
  await guest.page.getByRole('button', { name: 'Join the booth' }).click();
  await guest.page.getByText('is taking').waitFor();
  await host.page.getByText('Ben is here').waitFor({ timeout: 8000 });
  await host.page.waitForFunction(() => document.querySelector('.person[data-role="GUEST"] .presence--online'));
  log('host sees Ben join and come online in real time');
  await shot(host, 'lobby-partner-joined', { fullPage: true });

  // A third person cannot get in.
  const third = await person('Third', { width: 390, height: 844 }, true);
  await third.page.goto(`${BASE}/r/${code}`);
  await third.page.getByText('This booth is full').waitFor();
  log('third visitor is told the booth is full'); await shot(third, 'full');
  await third.context.close();

  // The guest can't open a camera during the host's turn.
  const guestCam = await guest.page.getByRole('button', { name: /open the camera/i }).count();
  if (guestCam) throw new Error('guest should not have a camera button during the host turn');

  // --- host shoots four ---
  await shootFour(host, { retake: true });
  log('host captured 4 photos (one retaken before confirming)');
  await guest.page.waitForFunction(() => document.querySelectorAll('.person[data-role="HOST"] .slots__dot.is-filled').length === 4);
  log('guest saw host progress reach 4/4 live');
  await shot(guest, 'waiting-4of4');
  await shot(host, 'review', { fullPage: true });

  // Retake a confirmed photo from the review screen.
  await host.page.locator('[data-retake="3"]').click();
  await host.page.waitForFunction(() => document.querySelector('[data-counter]')?.textContent === '3/4');
  await host.page.waitForFunction(() => !document.querySelector('[data-shutter]').disabled);
  await host.page.locator('[data-shutter]').click();
  await host.page.getByRole('button', { name: 'Use photo' }).click();
  await host.page.locator('.contact-sheet').waitFor();
  log('host retook photo 3 from the review screen');

  await host.page.getByRole('button', { name: /pass to ben/i }).click();
  await guest.page.getByText('The booth is yours').waitFor({ timeout: 8000 });
  await guest.page.waitForFunction(() => document.querySelectorAll('.partner-preview img.is-loaded').length === 4);
  log('guest notified of their turn and sees host photos');
  await shot(guest, 'your-turn');
  await host.page.getByText('is taking').waitFor();
  await shot(host, 'waiting-for-guest', { fullPage: true });

  // --- guest shoots four ---
  await shootFour(guest);
  log('guest captured 4 photos');
  await shot(guest, 'review');
  await guest.page.getByRole('button', { name: /develop our strip/i }).click();

  // --- strip ---
  for (const p of [guest, host]) {
    await p.page.locator('.screen--result').waitFor({ timeout: 10000 });
    await p.page.waitForFunction(() => !document.querySelector('[data-download="png"]').disabled, null, { timeout: 20000 });
  }
  log('strip developed and downloadable for both');
  await host.page.waitForTimeout(1500);
  await guest.page.waitForTimeout(1500);
  await shot(guest, 'result');
  await shot(host, 'result', { fullPage: true });

  const status = await host.page.locator('[data-strip-status]').textContent();
  log(`strip status: ${status}`);

  // Customise from the host side; the guest's preview follows.
  await host.page.getByLabel('Title').fill('Asha & Ben · Goa');
  await host.page.locator('label.chip:has(input[value="NOIR"])').click();
  await host.page.locator('label.chip:has(input[value="PAIRS"])').click();
  await guest.page.waitForFunction(() => document.querySelector('input[name="theme"][value="NOIR"]').checked
      && document.querySelector('input[name="layout"][value="PAIRS"]').checked, null, { timeout: 10000 });
  await guest.page.waitForFunction(() => !document.querySelector('[data-download="png"]').disabled, null, { timeout: 20000 });
  await host.page.waitForFunction(() => !document.querySelector('[data-download="png"]').disabled, null, { timeout: 20000 });
  log('host customisation synced to guest and re-rendered');
  await guest.page.waitForTimeout(1600);
  await shot(guest, 'result-customised');

  // Downloads
  const [pngDl] = await Promise.all([guest.page.waitForEvent('download'), guest.page.locator('[data-download="png"]').click()]);
  const pngPath = join(OUT, 'strip.png');
  await pngDl.saveAs(pngPath);
  const [jpgDl] = await Promise.all([guest.page.waitForEvent('download'), guest.page.locator('[data-download="jpeg"]').click()]);
  const jpgPath = join(OUT, 'strip.jpg');
  await jpgDl.saveAs(jpgPath);
  log(`downloaded ${pngDl.suggestedFilename()} and ${jpgDl.suggestedFilename()}`);

  // Reload: the guest returns straight to the result (session restore).
  await guest.page.reload();
  await guest.page.locator('.screen--result').waitFor();
  log('reload restores the session straight into the result');

  // Back to the classic layout for the final reference image.
  await guest.page.locator('label.chip:has(input[value="CLASSIC"])').click();
  await guest.page.locator('label.chip:has(input[value="CREAM"])').click();
  await guest.page.waitForTimeout(800);
  await guest.page.waitForFunction(() => !document.querySelector('[data-download="png"]').disabled, null, { timeout: 20000 });
  const [classicDl] = await Promise.all([guest.page.waitForEvent('download'), guest.page.locator('[data-download="png"]').click()]);
  await classicDl.saveAs(join(OUT, 'strip-classic.png'));
  log('classic strip downloaded');

  writeFileSync(join(OUT, 'room.txt'), code);
} catch (err) {
  console.error('E2E FAILED:', err.message);
  for (const ctx of browser.contexts()) {
    for (const [i, page] of ctx.pages().entries()) {
      await page.screenshot({ path: join(OUT, `failure-${i}-${Date.now()}.png`) }).catch(() => {});
    }
  }
  errors.push(err.message);
} finally {
  await browser.close();
}

if (errors.length) {
  console.error('\nErrors:\n' + errors.map((e) => '  - ' + e).join('\n'));
  process.exit(1);
}
console.log(`\nBrowser E2E passed. Screenshots in ${OUT}`);
