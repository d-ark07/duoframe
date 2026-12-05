// Client-side controller for one room. The server snapshot is the source of truth; this class adds the parts that
// only exist locally: the camera being open, photos that are still uploading, and which screen to show.
import * as api from './api.js';
import { RoomSocket } from './socket.js';
import { ImageCache } from './images.js';

export const SLOTS = [1, 2, 3, 4];

export class Booth extends EventTarget {
  constructor({ code, token, role }) {
    super();
    this.code = code;
    this.token = token;
    this.role = role;
    this.state = null;
    this.images = new ImageCache(token);
    this.connection = 'connecting';
    this.cameraOpen = false;
    this.retakeSlot = null;
    /** slot -> { blob, url, status: 'queued' | 'uploading' | 'failed', error } */
    this.pending = new Map();
    this.chain = Promise.resolve();
    this.disposed = false;
  }

  // --- derived state ------------------------------------------------------------------------

  get partnerRole() {
    return this.role === 'HOST' ? 'GUEST' : 'HOST';
  }
  get me() {
    return this.state[this.role.toLowerCase()];
  }
  get partner() {
    return this.state[this.partnerRole.toLowerCase()];
  }
  get host() {
    return this.state.host;
  }
  get guest() {
    return this.state.guest;
  }
  get isHost() {
    return this.role === 'HOST';
  }
  get isMyTurn() {
    return this.state?.activeRole === this.role && !this.me.submitted;
  }
  get completed() {
    return this.state?.status === 'COMPLETED';
  }
  get inviteUrl() {
    return `${location.origin}/r/${this.code}`;
  }
  get partnerName() {
    return this.partner.name ?? 'your partner';
  }

  /** Slots that are either confirmed on the server or waiting to upload. */
  filledSlots() {
    const filled = new Set(this.me.photos.map((p) => p.slot));
    for (const slot of this.pending.keys()) filled.add(slot);
    return filled;
  }

  slotCount() {
    return this.filledSlots().size;
  }

  nextSlot() {
    const filled = this.filledSlots();
    return SLOTS.find((s) => !filled.has(s)) ?? null;
  }

  /** What the camera should capture next: an explicit retake, otherwise the first empty slot. */
  targetSlot() {
    return this.retakeSlot ?? this.nextSlot();
  }

  /** Local preview URL for a pending photo, or the server URL for a confirmed one. */
  mySlot(slot) {
    const pending = this.pending.get(slot);
    if (pending) return { slot, localUrl: pending.url, status: pending.status };
    const photo = this.me.photos.find((p) => p.slot === slot);
    return photo ? { slot, url: photo.url, status: 'saved' } : { slot, status: 'empty' };
  }

  photoUrl(role, slot) {
    return this.state[role.toLowerCase()].photos.find((p) => p.slot === slot)?.url ?? null;
  }

  get uploading() {
    return [...this.pending.values()].some((p) => p.status !== 'failed');
  }

  get failedUploads() {
    return [...this.pending.values()].filter((p) => p.status === 'failed').length;
  }

  screenKey() {
    if (!this.state) return 'loading';
    if (this.completed) return 'result';
    if (this.isMyTurn) {
      if (this.cameraOpen) return 'camera';
      if (this.slotCount() === 4) return 'review';
    }
    return 'lobby';
  }

  // --- lifecycle --------------------------------------------------------------------------------

  async load() {
    this.applyState(await api.getState(this.code, this.token));
  }

  start() {
    this.socket = new RoomSocket(this.code, this.token, {
      onState: (state) => this.applyState(state),
      onStatus: (status) => {
        this.connection = status;
        this.emit('connection');
      },
      onFatal: (error) => this.emit('fatal', error),
    });
    this.socket.connect();
  }

  dispose() {
    this.disposed = true;
    this.socket?.close();
    for (const entry of this.pending.values()) URL.revokeObjectURL(entry.url);
    this.images.dispose();
  }

  applyState(next) {
    if (this.disposed || !next) return;
    // Equal revisions are accepted: presence changes are pushed without a new revision.
    if (this.state && next.revision < this.state.revision) return;
    const prev = this.state;
    this.state = next;
    if (!this.isMyTurn) {
      this.cameraOpen = false;
      this.retakeSlot = null;
    }
    this.emit('state', { prev, next });
  }

  async resync() {
    try {
      this.applyState(await api.getState(this.code, this.token));
    } catch {
      // the socket will deliver the next snapshot
    }
  }

  setActivity(value) {
    this.socket?.setActivity(value);
  }

  openCamera(retakeSlot = null) {
    this.retakeSlot = retakeSlot;
    this.cameraOpen = true;
    this.emit('state', { prev: this.state, next: this.state });
  }

  closeCamera() {
    this.cameraOpen = false;
    this.retakeSlot = null;
    this.emit('state', { prev: this.state, next: this.state });
  }

  // --- photos -----------------------------------------------------------------------------------

  /**
   * Confirms a captured photo. The UI moves on immediately; uploads run one at a time in slot order, because the
   * server requires slots to be filled in order. PUT is idempotent, so retries can never create duplicates.
   */
  confirmPhoto(slot, blob) {
    const previous = this.pending.get(slot);
    if (previous) URL.revokeObjectURL(previous.url);
    const entry = { blob, url: URL.createObjectURL(blob), status: 'queued', error: null };
    this.pending.set(slot, entry);
    this.emit('pending');
    this.chain = this.chain.then(() => this.upload(slot, entry));
    return this.chain;
  }

  async upload(slot, entry) {
    if (this.disposed || this.pending.get(slot) !== entry) return;
    // An earlier slot failed: this one would be rejected as out of order, so wait for a retry.
    const blocked = [...this.pending.entries()].some(([s, e]) => s < slot && e.status === 'failed');
    if (blocked) {
      entry.status = 'failed';
      entry.error = null;
      this.emit('pending');
      return;
    }
    entry.status = 'uploading';
    this.emit('pending');
    try {
      const state = await api.uploadPhoto(this.code, this.token, slot, entry.blob);
      const saved = state[this.role.toLowerCase()].photos.find((p) => p.slot === slot);
      if (saved) this.images.seed(saved.url, entry.blob);
      if (this.pending.get(slot) === entry) {
        this.pending.delete(slot);
        setTimeout(() => URL.revokeObjectURL(entry.url), 5000);
      }
      this.applyState(state);
      this.emit('pending');
    } catch (error) {
      entry.status = 'failed';
      entry.error = error;
      this.emit('pending');
      this.emit('upload-error', { slot, error });
      if (error instanceof api.ApiError && !error.retryable) {
        // e.g. the turn changed under us: drop the local copy and follow the server.
        if (['NOT_YOUR_TURN', 'ALREADY_SUBMITTED', 'ROOM_COMPLETED'].includes(error.code)) {
          this.pending.delete(slot);
          URL.revokeObjectURL(entry.url);
        }
        await this.resync();
      }
    }
  }

  retryUploads() {
    const failed = [...this.pending.entries()].filter(([, e]) => e.status === 'failed').sort((a, b) => a[0] - b[0]);
    for (const [slot, entry] of failed) {
      entry.status = 'queued';
      entry.error = null;
      this.chain = this.chain.then(() => this.upload(slot, entry));
    }
    this.emit('pending');
    return this.chain;
  }

  /** "Pass to partner" for the host, "Finish" for the guest. Waits for uploads still in flight. */
  async submit() {
    await this.chain;
    if (this.failedUploads) {
      throw new api.ApiError(0, 'UPLOAD_PENDING', 'Some photos have not been saved yet. Retry the upload first.');
    }
    const state = await api.submitPhotos(this.code, this.token);
    this.cameraOpen = false;
    this.applyState(state);
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}
