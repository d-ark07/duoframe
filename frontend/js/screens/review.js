// After four photos: a contact sheet of the participant's shots with retake per photo, and the hand-over button —
// "Pass to partner" for the host, "Develop our strip" for the guest.
import { authImg } from '../images.js';
import { SLOTS } from '../booth.js';
import { $, html, icon, raw, setBusy, toast } from '../ui.js';

export function reviewScreen(app, booth) {
  let root;
  let submitting = false;

  const render = () => {
    const failed = booth.failedUploads;
    const waitingForPartner = booth.isHost && !booth.state.guest.joined;
    const label = booth.isHost ? `Pass to ${booth.state.guest.name ?? 'partner'}` : 'Develop our strip';
    root.innerHTML = String(html`
      <div class="review">
        <header class="review__head">
          <p class="eyebrow">All four taken</p>
          <h1 class="title">${booth.isHost ? html`Happy with these?<br><em>Pass the booth along.</em>` : html`That’s a wrap.<br><em>Ready to develop?</em>`}</h1>
          <p class="muted">${booth.isHost
            ? 'Tap a photo to retake it. Once you pass the booth, your four are locked in.'
            : 'Tap a photo to retake it. Once you finish, the strip is revealed to both of you.'}</p>
        </header>

        <div class="contact-sheet">
          ${SLOTS.map((slot) => {
            const s = booth.mySlot(slot);
            const img = s.localUrl ? raw(`<img src="${s.localUrl}" alt="Photo ${slot}" class="is-loaded">`)
              : s.url ? raw(authImg(booth.images, s.url, `Photo ${slot}`)) : '';
            return html`<figure class="print is-${s.status}" style="--r:${[-2, 1.5, -1, 2][slot - 1]}deg">
              <div class="print__img">${img}
                ${s.status === 'uploading' || s.status === 'queued' ? raw('<span class="print__badge"><span class="spinner"></span>Saving</span>') : ''}
                ${s.status === 'failed' ? raw('<span class="print__badge print__badge--error">Not saved</span>') : ''}
              </div>
              <figcaption><span>${String(slot).padStart(2, '0')}</span>
                <button class="link-btn" data-retake="${slot}">${icon('retake')}Retake</button></figcaption>
            </figure>`;
          })}
        </div>

        <footer class="review__actions">
          ${failed ? html`<div class="notice notice--error">${icon('wifi')}<span>${failed === 1 ? 'One photo' : `${failed} photos`} couldn’t be saved.</span>
              <button class="btn btn--small btn--light" data-retry>Retry</button></div>` : ''}
          ${waitingForPartner ? html`<div class="notice">${icon('link')}<span>Your partner hasn’t joined yet — you can pass the booth once they’re in.</span></div>` : ''}
          <button class="btn btn--primary btn--lg btn--block" data-submit ${waitingForPartner || failed ? 'disabled' : ''}>
            ${icon(booth.isHost ? 'arrow' : 'sparkle')}<span>${label}</span>
          </button>
        </footer>
      </div>`);

    booth.images.hydrate(root);
    root.querySelectorAll('[data-retake]').forEach((b) =>
      b.addEventListener('click', () => booth.openCamera(Number(b.dataset.retake))));
    $('[data-retry]', root)?.addEventListener('click', () => booth.retryUploads());
    $('[data-submit]', root)?.addEventListener('click', submit);
  };

  const submit = async (e) => {
    if (submitting) return;
    submitting = true;
    const button = e.currentTarget;
    setBusy(button, true, booth.uploading ? 'Saving photos…' : booth.isHost ? 'Passing…' : 'Developing…');
    try {
      await booth.submit();
      // The state change re-routes to the lobby (host) or the result screen (guest).
    } catch (err) {
      submitting = false;
      toast(err.message, { kind: 'error' });
      if (root) render();
    }
  };

  return {
    key: 'review',
    mount(container) {
      root = container;
      container.classList.add('screen--review');
      render();
      booth.setActivity('review');
    },
    update() {
      if (!submitting) render();
    },
    onPending() {
      if (!submitting) render();
    },
    unmount() {
      root = null;
    },
    focusTarget: () => root && $('h1', root),
  };
}
