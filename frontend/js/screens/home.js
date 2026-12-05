// Landing page, invitation (join) page and full-page messages.
import * as api from '../api.js';
import { clearPendingToken, latestSession, pendingToken, rememberName, rememberedName, saveSession } from '../session.js';
import { $, html, icon, localIsoDate, prettyCode, raw, setBusy } from '../ui.js';

const CODE_CHARS = /[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]/g;

export function normalizeCodeInput(value) {
  return value.toUpperCase().replace(/[O]/g, '0').replace(/[IL]/g, '1').replace(CODE_CHARS, '').slice(0, 6);
}

function stripIllustration() {
  // Decorative CSS-only preview of an alternating strip (no real photos on the landing page).
  const frames = [1, 2, 3, 4, 5, 6, 7, 8]
    .map((i) => `<span class="demo-frame demo-frame--${i % 2 ? 'a' : 'b'}" style="--i:${i}"><i></i></span>`)
    .join('');
  return html`<div class="demo-strip" aria-hidden="true">
    <div class="demo-strip__title">you &amp; me</div>
    ${raw(frames)}
    <div class="demo-strip__brand"><span class="brand__mark"><i></i><i></i></span>DUOFRAME</div>
  </div>`;
}

export function landingScreen(app) {
  let root;
  return {
    key: 'landing',
    mount(container) {
      root = container;
      const last = latestSession();
      container.classList.add('screen--landing');
      container.innerHTML = String(html`
        <div class="landing">
          <section class="landing__hero">
            <p class="eyebrow">A photo booth for two</p>
            <h1 class="display">Four photos each.<br><em>One strip together.</em></h1>
            <p class="lede">Open a booth, send the link to someone you love, and take turns in front of your own cameras.
              DuoFrame weaves your eight photos into a single keepsake strip.</p>

            <form class="card start-card" data-create novalidate>
              <label class="field">
                <span class="field__label">Your name</span>
                <input class="input" name="name" autocomplete="nickname" maxlength="24" placeholder="e.g. Asha"
                  value="${rememberedName()}" required>
              </label>
              <button class="btn btn--primary btn--lg btn--block" type="submit" data-create-btn>
                ${icon('sparkle')}<span>Create a Room</span>
              </button>
              <p class="form-error" data-create-error role="alert" hidden></p>

              <div class="divider"><span>or join your partner</span></div>

              <div class="join-row">
                <label class="field field--code">
                  <span class="sr-only">Room code</span>
                  <input class="input input--code" name="code" inputmode="text" autocomplete="off" autocapitalize="characters"
                    spellcheck="false" placeholder="ROOM CODE" maxlength="7" aria-label="Room code">
                </label>
                <button class="btn btn--ghost" type="button" data-join-btn>${icon('arrow')}<span>Join a Room</span></button>
              </div>
            </form>

            ${last ? html`<a class="resume" href="/r/${last.code}" data-link>
                ${icon('back', 'icon--flip')}<span>Back to booth <b>${prettyCode(last.code)}</b></span></a>` : ''}
          </section>

          <aside class="landing__art">${stripIllustration()}</aside>

          <ol class="steps">
            <li><span class="steps__n">1</span><div><b>Open a booth</b><p>Create a room and share the invite link or code.</p></div></li>
            <li><span class="steps__n">2</span><div><b>Take turns</b><p>You shoot four photos, then pass the booth to your partner.</p></div></li>
            <li><span class="steps__n">3</span><div><b>Keep the strip</b><p>Your photos alternate on one strip you can both download.</p></div></li>
          </ol>
        </div>`);

      const form = $('[data-create]', container);
      const nameInput = form.elements.name;
      const codeInput = form.elements.code;
      const error = $('[data-create-error]', container);
      const showError = (message) => {
        error.textContent = message;
        error.hidden = !message;
      };

      codeInput.addEventListener('input', () => {
        const normalized = normalizeCodeInput(codeInput.value);
        codeInput.value = normalized.length > 3 ? `${normalized.slice(0, 3)}-${normalized.slice(3)}` : normalized;
      });
      codeInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          join();
        }
      });

      const requireName = () => {
        const name = nameInput.value.trim();
        if (!name) {
          showError('Add your name first, so your partner knows who invited them.');
          nameInput.focus();
          return null;
        }
        return name;
      };

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        showError('');
        const name = requireName();
        if (!name) return;
        const button = $('[data-create-btn]', container);
        setBusy(button, true, 'Opening booth…');
        try {
          const token = pendingToken('create');
          const session = await api.createRoom(name, token, localIsoDate());
          clearPendingToken('create');
          rememberName(name);
          saveSession(session.roomCode, { token, role: session.role, name });
          app.navigate(`/r/${session.roomCode}`);
        } catch (err) {
          showError(err.message);
          setBusy(button, false);
        }
      });

      const join = async () => {
        showError('');
        const code = normalizeCodeInput(codeInput.value);
        if (code.length !== 6) {
          showError('Room codes have 6 characters, like K7P-Q2M.');
          codeInput.focus();
          return;
        }
        const name = nameInput.value.trim();
        if (!name) {
          // Without a name, the invitation page asks for it (and shows who invited them).
          app.navigate(`/r/${code}`);
          return;
        }
        const button = $('[data-join-btn]', container);
        setBusy(button, true, 'Joining…');
        try {
          await joinAndEnter(app, code, name);
        } catch (err) {
          showError(err.code === 'ROOM_NOT_FOUND' ? 'No booth with that code. Double-check it with your partner.' : err.message);
          setBusy(button, false);
        }
      };
      $('[data-join-btn]', container).addEventListener('click', join);
    },
    update() {},
    unmount() {
      root = null;
    },
    focusTarget: () => root && $('h1', root),
  };
}

async function joinAndEnter(app, code, name) {
  const token = pendingToken(`join:${code}`);
  const session = await api.joinRoom(code, name, token);
  clearPendingToken(`join:${code}`);
  rememberName(name);
  saveSession(session.roomCode, { token, role: session.role, name });
  app.navigate(`/r/${session.roomCode}`, { replace: true });
}

export function joinScreen(app, code) {
  let root;
  let disposed = false;
  return {
    key: `join:${code}`,
    async mount(container) {
      root = container;
      container.classList.add('screen--center');
      container.innerHTML = String(html`<div class="card invite-card is-loading" aria-busy="true">
          <div class="skeleton skeleton--title"></div><div class="skeleton"></div><div class="skeleton skeleton--btn"></div>
        </div>`);
      let preview;
      try {
        preview = await api.invitePreview(code);
      } catch (err) {
        if (disposed) return;
        app.show(messageScreen(app, err.code === 'ROOM_NOT_FOUND'
          ? { title: 'This booth doesn’t exist', body: 'The link may be mistyped, or the booth expired. Ask your partner for a fresh invite.' }
          : { title: 'We couldn’t reach the booth', body: err.message, retry: true }));
        return;
      }
      if (disposed) return;
      if (preview.availability === 'FULL') {
        app.show(messageScreen(app, {
          title: 'This booth is full',
          body: `${preview.hostName ?? 'The host'}’s booth already has two people in it. A DuoFrame booth is made for exactly two.`,
        }));
        return;
      }
      container.innerHTML = String(html`
        <form class="card invite-card" novalidate>
          <div class="invite-card__avatars" aria-hidden="true">
            <span class="avatar avatar--host">${(preview.hostName ?? '?').charAt(0).toUpperCase()}</span>
            <span class="avatar avatar--empty">?</span>
          </div>
          <p class="eyebrow">Booth ${prettyCode(preview.code)}</p>
          <h1 class="title">${preview.hostName ?? 'Someone'} invited you<br><em>to a photo booth</em></h1>
          <p class="muted">They’ll take four photos first, then pass the booth to you. Your photos alternate with theirs on one shared strip.</p>
          <label class="field">
            <span class="field__label">Your name</span>
            <input class="input" name="name" autocomplete="nickname" maxlength="24" placeholder="e.g. Ben" value="${rememberedName()}" required>
          </label>
          <button class="btn btn--primary btn--lg btn--block" type="submit">${icon('arrow')}<span>Join the booth</span></button>
          <p class="form-error" role="alert" hidden></p>
        </form>`);
      const form = $('form', container);
      const error = $('.form-error', container);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = form.elements.name.value.trim();
        error.hidden = true;
        if (!name) {
          error.textContent = 'Please add your name.';
          error.hidden = false;
          form.elements.name.focus();
          return;
        }
        const button = $('button', form);
        setBusy(button, true, 'Joining…');
        try {
          await joinAndEnter(app, code, name);
        } catch (err) {
          error.textContent = err.code === 'ROOM_FULL' ? 'Someone else just joined this booth.' : err.message;
          error.hidden = false;
          setBusy(button, false);
        }
      });
      if (!form.elements.name.value) form.elements.name.focus();
    },
    update() {},
    unmount() {
      disposed = true;
      root = null;
    },
    focusTarget: () => root && $('h1', root),
  };
}

export function messageScreen(app, { title, body, retry = false, action }) {
  let root;
  return {
    key: `message:${title}`,
    mount(container) {
      root = container;
      container.classList.add('screen--center');
      container.innerHTML = String(html`
        <div class="card message-card">
          <div class="message-card__mark" aria-hidden="true"><span class="brand__mark"><i></i><i></i></span></div>
          <h1 class="title">${title}</h1>
          <p class="muted">${body}</p>
          <div class="message-card__actions">
            ${retry ? html`<button class="btn btn--primary" data-retry>${icon('retake')}<span>Try again</span></button>` : ''}
            ${action ? html`<button class="btn btn--primary" data-action>${action.label}</button>` : ''}
            <a class="btn btn--ghost" href="/" data-link>${icon('sparkle')}<span>Start a new booth</span></a>
          </div>
        </div>`);
      $('[data-retry]', container)?.addEventListener('click', () => app.route());
      $('[data-action]', container)?.addEventListener('click', () => action.run());
    },
    update() {},
    unmount() {
      root = null;
    },
    focusTarget: () => root && $('h1', root),
  };
}

export function loadingScreen(label = 'Opening your booth…') {
  return {
    key: 'loading',
    mount(container) {
      container.classList.add('screen--center');
      container.setAttribute('aria-busy', 'true');
      container.innerHTML = String(html`<div class="loading-block">
        <div class="boot-mark" aria-hidden="true"><i></i><i></i></div><p class="muted">${label}</p></div>`);
    },
    update() {},
    unmount() {},
  };
}
