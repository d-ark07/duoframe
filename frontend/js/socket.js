// Live connection to a room. Authenticates with its first message, keeps itself alive with pings and reconnects with
// exponential backoff. After every (re)connect the server sends a full snapshot, so nothing has to be replayed.

const FATAL_CLOSE_CODES = new Set([4401, 4403, 4404, 4410]);
const PING_INTERVAL_MS = 20_000;
const PONG_TIMEOUT_MS = 10_000;

export class RoomSocket {
  /**
   * @param {object} handlers
   *   onState(state)              every snapshot from the server
   *   onStatus(status)            'connecting' | 'online' | 'reconnecting' | 'closed'
   *   onFatal({code, message})    the server refused us for good (unknown room, revoked token…)
   */
  constructor(roomCode, token, handlers) {
    this.roomCode = roomCode;
    this.token = token;
    this.handlers = handlers;
    this.attempt = 0;
    this.stopped = false;
    this.activity = 'idle';
    this.lastError = null;
    this._onOnline = () => this._reconnectNow();
    this._onVisible = () => {
      if (document.visibilityState === 'visible') this._reconnectNow();
    };
    window.addEventListener('online', this._onOnline);
    document.addEventListener('visibilitychange', this._onVisible);
  }

  connect() {
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    this._status(this.attempt === 0 ? 'connecting' : 'reconnecting');

    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${scheme}://${location.host}/ws`);
    this.ws = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'hello', room: this.roomCode, token: this.token }));
    };

    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      this._alive();
      if (msg.type === 'state') {
        if (this.attempt !== 0 || this.status !== 'online') {
          this.attempt = 0;
          this._status('online');
          if (this.activity !== 'idle') this._send({ type: 'activity', value: this.activity });
        }
        this.handlers.onState?.(msg.state);
      } else if (msg.type === 'error') {
        this.lastError = msg;
      }
    };

    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this._stopHeartbeat();
      if (this.stopped) return;
      if (FATAL_CLOSE_CODES.has(event.code)) {
        this.stopped = true;
        this._status('closed');
        this.handlers.onFatal?.({
          code: this.lastError?.code ?? 'CLOSED',
          message: this.lastError?.message ?? 'The booth closed the connection.',
          closeCode: event.code,
        });
        return;
      }
      this._scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose follows and handles reconnection.
    };

    this._startHeartbeat();
  }

  /** Tells the partner what we are doing (camera open, reviewing…). Re-sent automatically after reconnects. */
  setActivity(value) {
    if (this.activity === value) return;
    this.activity = value;
    this._send({ type: 'activity', value });
  }

  close() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this._stopHeartbeat();
    window.removeEventListener('online', this._onOnline);
    document.removeEventListener('visibilitychange', this._onVisible);
    try {
      this.ws?.close(1000, 'bye');
    } catch {
      /* ignore */
    }
  }

  _send(payload) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(payload));
  }

  _status(status) {
    this.status = status;
    this.handlers.onStatus?.(status);
  }

  _scheduleReconnect() {
    this.attempt += 1;
    this._status('reconnecting');
    // 0.5s, 1s, 2s, 4s … capped at 10s, with jitter so both partners don't reconnect in lockstep.
    const base = Math.min(10_000, 500 * 2 ** (this.attempt - 1));
    const delay = base / 2 + Math.random() * (base / 2);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  _reconnectNow() {
    if (this.stopped) return;
    const state = this.ws?.readyState;
    if (state === WebSocket.OPEN) {
      this._send({ type: 'ping' });
      return;
    }
    if (state === WebSocket.CONNECTING) return;
    clearTimeout(this.retryTimer);
    this.connect();
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this.pingTimer = setInterval(() => {
      this._send({ type: 'ping' });
      clearTimeout(this.pongTimer);
      this.pongTimer = setTimeout(() => {
        // No answer: the connection is dead even if the browser hasn't noticed. Force a reconnect.
        try {
          this.ws?.close(4000, 'pong timeout');
        } catch {
          /* ignore */
        }
      }, PONG_TIMEOUT_MS);
    }, PING_INTERVAL_MS);
  }

  _alive() {
    clearTimeout(this.pongTimer);
  }

  _stopHeartbeat() {
    clearInterval(this.pingTimer);
    clearTimeout(this.pongTimer);
  }
}
