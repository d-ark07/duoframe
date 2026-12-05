// The final strip. Both partners see the same strip: one browser renders it from the shared settings and uploads the
// PNG for that settings revision, and the server keeps that file plus a JPEG copy. Downloads always come from those
// stored files, so both people get identical images.
//
// Renderer election: whoever changed the settings last renders (the guest renders the first strip, since finishing
// completes the room). If that person is offline, or nothing arrives within a few seconds, the other browser renders
// instead. The server stores only the first upload per revision, so a double render is harmless.
import * as api from '../api.js';
import { canvasToBlob, defaultTitle, ensureFonts, FILTERS, formatStripDate, LAYOUTS, renderStrip, THEMES } from '../strip.js';
import { $, html, icon, setBusy, toast } from '../ui.js';

const FALLBACK_DELAY_MS = 3500;
const SETTINGS_DEBOUNCE_MS = 450;

export function resultScreen(app, booth) {
  let root;
  let draft = null; // local edits not yet confirmed by the server
  let saveTimer = null;
  let fallbackTimer = null;
  let renderedFor = null; // settings revision already rendered/uploaded by this browser
  let previewCanvasFor = null;
  let disposed = false;
  let rendering = false;

  const serverSettings = () => {
    const s = booth.state.strip;
    return { title: s.title, date: s.date, theme: s.theme, layout: s.layout, filter: s.filter };
  };
  const settings = () => draft ?? serverSettings();
  const names = () => ({ host: booth.state.host.name, guest: booth.state.guest.name });

  async function loadImages() {
    const urls = (role) => [1, 2, 3, 4].map((slot) => booth.photoUrl(role, slot));
    const [host, guest] = await Promise.all([
      Promise.all(urls('HOST').map((u) => booth.images.bitmap(u))),
      Promise.all(urls('GUEST').map((u) => booth.images.bitmap(u))),
    ]);
    return { host, guest };
  }

  /** Draws the strip for the given settings into the on-screen preview (a scaled canvas). */
  async function drawPreview(s, key) {
    await ensureFonts();
    const images = await loadImages();
    if (disposed) return null;
    const canvas = renderStrip({ images, names: names(), settings: s });
    const holder = $('[data-strip]', root);
    if (holder && key === previewKey()) {
      canvas.className = 'strip-canvas';
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `Photo strip: ${describe(s)}`);
      holder.replaceChildren(canvas);
      holder.classList.add('is-ready');
      previewCanvasFor = key;
      requestAnimationFrame(() => {
        const viewer = $('[data-viewer]', root);
        if (viewer) root.querySelector('[data-strip-wrap]')?.classList.toggle('is-tall', viewer.scrollHeight > viewer.clientHeight + 4);
      });
    }
    return canvas;
  }

  const previewKey = () => JSON.stringify(settings());

  function describe(s) {
    const title = s.title == null ? defaultTitle(booth.state.host.name, booth.state.guest.name) : s.title;
    return `${title || 'untitled'}, eight photos alternating between ${booth.state.host.name} and ${booth.state.guest.name}`;
  }

  const shouldRenderNow = () => {
    const strip = booth.state.strip;
    if (strip.ready || renderedFor === strip.settingsRevision || draft) return false;
    const elected = strip.settingsUpdatedBy ?? 'GUEST';
    return elected === booth.role || !booth.partner.online;
  };

  /** Renders the strip for the current server settings and uploads it (if nobody else has yet). */
  async function renderAndUpload() {
    const strip = booth.state.strip;
    const revision = strip.settingsRevision;
    if (rendering || strip.ready || renderedFor === revision) return;
    rendering = true;
    renderedFor = revision;
    setDeveloping(true);
    try {
      const s = serverSettings();
      const canvas = await drawPreview(s, JSON.stringify(s));
      if (!canvas || disposed) return;
      const png = await canvasToBlob(canvas, 'image/png');
      if (booth.state.strip.ready || booth.state.strip.settingsRevision !== revision) return;
      const state = await api.uploadStrip(booth.code, booth.token, revision, png);
      booth.applyState(state);
    } catch (err) {
      if (err.code === 'STRIP_OUTDATED') {
        renderedFor = null; // settings changed meanwhile; the next snapshot triggers a new render
      } else {
        renderedFor = null;
        toast(`Couldn’t save the strip: ${err.message}`, { kind: 'error' });
      }
    } finally {
      rendering = false;
      if (!disposed) sync();
    }
  }

  function setDeveloping(on) {
    root?.querySelector('[data-strip-wrap]')?.classList.toggle('is-developing', on);
  }

  function scheduleFallback() {
    clearTimeout(fallbackTimer);
    const revision = booth.state.strip.settingsRevision;
    fallbackTimer = setTimeout(() => {
      if (!disposed && !booth.state.strip.ready && booth.state.strip.settingsRevision === revision && !draft) {
        renderAndUpload();
      }
    }, FALLBACK_DELAY_MS);
  }

  /** Reconciles preview, rendering duty and download buttons with the latest state. */
  function sync() {
    if (!root) return;
    const strip = booth.state.strip;
    const key = previewKey();
    if (previewCanvasFor !== key) {
      drawPreview(settings(), key).catch((err) => toast(err.message, { kind: 'error' }));
    }
    if (shouldRenderNow()) renderAndUpload();
    else if (!strip.ready && !draft) scheduleFallback();

    const ready = strip.ready && !draft;
    setDeveloping(!ready);
    for (const btn of root.querySelectorAll('[data-download]')) btn.disabled = !ready;
    const status = $('[data-strip-status]', root);
    if (status) {
      status.textContent = ready
        ? `${strip.width} × ${strip.height} px · saved for both of you`
        : draft ? 'Applying your changes…' : 'Developing…';
    }
  }

  function queueSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const pending = draft;
      if (!pending) return;
      try {
        const state = await api.updateStripSettings(booth.code, booth.token, pending);
        if (draft === pending) draft = null;
        booth.applyState(state);
      } catch (err) {
        toast(err.message, { kind: 'error' });
        draft = null;
        renderControls();
        sync();
      }
    }, SETTINGS_DEBOUNCE_MS);
  }

  function edit(patch) {
    draft = { ...settings(), ...patch };
    renderedFor = null;
    clearTimeout(fallbackTimer);
    sync();
    queueSave();
  }

  function renderControls() {
    const s = settings();
    const form = $('[data-controls]', root);
    if (!form) return;
    const titleInput = form.elements.title;
    if (document.activeElement !== titleInput) {
      titleInput.value = s.title == null ? defaultTitle(booth.state.host.name, booth.state.guest.name) : s.title;
    }
    form.elements.showDate.checked = s.date != null;
    for (const input of form.querySelectorAll('input[type=radio]')) input.checked = s[input.name] === input.value;
    const dateLabel = $('[data-date-label]', form);
    dateLabel.textContent = s.date ? formatStripDate(s.date) : 'Hidden';
  }

  async function download(format) {
    const strip = booth.state.strip;
    const url = format === 'png' ? strip.pngUrl : strip.jpegUrl;
    const button = root.querySelector(`[data-download="${format}"]`);
    setBusy(button, true, 'Preparing…');
    try {
      const blob = await api.fetchImage(url, booth.token);
      const name = `duoframe-${booth.code.toLowerCase()}.${format === 'png' ? 'png' : 'jpg'}`;
      const file = new File([blob], name, { type: blob.type });
      // On phones, the share sheet is the natural way to save to the photo library.
      if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
        try {
          await navigator.share({ files: [file], title: 'Our DuoFrame strip' });
          return;
        } catch (err) {
          if (err?.name === 'AbortError') return;
        }
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch (err) {
      toast(err.message, { kind: 'error' });
    } finally {
      setBusy(button, false);
    }
  }

  const radios = (name, options) => html`<div class="chips" role="radiogroup" aria-label="${name}">
    ${Object.entries(options).map(([value, o]) => html`<label class="chip ${name === 'theme' ? 'chip--swatch' : ''}">
      <input type="radio" name="${name}" value="${value}">
      ${name === 'theme' ? html`<i style="--swatch:${o.paper};--swatch-ink:${o.ink}"></i>` : ''}<span>${o.label}</span>
    </label>`)}
  </div>`;

  return {
    key: 'result',
    mount(container) {
      root = container;
      container.classList.add('screen--result');
      const { host, guest } = booth.state;
      container.innerHTML = String(html`
        <div class="result">
          <section class="result__stage">
            <div class="result__strip-wrap is-developing" data-strip-wrap>
              <div class="result__viewer" data-viewer tabindex="0" aria-label="Strip preview, scrollable">
                <div class="result__strip" data-strip>
                  <div class="strip-skeleton" aria-hidden="true">${[1, 2, 3, 4, 5, 6, 7, 8].map(() => html`<i></i>`)}</div>
                </div>
              </div>
              <div class="result__developing" aria-hidden="true"><span class="spinner"></span>Developing…</div>
              <p class="result__hint" aria-hidden="true">Scroll the strip to see all eight</p>
            </div>
          </section>

          <section class="result__panel">
            <p class="eyebrow">Your strip is ready</p>
            <h1 class="title">${host.name} <em>&amp;</em> ${guest.name}</h1>
            <p class="muted">Eight frames, alternating between you. Changes here update the strip for both of you.</p>

            <form class="card controls" data-controls novalidate>
              <label class="field">
                <span class="field__label">Title</span>
                <input class="input" name="title" maxlength="40" placeholder="Leave empty for no title" autocomplete="off">
              </label>
              <div class="field field--inline">
                <span class="field__label">Date</span>
                <label class="switch"><input type="checkbox" name="showDate"><span class="switch__track"></span>
                  <span class="switch__text" data-date-label></span></label>
              </div>
              <div class="field"><span class="field__label">Paper</span>${radios('theme', THEMES)}</div>
              <div class="field"><span class="field__label">Layout</span>${radios('layout', LAYOUTS)}</div>
              <div class="field"><span class="field__label">Film</span>${radios('filter', FILTERS)}</div>
            </form>

            <div class="downloads">
              <button class="btn btn--primary btn--lg" data-download="png" disabled>${icon('download')}<span>Download PNG</span></button>
              <button class="btn btn--secondary btn--lg" data-download="jpeg" disabled>${icon('download')}<span>JPEG</span></button>
            </div>
            <p class="fineprint" data-strip-status aria-live="polite">Developing…</p>
            <a class="link-btn" href="/" data-link>${icon('sparkle')}Start another booth</a>
          </section>
        </div>`);

      const form = $('[data-controls]', container);
      renderControls();
      form.addEventListener('submit', (e) => e.preventDefault());
      form.elements.title.addEventListener('input', (e) => edit({ title: e.target.value.slice(0, 40) }));
      form.elements.showDate.addEventListener('change', (e) => {
        const fallback = booth.state.strip.date ?? new Date(booth.state.createdAt).toISOString().slice(0, 10);
        edit({ date: e.target.checked ? (draft?.date ?? fallback) : null });
        renderControls();
      });
      for (const input of form.querySelectorAll('input[type=radio]')) {
        input.addEventListener('change', () => edit({ [input.name]: input.value }));
      }
      container.querySelectorAll('[data-download]').forEach((b) =>
        b.addEventListener('click', () => download(b.dataset.download)));

      booth.setActivity('idle');
      sync();
    },
    update({ prev } = {}) {
      if (!root) return;
      const before = prev?.strip;
      const now = booth.state.strip;
      if (before && before.settingsRevision !== now.settingsRevision && now.settingsUpdatedBy !== booth.role && !draft) {
        toast(`${booth.partnerName} updated the strip`, { kind: 'info', timeout: 2200 });
      }
      if (before && !before.ready && now.ready && !draft) {
        root.querySelector('[data-strip-wrap]')?.classList.add('is-revealed');
      }
      renderControls();
      sync();
    },
    unmount() {
      disposed = true;
      clearTimeout(saveTimer);
      clearTimeout(fallbackTimer);
      root = null;
    },
    focusTarget: () => root && $('h1', root),
  };
}
