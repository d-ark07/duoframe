// Verifies the strip renderer's alternating order (host 1, guest 1, host 2, guest 2 …) by drawing solid-colour
// "photos" (host = dark, guest = terracotta, brightness rising with the photo number) through the real
// frontend/js/strip.js in Chrome and sampling the centre of every frame. Also writes a reference PNG.
//   cd <dir with playwright-core> && node /path/to/strip-order-check.mjs [baseUrl] [out.png]
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

const require = createRequire(join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright-core');
const BASE = process.argv[2] ?? 'http://localhost:8080';
const OUT = process.argv[3] ?? '/tmp/duoframe-shots/strip-order.png';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
const page = await browser.newPage();
await page.goto(BASE);
const result = await page.evaluate(async () => {
  const strip = await import('/js/strip.js');
  await strip.ensureFonts();
  const solid = async (r, g, b, label) => {
    const c = document.createElement('canvas');
    c.width = 900; c.height = 1200;
    const ctx = c.getContext('2d');
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, 900, 1200);
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.font = '400 260px "Instrument Serif"';
    ctx.textAlign = 'center';
    ctx.fillText(label, 450, 1080);
    return createImageBitmap(c);
  };
  const host = await Promise.all([1, 2, 3, 4].map((i) => solid(30 + i * 20, 30 + i * 20, 40 + i * 20, `A${i}`)));
  const guest = await Promise.all([1, 2, 3, 4].map((i) => solid(150 + i * 20, 60 + i * 15, 40 + i * 10, `B${i}`)));
  const out = {};
  for (const layout of ['CLASSIC', 'PAIRS']) {
    const canvas = strip.renderStrip({
      images: { host, guest },
      names: { host: 'Asha', guest: 'Ben' },
      settings: { title: null, date: '2026-12-05', theme: 'CREAM', layout, filter: 'NATURAL' },
    });
    // Sample the colour at 30% height of each frame by scanning for frame rectangles (non-paper runs).
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const columnX = layout === 'PAIRS' ? [Math.round(W * 0.28), Math.round(W * 0.72)] : [Math.round(W / 2)];
    const isPaper = ([r, g, b]) => Math.abs(r - 247) < 12 && Math.abs(g - 241) < 12 && Math.abs(b - 230) < 14;
    const frames = [];
    for (const x of columnX) {
      const col = ctx.getImageData(x, 0, 1, H).data;
      let start = null;
      for (let y = 0; y < H; y++) {
        const px = [col[y * 4], col[y * 4 + 1], col[y * 4 + 2]];
        const frame = !isPaper(px) && y > H * 0.03 && y < H * 0.97;
        if (frame && start == null) start = y;
        if ((!frame || y === H - 1) && start != null) {
          if (y - start > W * 0.2) frames.push({ x, top: start, h: y - start });
          start = null;
        }
      }
    }
    frames.sort((a, b) => a.top - b.top || a.x - b.x);
    const order = frames.map((f) => {
      const [r, g, b] = ctx.getImageData(f.x, Math.round(f.top + f.h * 0.3), 1, 1).data;
      return r - b > 60 ? 'B' : 'A';
    });
    out[layout] = { size: [W, H], frames: frames.length, order: order.join('') };
    if (layout === 'CLASSIC') out.png = canvas.toDataURL('image/png');
  }
  return out;
});
writeFileSync(OUT, Buffer.from(result.png.split(',')[1], 'base64'));
delete result.png;
console.log(JSON.stringify(result));
const ok = result.CLASSIC.order === 'ABABABAB' && result.PAIRS.order === 'ABABABAB';
console.log(ok ? 'Alternating order verified for both layouts.' : 'ORDER MISMATCH');
await browser.close();
process.exit(ok ? 0 : 1);
