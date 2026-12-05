// Photos are only served to authorised participants, so they are fetched with the bearer token and shown via
// object URLs. URLs carry the photo revision (?v=N), which makes them safe cache keys.
import { fetchImage } from './api.js';
import { loadImage } from './strip.js';
import { escapeHtml } from './ui.js';

export class ImageCache {
  constructor(token) {
    this.token = token;
    this.blobs = new Map();
    this.urls = new Map();
    this.bitmaps = new Map();
  }

  /** Registers a photo we already have locally (just uploaded) so it is never downloaded again. */
  seed(url, blob) {
    if (!this.blobs.has(url)) this.blobs.set(url, Promise.resolve(blob));
  }

  blob(url) {
    if (!this.blobs.has(url)) {
      const promise = fetchImage(url, this.token).catch((err) => {
        this.blobs.delete(url);
        throw err;
      });
      this.blobs.set(url, promise);
    }
    return this.blobs.get(url);
  }

  /** Object URL if already loaded, otherwise null (lets templates render without flicker). */
  resolved(url) {
    return this.urls.get(url) ?? null;
  }

  async objectUrl(url) {
    if (this.urls.has(url)) return this.urls.get(url);
    const blob = await this.blob(url);
    if (!this.urls.has(url)) this.urls.set(url, URL.createObjectURL(blob));
    return this.urls.get(url);
  }

  bitmap(url) {
    if (!this.bitmaps.has(url)) {
      const promise = this.blob(url).then(loadImage).catch((err) => {
        this.bitmaps.delete(url);
        throw err;
      });
      this.bitmaps.set(url, promise);
    }
    return this.bitmaps.get(url);
  }

  /** Fills every <img data-auth-src> inside root. */
  hydrate(root) {
    for (const img of root.querySelectorAll('img[data-auth-src]')) {
      const url = img.dataset.authSrc;
      if (img.dataset.loadedSrc === url) continue;
      const done = (objectUrl) => {
        if (img.dataset.authSrc !== url) return;
        img.src = objectUrl;
        img.dataset.loadedSrc = url;
        img.classList.add('is-loaded');
      };
      const ready = this.resolved(url);
      if (ready) {
        done(ready);
        continue;
      }
      this.objectUrl(url).then(done).catch(() => img.classList.add('is-broken'));
    }
  }

  dispose() {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    for (const promise of this.bitmaps.values()) promise.then((b) => b.close?.()).catch(() => {});
    this.blobs.clear();
    this.urls.clear();
    this.bitmaps.clear();
  }
}

/** Markup for an authorised image; renders the cached object URL directly when available. */
export function authImg(cache, url, alt = '', cls = '') {
  const ready = url ? cache.resolved(url) : null;
  const src = ready ? ` src="${ready}" data-loaded-src="${escapeHtml(url)}"` : '';
  return `<img class="${cls}${ready ? ' is-loaded' : ''}" alt="${escapeHtml(alt)}" data-auth-src="${escapeHtml(url ?? '')}"${src} decoding="async" draggable="false">`;
}
