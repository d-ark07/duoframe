// Remembers which rooms this browser belongs to, so a reload, a lost connection or reopening the link later puts
// the participant straight back into their seat. Tokens never leave this device except in API calls.

const KEY = 'duoframe.sessions.v1';
const NAME_KEY = 'duoframe.name';
const MAX_AGE_MS = 1000 * 60 * 60 * 72;

function readAll() {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const now = Date.now();
    for (const [code, s] of Object.entries(all)) {
      if (!s?.token || now - (s.savedAt ?? 0) > MAX_AGE_MS) delete all[code];
    }
    return all;
  } catch {
    return {};
  }
}

function writeAll(all) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Private mode / storage full: the session still works until the tab closes.
  }
}

export function getSession(code) {
  return readAll()[code] ?? null;
}

export function saveSession(code, session) {
  const all = readAll();
  all[code] = { ...all[code], ...session, savedAt: Date.now() };
  writeAll(all);
}

export function forgetSession(code) {
  const all = readAll();
  delete all[code];
  writeAll(all);
}

/** Pending token for a create/join that may not have reached the server yet; reused on retry. */
export function pendingToken(scope) {
  const key = `duoframe.pending.${scope}`;
  let token = sessionStorage.getItem(key);
  if (!token) {
    token = newToken();
    sessionStorage.setItem(key, token);
  }
  return token;
}

export function clearPendingToken(scope) {
  sessionStorage.removeItem(`duoframe.pending.${scope}`);
}

/** 256 random bits, base64url encoded (43 characters). */
export function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const rememberedName = () => localStorage.getItem(NAME_KEY) ?? '';
export const rememberName = (name) => {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* ignore */
  }
};

/** Most recent room this browser joined, for the "Continue" shortcut on the landing page. */
export function latestSession() {
  const entries = Object.entries(readAll()).sort((a, b) => b[1].savedAt - a[1].savedAt);
  return entries.length ? { code: entries[0][0], ...entries[0][1] } : null;
}
