// Composes the final strip with the Canvas API. The layout is pure arithmetic on fixed sizes and the fonts are
// self-hosted, so both partners' browsers draw the same strip from the same photos and settings.
//
// Order is always alternating: host 1, guest 1, host 2, guest 2, host 3, guest 3, host 4, guest 4.

export const THEMES = {
  CREAM: { label: 'Cream', paper: '#f7f1e6', ink: '#2b2420', muted: '#8a7d70', frame: '#ffffff', line: '#e6dccd', accent: '#c4694f' },
  BLUSH: { label: 'Blush', paper: '#f6e4de', ink: '#3a2622', muted: '#9a7a72', frame: '#fffaf8', line: '#ead2ca', accent: '#c4694f' },
  SAGE: { label: 'Sage', paper: '#e5eadd', ink: '#27301f', muted: '#76806a', frame: '#fbfcf8', line: '#d3dbc7', accent: '#5f7a52' },
  NOIR: { label: 'Noir', paper: '#1e1b19', ink: '#f4ede3', muted: '#a39689', frame: '#2c2826', line: '#3a3532', accent: '#e09a7e' },
};

export const FILTERS = {
  NATURAL: { label: 'Natural', css: 'none' },
  WARM: { label: 'Warm', css: 'sepia(0.22) saturate(1.12) contrast(1.04) brightness(1.03)' },
  MONO: { label: 'B&W', css: 'grayscale(1) contrast(1.12) brightness(1.04)' },
};

export const LAYOUTS = {
  CLASSIC: { label: 'Classic strip' },
  PAIRS: { label: 'Side by side' },
};

const FRAME_ASPECT = 4 / 3; // height / width of every photo
const FONTS = [
  '400 10px "Instrument Serif"',
  'italic 400 10px "Instrument Serif"',
  '500 10px "DM Sans"',
  '500 10px "DM Mono"',
];

let fontsReady;
export function ensureFonts() {
  fontsReady ??= Promise.all(FONTS.map((f) => document.fonts.load(f).catch(() => null))).then(() => document.fonts.ready);
  return fontsReady;
}

/** Interleaves the two sets of four photos into the strip order. */
export function alternate(hostImages, guestImages) {
  const order = [];
  for (let i = 0; i < 4; i++) {
    order.push({ image: hostImages[i], owner: 'HOST', index: i });
    order.push({ image: guestImages[i], owner: 'GUEST', index: i });
  }
  return order;
}

export function defaultTitle(hostName, guestName) {
  return [hostName, guestName].filter(Boolean).join(' & ');
}

export function formatStripDate(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date
    .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .toUpperCase()
    .replace(/ /g, ' · ');
}

/**
 * Draws the strip.
 * @param {object} p
 *   images: { host: ImageBitmap[4]|HTMLImageElement[4], guest: [...] }
 *   names: { host, guest }
 *   settings: { title, date, theme, layout, filter }  (title null => names; '' => hidden; date null => hidden)
 *   width: output width in px (default 1200 classic / 1600 pairs)
 */
export function renderStrip({ images, names, settings, width }) {
  const theme = THEMES[settings.theme] ?? THEMES.CREAM;
  const filter = FILTERS[settings.filter] ?? FILTERS.NATURAL;
  const pairs = settings.layout === 'PAIRS';
  // Full-resolution output: classic frames are 792 px wide (close to the 900 px captures), roughly 900 × 8950 px.
  const W = width ?? (pairs ? 1500 : 900);
  const u = W / 1200; // layout unit: everything scales with the width

  const margin = Math.round((pairs ? 64 : 72) * u);
  const gap = Math.round((pairs ? 28 : 30) * u);
  const columns = pairs ? 2 : 1;
  const rows = pairs ? 4 : 8;
  const frameW = Math.floor((W - margin * 2 - gap * (columns - 1)) / columns);
  const frameH = Math.round(frameW * FRAME_ASPECT);

  const title = settings.title == null ? defaultTitle(names.host, names.guest) : settings.title.trim();
  const dateText = formatStripDate(settings.date);
  const titleSize = Math.round((pairs ? 84 : 92) * u);
  const headerTop = Math.round(96 * u);
  let headerH = 0;
  if (title) headerH += titleSize * 1.15;
  if (dateText) headerH += Math.round(46 * u);
  headerH = headerH ? Math.round(headerH + 44 * u) : Math.round(20 * u);

  const photosTop = headerTop + headerH;
  const photosH = rows * frameH + (rows - 1) * gap;
  const footerH = Math.round(168 * u);
  const H = photosTop + photosH + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';

  // Paper with a very subtle vignette, like real photo paper.
  ctx.fillStyle = theme.paper;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, H * 0.4, W * 0.2, W / 2, H * 0.4, H * 0.75);
  glow.addColorStop(0, 'rgba(255,255,255,0.06)');
  glow.addColorStop(1, 'rgba(0,0,0,0.05)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Header
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  let y = headerTop;
  if (title) {
    y += titleSize * 0.82;
    ctx.fillStyle = theme.ink;
    ctx.font = `italic 400 ${fitFont(ctx, title, titleSize, W - margin * 2, 'italic 400', '"Instrument Serif"')}px "Instrument Serif"`;
    ctx.fillText(title, W / 2, y);
    y += titleSize * 0.33;
  }
  if (dateText) {
    y += Math.round(40 * u);
    ctx.fillStyle = theme.muted;
    ctx.font = `500 ${Math.round(24 * u)}px "DM Mono"`;
    drawTracked(ctx, dateText, W / 2, y, 0.18 * 24 * u);
  }

  // Photos
  const order = alternate(images.host, images.guest);
  order.forEach((item, i) => {
    const col = pairs ? i % 2 : 0;
    const row = pairs ? Math.floor(i / 2) : i;
    const x = margin + col * (frameW + gap);
    const top = photosTop + row * (frameH + gap);
    drawFrame(ctx, item.image, x, top, frameW, frameH, theme, filter.css, u);
  });

  // Footer: thin rule, wordmark, small dual mark.
  const footerTop = photosTop + photosH;
  ctx.strokeStyle = theme.line;
  ctx.lineWidth = Math.max(1, 2 * u);
  ctx.beginPath();
  const ruleY = footerTop + Math.round(58 * u);
  ctx.moveTo(W / 2 - 60 * u, ruleY);
  ctx.lineTo(W / 2 + 60 * u, ruleY);
  ctx.stroke();

  const markY = footerTop + Math.round(112 * u);
  const label = 'DUOFRAME';
  ctx.font = `500 ${Math.round(22 * u)}px "DM Sans"`;
  ctx.fillStyle = theme.muted;
  const tracking = 0.32 * 22 * u;
  const labelW = trackedWidth(ctx, label, tracking);
  const markW = 26 * u;
  const total = markW + 14 * u + labelW;
  const startX = W / 2 - total / 2;
  drawMark(ctx, startX, markY - 20 * u, 20 * u, theme);
  ctx.textAlign = 'left';
  drawTracked(ctx, label, startX + markW + 14 * u, markY, tracking, 'left');

  return canvas;
}

function drawFrame(ctx, image, x, y, w, h, theme, filterCss, u) {
  const radius = Math.round(10 * u);
  // Soft shadow under each print.
  ctx.save();
  ctx.shadowColor = 'rgba(40, 28, 20, 0.16)';
  ctx.shadowBlur = Math.round(18 * u);
  ctx.shadowOffsetY = Math.round(6 * u);
  ctx.fillStyle = theme.frame;
  roundRect(ctx, x, y, w, h, radius);
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRect(ctx, x, y, w, h, radius);
  ctx.clip();
  if (image) {
    if (filterCss !== 'none') ctx.filter = filterCss;
    const iw = image.width ?? image.naturalWidth;
    const ih = image.height ?? image.naturalHeight;
    // cover-fit (all captured photos are 3:4 already; this only guards against odd sizes)
    const scale = Math.max(w / iw, h / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    ctx.filter = 'none';
  } else {
    ctx.fillStyle = theme.line;
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();

  // Subtle inner border.
  ctx.save();
  ctx.strokeStyle = 'rgba(0,0,0,0.08)';
  ctx.lineWidth = Math.max(1, 1.5 * u);
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, radius);
  ctx.stroke();
  ctx.restore();
}

function drawMark(ctx, x, y, h, theme) {
  const w = h * 0.42;
  ctx.fillStyle = theme.ink;
  roundRect(ctx, x, y, w, h, 2);
  ctx.fill();
  ctx.fillStyle = theme.accent;
  roundRect(ctx, x + w + h * 0.16, y, w, h, 2);
  ctx.fill();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function trackedWidth(ctx, text, tracking) {
  let width = 0;
  for (const ch of text) width += ctx.measureText(ch).width + tracking;
  return width - tracking;
}

function drawTracked(ctx, text, x, y, tracking, align = 'center') {
  const total = trackedWidth(ctx, text, tracking);
  let cursor = align === 'center' ? x - total / 2 : x;
  const prev = ctx.textAlign;
  ctx.textAlign = 'left';
  for (const ch of text) {
    ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + tracking;
  }
  ctx.textAlign = prev;
}

function fitFont(ctx, text, size, maxWidth, prefix, family) {
  let s = size;
  ctx.font = `${prefix} ${s}px ${family}`;
  while (s > 24 && ctx.measureText(text).width > maxWidth) {
    s -= 2;
    ctx.font = `${prefix} ${s}px ${family}`;
  }
  return s;
}

export function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the strip.'))), type, quality));
}

export function loadImage(blob) {
  if ('createImageBitmap' in window) return createImageBitmap(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = URL.createObjectURL(blob);
  });
}
