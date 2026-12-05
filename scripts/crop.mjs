// Crops a region of a PNG using headless Chrome's canvas (no image tooling needed).
//   cd <dir with playwright-core> && node /path/to/crop.mjs in.png out.png x y w h
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright-core');
const [input, output, x, y, w, h] = process.argv.slice(2);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
const page = await browser.newPage();
const dataUrl = 'data:image/png;base64,' + readFileSync(input).toString('base64');
const out = await page.evaluate(async ({ dataUrl, x, y, w, h }) => {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(img, x, y, w, h, 0, 0, w, h);
  return c.toDataURL('image/png');
}, { dataUrl, x: Number(x), y: Number(y), w: Number(w), h: Number(h) });
writeFileSync(output, Buffer.from(out.split(',')[1], 'base64'));
await browser.close();
