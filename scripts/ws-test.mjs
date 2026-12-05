// WebSocket protocol test against a running backend (Node 22+, uses the built-in WebSocket).
//   node scripts/ws-test.mjs [http://localhost:8080]
import { randomBytes } from 'node:crypto';

const BASE = process.argv[2] ?? 'http://localhost:8080';
const WS = BASE.replace(/^http/, 'ws') + '/ws';
const token = () => randomBytes(32).toString('base64url');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;

function check(label, condition, detail = '') {
  if (!condition) {
    console.error(`FAIL  ${label} ${detail}`);
    process.exit(1);
  }
  passed++;
  console.log(`ok    ${label}`);
}

async function api(method, path, tok, body, type = 'application/json') {
  const headers = {};
  if (tok) headers.Authorization = `Bearer ${tok}`;
  if (body !== undefined) headers['Content-Type'] = type;
  const res = await fetch(BASE + '/api' + path, {
    method,
    headers,
    body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** Opens a socket, records every message and close event. */
function connect(room, tok, { hello = true } = {}) {
  const ws = new WebSocket(WS, { headers: { Origin: BASE } });
  const client = { ws, messages: [], closed: null };
  ws.onmessage = (e) => client.messages.push(JSON.parse(e.data));
  ws.onclose = (e) => (client.closed = { code: e.code, reason: e.reason });
  client.ready = new Promise((resolve, reject) => {
    ws.onopen = () => {
      if (hello) ws.send(JSON.stringify({ type: 'hello', room, token: tok }));
      resolve();
    };
    ws.onerror = reject;
  });
  client.lastState = () => [...client.messages].reverse().find((m) => m.type === 'state')?.state;
  client.waitFor = async (predicate, label, timeout = 4000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const state = client.lastState();
      if (state && predicate(state)) return state;
      await sleep(25);
    }
    throw new Error(`timeout waiting for ${label}: ${JSON.stringify(client.lastState())?.slice(0, 400)}`);
  };
  client.waitClosed = async (timeout = 4000) => {
    const start = Date.now();
    while (!client.closed && Date.now() - start < timeout) await sleep(25);
    return client.closed;
  };
  return client;
}

// Tiny valid PNG (1x1 scaled is too small for the server's 120px minimum, so build 200x260).
import { deflateSync, crc32 } from 'node:zlib';
function png(seed) {
  const w = 200, h = 260;
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) row.set([(seed * 50) % 256, (seed * 90) % 256, (seed * 130) % 256], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const chunk = (t, d) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const hostToken = token();
const guestToken = token();
const created = await api('POST', '/rooms', null, { displayName: 'Asha', token: hostToken });
const code = created.body.roomCode;
console.log(`room ${code}`);

// --- authentication ---------------------------------------------------------------------------
const stranger = connect(code, token());
await stranger.ready;
const strangerClose = await stranger.waitClosed();
check('unknown token is closed with 4401', strangerClose?.code === 4401, JSON.stringify(strangerClose));
check('error message precedes the close', stranger.messages[0]?.type === 'error' && stranger.messages[0].code === 'UNAUTHORIZED');

const ghost = connect('ZZZZZZ', hostToken);
await ghost.ready;
check('unknown room is closed with 4404', (await ghost.waitClosed())?.code === 4404);

const silent = connect(code, hostToken, { hello: false });
await silent.ready;
silent.ws.send(JSON.stringify({ type: 'ping' }));
check('a message before hello is rejected with 4401', (await silent.waitClosed())?.code === 4401);

const otherHost = token();
const other = await api('POST', '/rooms', null, { displayName: 'Other', token: otherHost });
const crossRoom = connect(code, otherHost);
await crossRoom.ready;
check('token of another room is closed with 4403', (await crossRoom.waitClosed())?.code === 4403);

const badOrigin = new WebSocket(WS, { headers: { Origin: 'https://evil.example' } });
const originResult = await new Promise((resolve) => {
  badOrigin.onopen = () => resolve('open');
  badOrigin.onerror = () => resolve('rejected');
});
check('cross-origin handshake is refused', originResult === 'rejected');

// --- live synchronisation -----------------------------------------------------------------------
const host = connect(code, hostToken);
await host.ready;
let s = await host.waitFor((st) => st.you === 'HOST', 'host snapshot');
check('host receives a snapshot after hello', s.status === 'HOST_CAPTURING' && s.guest.joined === false);
await host.waitFor((st) => st.host.online, 'host online');
check('host sees themself online', true);

const joined = await api('POST', `/rooms/${code}/join`, null, { displayName: 'Ben', token: guestToken });
check('guest joins over REST', joined.status === 200);
s = await host.waitFor((st) => st.guest.joined, 'guest joined push');
check('host is told the partner joined', s.guest.name === 'Ben' && s.guest.online === false);

const guest = connect(code, guestToken);
await guest.ready;
await host.waitFor((st) => st.guest.online, 'guest online');
check('host sees partner come online', true);
s = await guest.waitFor((st) => st.you === 'GUEST' && st.host.online, 'guest snapshot');
check('guest sees host online and waiting state', s.activeRole === 'HOST');

host.ws.send(JSON.stringify({ type: 'activity', value: 'camera' }));
await guest.waitFor((st) => st.host.activity === 'camera', 'activity');
check('activity (camera open) is shared with the partner', true);

host.ws.send(JSON.stringify({ type: 'ping' }));
await sleep(150);
check('ping is answered with pong', host.messages.some((m) => m.type === 'pong'));

for (let i = 1; i <= 4; i++) {
  const r = await api('PUT', `/rooms/${code}/photos/${i}`, hostToken, png(i), 'image/png');
  check(`host uploads photo ${i}`, r.status === 200, JSON.stringify(r.body));
  const st = await guest.waitFor((x) => x.host.photoCount === i, `guest sees ${i}/4`);
  check(`guest sees host progress ${i}/4 without the photos`, st.host.photos.length === 0);
}

// --- reconnect --------------------------------------------------------------------------------
guest.ws.close();
await sleep(300);
check('partner stays "online" during the grace period after a drop', host.lastState().guest.online === true);
const guest2 = connect(code, guestToken);
await guest2.ready;
s = await guest2.waitFor((st) => st.you === 'GUEST', 'reconnect snapshot');
check('reconnected guest gets the full current state', s.host.photoCount === 4 && s.status === 'HOST_CAPTURING');

const pass = await api('POST', `/rooms/${code}/submit`, hostToken);
check('host passes the booth', pass.status === 200);
s = await guest2.waitFor((st) => st.status === 'GUEST_CAPTURING', 'pass push');
check('guest is notified that it is their turn, with host photos', s.activeRole === 'GUEST' && s.host.photos.length === 4);

// Ordering: revisions must never go backwards on a socket.
const revisions = guest2.messages.filter((m) => m.type === 'state').map((m) => m.state.revision);
check('snapshot revisions are monotonic', revisions.every((r, i) => i === 0 || r >= revisions[i - 1]), revisions.join(','));

// --- offline after grace -------------------------------------------------------------------------
host.ws.close();
const st = await guest2.waitFor((x) => x.host.online === false, 'host offline after grace', 12000);
check('partner is shown offline after the grace period', st.host.online === false);

// Two sockets for one participant (two tabs) are fine.
const tabA = connect(code, hostToken);
const tabB = connect(code, hostToken);
await Promise.all([tabA.ready, tabB.ready]);
await guest2.waitFor((x) => x.host.online, 'host back online');
tabA.ws.close();
await sleep(400);
check('closing one of two tabs keeps the participant online', guest2.lastState().host.online === true);

for (const c of [tabB, guest2]) c.ws.close();
console.log(`\nAll ${passed} WebSocket checks passed.`);
process.exit(0);
