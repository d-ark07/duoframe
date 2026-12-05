// REST client for the DuoFrame backend. Every call returns parsed JSON or throws an ApiError carrying the server's
// stable error code (e.g. ROOM_FULL, NOT_YOUR_TURN) so screens can react precisely.

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }

  /** Network failures and 5xx responses are worth retrying; 4xx answers are final. */
  get retryable() {
    return this.status === 0 || this.status >= 500 || this.code === 'CONCURRENT_UPDATE';
  }
}

const RETRY_DELAYS = [400, 1200, 2500];

async function request(method, path, { token, json, body, contentType, retry = false, signal } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload = body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(json);
  } else if (contentType) {
    headers['Content-Type'] = contentType;
  }

  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(path, { method, headers, body: payload, signal, cache: 'no-store' });
      const data = res.status === 204 ? null : await res.json().catch(() => null);
      if (res.ok) return data;
      throw new ApiError(res.status, data?.code ?? 'HTTP_' + res.status, data?.message ?? 'Request failed.');
    } catch (err) {
      const error = err instanceof ApiError ? err
        : err?.name === 'AbortError' ? err
        : new ApiError(0, 'NETWORK', 'You seem to be offline. Check your connection.');
      // Only idempotent calls are retried; they are safe to repeat by design of the API.
      if (!retry || !(error instanceof ApiError) || !error.retryable || attempt >= RETRY_DELAYS.length) {
        throw error;
      }
      await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
    }
  }
}

const room = (code) => `/api/rooms/${encodeURIComponent(code)}`;

// Create and join carry the browser-generated token, which makes them idempotent and safe to retry.
export const createRoom = (displayName, token, localDate) =>
  request('POST', '/api/rooms', { json: { displayName, token, localDate }, retry: true });

export const invitePreview = (code) => request('GET', `${room(code)}/invite`, { retry: true });

export const joinRoom = (code, displayName, token) =>
  request('POST', `${room(code)}/join`, { json: { displayName, token }, retry: true });

export const getState = (code, token) => request('GET', room(code), { token, retry: true });

/** PUT is idempotent: uploading the same photo to the same slot twice is a no-op on the server. */
export const uploadPhoto = (code, token, slot, blob) =>
  request('PUT', `${room(code)}/photos/${slot}`, { token, body: blob, contentType: blob.type, retry: true });

export const submitPhotos = (code, token) => request('POST', `${room(code)}/submit`, { token, retry: true });

export const updateStripSettings = (code, token, settings) =>
  request('PUT', `${room(code)}/strip/settings`, { token, json: settings, retry: true });

export const uploadStrip = (code, token, revision, blob) =>
  request('PUT', `${room(code)}/strip?revision=${revision}`, { token, body: blob, contentType: 'image/png', retry: true });

/** Photos and strips require the bearer token, so they are fetched as blobs and shown through object URLs. */
export async function fetchImage(url, token, signal) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.code ?? 'HTTP_' + res.status, data?.message ?? 'Could not load image.');
  }
  return res.blob();
}
