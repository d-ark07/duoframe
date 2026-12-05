// Full-screen, Instagram-style capture: vertical 3:4 preview, big shutter button, a 1/4…4/4 counter, a vertical
// rail of four slots, an optional 3-second timer and a retake/confirm step after every shot.
import { Camera, CameraError } from '../camera.js';
import { authImg } from '../images.js';
import { SLOTS } from '../booth.js';
import { $, html, icon, raw, sleep, toast } from '../ui.js';

const TIMER_KEY = 'duoframe.timer';

export function cameraScreen(app, booth) {
  let root;
  let camera;
  let shot = null; // { blob, url } while reviewing a fresh capture
  let busy = false;
  let timerOn = localStorage.getItem(TIMER_KEY) !== 'off';
  let countdownAbort = null;
  let lastSlot = null;

  const slotLabel = () => {
    const slot = booth.targetSlot();
    return slot ? `${slot}/4` : '4/4';
  };

  const rail = () => html`
    ${SLOTS.map((slot) => {
      const s = booth.mySlot(slot);
      const target = booth.targetSlot() === slot;
      const img = s.localUrl ? raw(`<img src="${s.localUrl}" alt="" class="is-loaded">`)
        : s.url ? raw(authImg(booth.images, s.url, '')) : '';
      return html`<button class="rail__slot is-${s.status} ${target ? 'is-target' : ''}" data-slot="${slot}"
          aria-label="Photo ${slot}${s.status === 'empty' ? ', empty' : ', tap to retake'}" ${s.status === 'empty' ? 'disabled' : ''}>
        <span class="rail__n">${slot}</span>${img}
        ${s.status === 'uploading' || s.status === 'queued' ? raw('<span class="rail__spin" aria-hidden="true"></span>') : ''}
        ${s.status === 'failed' ? raw('<span class="rail__warn" aria-hidden="true">!</span>') : ''}
      </button>`;
    })}`;

  const renderRail = () => {
    const el = $('[data-rail]', root);
    if (!el) return;
    el.innerHTML = String(rail());
    booth.images.hydrate(el);
    $('[data-counter]', root).textContent = slotLabel();
    const retaking = booth.retakeSlot != null;
    $('[data-mode]', root).textContent = retaking ? `Retaking photo ${booth.retakeSlot}` : '';
    $('[data-mode]', root).hidden = !retaking;
  };

  const showReview = (on) => {
    root.classList.toggle('is-reviewing', on);
    const review = $('[data-review]', root);
    review.hidden = !on;
    if (on) {
      $('[data-shot]', root).src = shot.url;
      $('[data-confirm]', root).focus();
    }
    booth.setActivity(on ? 'review' : 'camera');
  };

  const startCamera = async (facing) => {
    const status = $('[data-cam-status]', root);
    status.hidden = true;
    root.classList.add('is-starting');
    try {
      await camera.start(facing);
      root.classList.toggle('is-mirrored', camera.mirrored);
      $('[data-flip]', root).hidden = !(await camera.canSwitch());
      $('[data-shutter]', root).disabled = false;
    } catch (err) {
      const e = err instanceof CameraError ? err : new CameraError('unknown', 'The camera could not be started.');
      status.hidden = false;
      $('[data-cam-message]', root).textContent = e.message;
      $('[data-shutter]', root).disabled = true;
      $('[data-cam-retry]', root).hidden = e.kind === 'insecure' || e.kind === 'unsupported';
    } finally {
      root.classList.remove('is-starting');
    }
  };

  const countdown = async () => {
    const el = $('[data-countdown]', root);
    const controller = new AbortController();
    countdownAbort = controller;
    el.hidden = false;
    for (let n = 3; n > 0; n--) {
      if (controller.signal.aborted) break;
      el.textContent = n;
      el.classList.remove('tick');
      void el.offsetWidth;
      el.classList.add('tick');
      await sleep(900);
    }
    el.hidden = true;
    countdownAbort = null;
    return !controller.signal.aborted;
  };

  const capture = async () => {
    if (busy || shot || !booth.targetSlot()) return;
    busy = true;
    $('[data-shutter]', root).classList.add('is-armed');
    try {
      if (timerOn && !(await countdown())) return;
      const blob = await camera.capture();
      const flash = $('[data-flash]', root);
      flash.classList.remove('go');
      void flash.offsetWidth;
      flash.classList.add('go');
      shot = { blob, url: URL.createObjectURL(blob) };
      showReview(true);
    } catch (err) {
      toast(err.message, { kind: 'error' });
    } finally {
      busy = false;
      $('[data-shutter]', root)?.classList.remove('is-armed');
    }
  };

  const discardShot = () => {
    if (shot) URL.revokeObjectURL(shot.url);
    shot = null;
    showReview(false);
  };

  const confirm = () => {
    if (!shot) return;
    const slot = booth.targetSlot();
    booth.confirmPhoto(slot, shot.blob);
    URL.revokeObjectURL(shot.url);
    shot = null;
    booth.retakeSlot = null;
    showReview(false);
    // After the fourth photo, go to the review screen.
    if (booth.slotCount() === 4) {
      booth.closeCamera();
    } else {
      renderRail();
    }
  };

  const onKey = (e) => {
    if (e.target.closest?.('input, textarea')) return;
    if (e.key === ' ' || e.key === 'Enter') {
      if (shot) return; // buttons handle their own Enter
      e.preventDefault();
      capture();
    } else if (e.key === 'Escape') {
      if (countdownAbort) countdownAbort.abort();
      else if (shot) discardShot();
      else booth.closeCamera();
    }
  };

  return {
    key: 'camera',
    async mount(container) {
      root = container;
      container.classList.add('screen--camera');
      container.innerHTML = String(html`
        <div class="cam">
          <div class="cam__viewport">
            <video class="cam__video" data-video autoplay muted playsinline></video>
            <div class="cam__guides" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
            <div class="cam__countdown" data-countdown aria-live="assertive" hidden></div>
            <div class="cam__flash" data-flash aria-hidden="true"></div>
            <div class="cam__status" data-cam-status hidden>
              ${icon('camera')}
              <p data-cam-message></p>
              <button class="btn btn--light btn--small" data-cam-retry>${icon('retake')}<span>Try again</span></button>
            </div>
            <div class="cam__review" data-review hidden>
              <img data-shot alt="Your new photo">
            </div>

            <header class="cam__top">
              <button class="icon-btn" data-close aria-label="Close camera">${icon('close')}</button>
              <div class="cam__counter"><span data-counter>${slotLabel()}</span><small data-mode hidden></small></div>
              <button class="icon-btn ${timerOn ? 'is-on' : ''}" data-timer aria-pressed="${timerOn}" aria-label="3-second timer">${icon('timer')}<b>3s</b></button>
            </header>

            <nav class="rail" data-rail aria-label="Your four photos">${rail()}</nav>
          </div>

          <footer class="cam__bar">
            <div class="cam__bar-side"></div>
            <div class="cam__controls" data-controls>
              <button class="shutter" data-shutter aria-label="Take photo" disabled><span></span></button>
            </div>
            <div class="cam__review-actions" data-review-actions>
              <button class="btn btn--light" data-retake>${icon('retake')}<span>Retake</span></button>
              <button class="btn btn--primary" data-confirm>${icon('check')}<span>Use photo</span></button>
            </div>
            <div class="cam__bar-side cam__bar-side--end">
              <button class="icon-btn" data-flip aria-label="Switch camera" hidden>${icon('flip')}</button>
            </div>
          </footer>
        </div>`);

      booth.images.hydrate(container);
      camera = new Camera($('[data-video]', container));
      camera.onEnded = () => toast('The camera stopped. Tap “Try again” to restart it.', { kind: 'error' });

      $('[data-shutter]', container).addEventListener('click', capture);
      $('[data-retake]', container).addEventListener('click', discardShot);
      $('[data-confirm]', container).addEventListener('click', confirm);
      $('[data-close]', container).addEventListener('click', () => {
        if (countdownAbort) countdownAbort.abort();
        booth.closeCamera();
      });
      $('[data-flip]', container).addEventListener('click', () => startCamera(camera.facing === 'user' ? 'environment' : 'user'));
      $('[data-cam-retry]', container).addEventListener('click', () => startCamera());
      $('[data-timer]', container).addEventListener('click', (e) => {
        timerOn = !timerOn;
        localStorage.setItem(TIMER_KEY, timerOn ? 'on' : 'off');
        e.currentTarget.classList.toggle('is-on', timerOn);
        e.currentTarget.setAttribute('aria-pressed', String(timerOn));
      });
      $('[data-rail]', container).addEventListener('click', (e) => {
        const button = e.target.closest('[data-slot]');
        if (!button || shot || busy) return;
        const slot = Number(button.dataset.slot);
        booth.retakeSlot = booth.retakeSlot === slot ? null : slot;
        renderRail();
      });
      document.addEventListener('keydown', onKey);

      booth.setActivity('camera');
      lastSlot = booth.targetSlot();
      await startCamera('user');
    },
    update() {
      if (!root) return;
      renderRail();
      lastSlot = booth.targetSlot();
    },
    onPending() {
      renderRail();
    },
    unmount() {
      document.removeEventListener('keydown', onKey);
      countdownAbort?.abort();
      if (shot) URL.revokeObjectURL(shot.url);
      camera?.stop();
      booth.setActivity('idle');
      root = null;
    },
    focusTarget: () => root && $('[data-shutter]', root),
  };
}
