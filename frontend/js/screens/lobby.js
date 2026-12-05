// The waiting room: both participants' connection status, whose turn it is, live photo progress, the invite link
// for the host, and the entry point into the camera when it's your turn.
import { authImg } from '../images.js';
import { SLOTS } from '../booth.js';
import { $, copyText, html, icon, initial, prettyCode, raw, setBusy, toast } from '../ui.js';

function personCard(booth, role) {
  const p = booth.state[role.toLowerCase()];
  const isMe = role === booth.role;
  const active = booth.state.activeRole === role;
  let status;
  if (!p.joined) status = html`<span class="status status--muted">Not here yet</span>`;
  else if (p.submitted) status = html`<span class="status status--done">${icon('check')}Done</span>`;
  else if (active && p.online && p.activity === 'camera') status = html`<span class="status status--live"><i></i>In front of the camera</span>`;
  else if (active) status = html`<span class="status status--live"><i></i>${isMe ? 'Your turn' : 'Their turn'}</span>`;
  else status = html`<span class="status status--muted">Waiting</span>`;

  const presence = !p.joined ? 'away' : p.online || isMe ? 'online' : 'offline';
  const presenceLabel = !p.joined ? '' : isMe ? 'You' : p.online ? 'Online' : 'Offline · reconnecting';

  return html`<article class="person ${active ? 'is-active' : ''} ${p.joined ? '' : 'is-empty'}" data-role="${role}">
    <div class="person__avatar person__avatar--${role.toLowerCase()}">
      <span>${p.joined ? initial(p.name) : '?'}</span>
      <i class="presence presence--${presence}" title="${presenceLabel}"></i>
    </div>
    <div class="person__body">
      <div class="person__name">${p.joined ? p.name : role === 'GUEST' ? 'Your partner' : 'Host'}${isMe ? html` <span class="tag">you</span>` : ''}</div>
      <div class="person__meta">${presenceLabel ? html`<span class="person__presence">${presenceLabel}</span>` : ''}${status}</div>
    </div>
    <div class="slots" role="img" aria-label="${p.photoCount} of 4 photos">
      ${SLOTS.map((s) => html`<span class="slots__dot ${s <= p.photoCount ? 'is-filled' : ''}"></span>`)}
    </div>
  </article>`;
}

function headline(booth) {
  const { state } = booth;
  const partner = booth.partnerName;
  if (booth.isHost && state.status === 'HOST_CAPTURING') {
    if (!state.guest.joined) {
      return { eyebrow: 'Your booth is open', title: html`Invite your partner,<br><em>then strike a pose.</em>`, body: 'You go first. Share the link below — you can start shooting while they’re on their way.' };
    }
    const count = booth.slotCount();
    return count === 0
      ? { eyebrow: 'You’re up first', title: html`${partner} is here.<br><em>Your turn to shine.</em>`, body: 'Take four photos. You can retake any of them before you pass the booth.' }
      : { eyebrow: `${count} of 4 taken`, title: html`Keep going —<br><em>${4 - count} more to go.</em>`, body: `${partner} is waiting for you to pass the booth.` };
  }
  if (booth.isHost && state.status === 'GUEST_CAPTURING') {
    const n = state.guest.photoCount;
    return { eyebrow: 'Booth passed', title: html`${partner} is taking<br><em>their photos.</em>`, body: n ? `${n} of 4 done. The strip develops as soon as they finish.` : 'Their photos stay a surprise until the strip is ready.' };
  }
  // guest
  if (state.status === 'HOST_CAPTURING') {
    const n = state.host.photoCount;
    const name = state.host.name;
    return {
      eyebrow: 'You’re in',
      title: html`${name} is taking<br><em>their photos.</em>`,
      body: n === 4 ? `${name} is reviewing their shots and will pass the booth to you any moment.` : `You’ll get the booth when they’re done${n ? ` — ${n} of 4 so far` : ''}. Keep this page open.`,
    };
  }
  const count = booth.slotCount();
  return count === 0
    ? { eyebrow: 'It’s your turn', title: html`The booth is yours.<br><em>Ready when you are.</em>`, body: `${state.host.name} passed you the booth. Here’s what they took:` }
    : { eyebrow: `${count} of 4 taken`, title: html`Looking good —<br><em>${4 - count} more to go.</em>`, body: 'Your photos will alternate with theirs on the strip.' };
}

function inviteCard(booth) {
  return html`<section class="card invite" aria-label="Invite your partner">
    <div class="invite__head">
      <span class="invite__label">Room code</span>
      <span class="invite__code" aria-label="${booth.code.split('').join(' ')}">${prettyCode(booth.code)}</span>
    </div>
    <div class="invite__link">
      <span class="invite__url">${booth.inviteUrl.replace(/^https?:\/\//, '')}</span>
      <button class="btn btn--small btn--ghost" data-copy>${icon('copy')}<span>Copy link</span></button>
    </div>
    ${navigator.share ? html`<button class="btn btn--secondary btn--block" data-share>${icon('share')}<span>Send invite</span></button>` : ''}
  </section>`;
}

function hostPreview(booth) {
  const host = booth.state.host;
  if (!host.photosVisible || !host.photos.length) return '';
  return html`<section class="partner-preview" aria-label="${host.name}'s photos">
    <h2 class="section-label">${host.name}’s four</h2>
    <div class="partner-preview__grid">
      ${host.photos.map((p) => html`<figure class="mini-print">${raw(authImg(booth.images, p.url, `${host.name}, photo ${p.slot}`))}</figure>`)}
    </div>
  </section>`;
}

function myProgress(booth) {
  return html`<div class="progress-rail" aria-label="Your photos">
    ${SLOTS.map((slot) => {
      const s = booth.mySlot(slot);
      const img = s.localUrl ? raw(`<img src="${s.localUrl}" alt="" class="is-loaded">`)
        : s.url ? raw(authImg(booth.images, s.url, `Your photo ${slot}`)) : '';
      return html`<div class="progress-rail__slot is-${s.status}"><span class="progress-rail__n">${slot}</span>${img}</div>`;
    })}
  </div>`;
}

function waitingVisual(booth) {
  const active = booth.state.activeRole === 'HOST' ? booth.state.host : booth.state.guest;
  return html`<div class="waiting-visual" aria-hidden="true">
    <div class="waiting-visual__booth">
      <div class="waiting-visual__curtain"></div>
      <div class="waiting-visual__flash"></div>
      <span class="waiting-visual__initial">${initial(active.name)}</span>
    </div>
    <div class="waiting-visual__dots">${SLOTS.map((s) => html`<i class="${s <= active.photoCount ? 'is-on' : ''}"></i>`)}</div>
  </div>`;
}

export function lobbyScreen(app, booth) {
  let root;
  let lastStatus = null;

  const render = () => {
    const { state } = booth;
    const h = headline(booth);
    const myTurn = booth.isMyTurn;
    const showInvite = booth.isHost && !state.guest.joined;
    const count = booth.slotCount();
    const cta = myTurn
      ? html`<button class="btn btn--primary btn--lg btn--block" data-open-camera>${icon('camera')}<span>${count === 0 ? 'Open the camera' : 'Continue shooting'}</span></button>`
      : '';

    root.innerHTML = String(html`
      <div class="lobby ${myTurn ? 'lobby--turn' : 'lobby--waiting'}">
        <section class="lobby__intro">
          <p class="eyebrow">${h.eyebrow}</p>
          <h1 class="title">${h.title}</h1>
          <p class="muted">${h.body}</p>
          ${!booth.isHost && myTurn ? hostPreview(booth) : ''}
          ${myTurn && count > 0 ? myProgress(booth) : ''}
          ${cta}
          ${!myTurn ? waitingVisual(booth) : ''}
        </section>
        <section class="lobby__side">
          ${showInvite ? inviteCard(booth) : ''}
          <div class="people" aria-live="polite">
            ${personCard(booth, 'HOST')}
            <div class="people__link" aria-hidden="true"><span></span></div>
            ${personCard(booth, 'GUEST')}
          </div>
          <p class="fineprint">${icon('lock')}<span>Only the two of you can see these photos. Booths are cleared after 48 hours.</span></p>
        </section>
      </div>`);

    booth.images.hydrate(root);
    $('[data-open-camera]', root)?.addEventListener('click', () => booth.openCamera());
    $('[data-copy]', root)?.addEventListener('click', async () => {
      toast((await copyText(booth.inviteUrl)) ? 'Invite link copied' : 'Copy failed — select the link instead', { kind: 'success' });
    });
    $('[data-share]', root)?.addEventListener('click', async () => {
      try {
        await navigator.share({ title: 'DuoFrame', text: `Join my photo booth — code ${prettyCode(booth.code)}`, url: booth.inviteUrl });
      } catch {
        /* dismissed */
      }
    });
  };

  return {
    key: 'lobby',
    mount(container) {
      root = container;
      container.classList.add('screen--lobby');
      lastStatus = booth.state.status;
      render();
      booth.setActivity('idle');
    },
    update() {
      lastStatus = booth.state.status;
      render();
    },
    unmount() {
      root = null;
    },
    focusTarget: () => root && $('h1', root),
  };
}
