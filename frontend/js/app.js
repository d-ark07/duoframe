// DuoFrame single-page app: routing, screen transitions and wiring the booth controller to the screens.
//   /            landing page (create or join)
//   /r/{CODE}    a room: invitation page if this browser isn't part of it yet, otherwise the booth itself
import * as api from './api.js';
import { Booth } from './booth.js';
import { forgetSession, getSession, saveSession } from './session.js';
import { joinScreen, landingScreen, loadingScreen, messageScreen, normalizeCodeInput } from './screens/home.js';
import { lobbyScreen } from './screens/lobby.js';
import { cameraScreen } from './screens/camera.js';
import { reviewScreen } from './screens/review.js';
import { resultScreen } from './screens/result.js';
import { $, prettyCode, toast } from './ui.js';

class App {
  constructor() {
    this.stage = $('[data-stage]');
    this.screen = null;
    this.booth = null;
    this.routeToken = 0;
    this.partnerDropped = false;
  }

  start() {
    document.addEventListener('click', (e) => {
      const link = e.target.closest('a[data-link], a[data-action="home"]');
      if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      this.navigate(link.getAttribute('href'));
    });
    window.addEventListener('popstate', () => this.route());
    this.route();
  }

  navigate(path, { replace = false } = {}) {
    if (path !== location.pathname) {
      history[replace ? 'replaceState' : 'pushState'](null, '', path);
    }
    this.route();
  }

  async route() {
    const token = ++this.routeToken;
    const match = location.pathname.match(/^\/r\/([^/]+)\/?$/);
    if (!match) {
      this.leaveBooth();
      this.show(landingScreen(this));
      return;
    }
    const code = normalizeCodeInput(decodeURIComponent(match[1]));
    if (code.length !== 6) {
      this.leaveBooth();
      this.show(messageScreen(this, { title: 'That link looks broken', body: 'Room codes have six characters. Ask your partner to send the invite again.' }));
      return;
    }
    if (code !== match[1]) history.replaceState(null, '', `/r/${code}`);

    if (this.booth?.code === code) {
      this.renderBooth();
      return;
    }
    this.leaveBooth();

    const session = getSession(code);
    if (!session) {
      this.show(joinScreen(this, code));
      return;
    }
    this.show(loadingScreen());
    const booth = new Booth({ code, token: session.token, role: session.role });
    try {
      await booth.load();
    } catch (err) {
      if (token !== this.routeToken) return;
      booth.dispose();
      if (['UNAUTHORIZED', 'ROOM_ACCESS_DENIED'].includes(err.code)) {
        forgetSession(code);
        this.show(joinScreen(this, code));
      } else if (err.code === 'ROOM_NOT_FOUND') {
        forgetSession(code);
        this.show(messageScreen(this, { title: 'This booth has closed', body: 'Booths are cleared 48 hours after they were last used. Start a new one any time.' }));
      } else {
        this.show(messageScreen(this, { title: 'We couldn’t reach the booth', body: err.message, retry: true }));
      }
      return;
    }
    if (token !== this.routeToken) {
      booth.dispose();
      return;
    }
    saveSession(code, { token: session.token, role: booth.state.you });
    this.enterBooth(booth);
  }

  enterBooth(booth) {
    this.booth = booth;
    booth.addEventListener('state', (e) => this.onBoothState(e.detail));
    booth.addEventListener('pending', () => this.screen?.onPending?.());
    booth.addEventListener('connection', () => this.renderConnection());
    booth.addEventListener('upload-error', (e) => {
      const { error } = e.detail;
      if (error.retryable) toast('A photo didn’t upload — it will be kept here until you retry.', { kind: 'error' });
      else toast(error.message, { kind: 'error' });
    });
    booth.addEventListener('fatal', (e) => {
      const { code } = e.detail;
      forgetSession(booth.code);
      this.leaveBooth();
      this.show(code === 'ROOM_NOT_FOUND'
        ? messageScreen(this, { title: 'This booth has closed', body: 'Booths are cleared 48 hours after they were last used.' })
        : messageScreen(this, { title: 'You were signed out of this booth', body: e.detail.message }));
    });
    booth.start();
    $('[data-room-badge]').hidden = false;
    $('[data-room-code]').textContent = prettyCode(booth.code);
    this.renderBooth();
  }

  leaveBooth() {
    if (!this.booth) return;
    this.booth.dispose();
    this.booth = null;
    this.partnerDropped = false;
    $('[data-room-badge]').hidden = true;
    $('[data-banner]').hidden = true;
  }

  onBoothState({ prev, next }) {
    const booth = this.booth;
    if (prev && next && prev !== next) this.announce(prev, next, booth);
    this.renderBooth({ prev, next });
  }

  /** Friendly notifications for changes made by the partner. */
  announce(prev, next, booth) {
    const partnerKey = booth.partnerRole.toLowerCase();
    const was = prev[partnerKey];
    const now = next[partnerKey];
    if (!was.joined && now.joined) {
      toast(`${now.name} joined the booth`, { kind: 'success' });
    } else if (was.joined && was.online && !now.online && next.status !== 'COMPLETED') {
      // The server only reports "offline" after a grace period, so brief reloads don't trigger this.
      this.partnerDropped = true;
      toast(`${now.name} lost connection — they can rejoin any time`, { kind: 'info' });
    } else if (this.partnerDropped && !was.online && now.online) {
      this.partnerDropped = false;
      toast(`${now.name} is back`, { kind: 'success', timeout: 2200 });
    }

    if (prev.status === 'HOST_CAPTURING' && next.status === 'GUEST_CAPTURING' && booth.role === 'GUEST') {
      toast(`${next.host.name} passed you the booth — it’s your turn!`, { kind: 'success', timeout: 5000 });
      navigator.vibrate?.([60, 40, 60]);
      if (document.hidden) document.title = '● Your turn — DuoFrame';
    }
    if (prev.status !== 'COMPLETED' && next.status === 'COMPLETED' && booth.role === 'HOST') {
      toast(`${next.guest.name} finished — your strip is developing`, { kind: 'success', timeout: 5000 });
      if (document.hidden) document.title = '● Strip ready — DuoFrame';
    }
  }

  renderBooth(detail) {
    const booth = this.booth;
    if (!booth?.state) return;
    const factories = { lobby: lobbyScreen, camera: cameraScreen, review: reviewScreen, result: resultScreen };
    const key = booth.screenKey();
    if (this.screen?.key === key) {
      this.screen.update?.(detail);
    } else {
      this.show(factories[key](this, booth));
    }
    this.renderConnection();
  }

  renderConnection() {
    const booth = this.booth;
    if (!booth) return;
    const banner = $('[data-banner]');
    const dot = $('[data-conn-dot]');
    const status = booth.connection;
    dot.dataset.status = status;
    dot.title = status === 'online' ? 'Live' : 'Reconnecting';
    const offline = status === 'reconnecting';
    banner.hidden = !offline;
    if (offline) banner.textContent = navigator.onLine ? 'Reconnecting to your booth…' : 'You’re offline — we’ll reconnect when you’re back.';
  }

  /**
   * Swaps the current screen synchronously; the new one fades in with CSS. Every other child of the stage is removed
   * at swap time, so rapid successive swaps can never leave a stale screen behind.
   */
  show(screen) {
    this.screen?.unmount?.();
    this.screen = screen;
    const container = document.createElement('section');
    container.className = 'screen';
    this.stage.replaceChildren(container);
    document.body.dataset.screen = screen.key.split(':')[0];
    window.scrollTo({ top: 0 });
    Promise.resolve(screen.mount(container)).then(() => {
      if (this.screen !== screen) return;
      const target = screen.focusTarget?.();
      if (target) {
        if (!target.hasAttribute('tabindex') && !/^(BUTTON|A|INPUT)$/.test(target.tagName)) target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
      }
    });
    // Two frames so the initial (transparent) style is committed before the fade starts.
    requestAnimationFrame(() => requestAnimationFrame(() => container.classList.add('is-in')));
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) document.title = 'DuoFrame — a photo booth for two';
});

const app = new App();
window.duoframe = app; // handy for debugging in the console
app.start();
