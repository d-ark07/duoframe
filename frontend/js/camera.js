// Camera access via the MediaDevices API. Frames are captured as 3:4 portrait crops at a fixed resolution, so every
// photo in the strip has the same shape no matter which device took it.

export const PHOTO_WIDTH = 900;
export const PHOTO_HEIGHT = 1200;
const ASPECT = PHOTO_WIDTH / PHOTO_HEIGHT;

export class CameraError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // 'insecure' | 'unsupported' | 'denied' | 'notfound' | 'busy' | 'unknown'
  }
}

export function cameraSupported() {
  return !!navigator.mediaDevices?.getUserMedia;
}

export class Camera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.facing = 'user';
  }

  get mirrored() {
    return this.facing === 'user';
  }

  async start(facing = this.facing) {
    if (!window.isSecureContext) {
      throw new CameraError('insecure', 'The camera only works over HTTPS or on localhost.');
    }
    if (!cameraSupported()) {
      throw new CameraError('unsupported', 'This browser cannot access the camera.');
    }
    this.stop();
    this.facing = facing;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1920 },
          height: { ideal: 1920 },
          aspectRatio: { ideal: ASPECT },
        },
      });
    } catch (err) {
      throw translate(err);
    }
    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play().catch(() => {});
    await waitForFrames(this.video);
    // If the track ends unexpectedly (another app grabbed the camera, device unplugged) let the UI know.
    for (const track of this.stream.getVideoTracks()) {
      track.addEventListener('ended', () => this.onEnded?.());
    }
    return this.stream;
  }

  async canSwitch() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((d) => d.kind === 'videoinput').length > 1;
    } catch {
      return false;
    }
  }

  async flip() {
    return this.start(this.facing === 'user' ? 'environment' : 'user');
  }

  /** Captures the current frame as a centred 3:4 crop. The front camera is mirrored, like the preview. */
  async capture({ filter = 'none' } = {}) {
    const v = this.video;
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    if (!vw || !vh) throw new CameraError('unknown', 'The camera is not ready yet.');

    let sw = vw;
    let sh = vw / ASPECT;
    if (sh > vh) {
      sh = vh;
      sw = vh * ASPECT;
    }
    const sx = (vw - sw) / 2;
    const sy = (vh - sh) / 2;

    const canvas = document.createElement('canvas');
    canvas.width = PHOTO_WIDTH;
    canvas.height = PHOTO_HEIGHT;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    if (this.mirrored) {
      ctx.translate(PHOTO_WIDTH, 0);
      ctx.scale(-1, 1);
    }
    if (filter !== 'none') ctx.filter = filter;
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, PHOTO_WIDTH, PHOTO_HEIGHT);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) throw new CameraError('unknown', 'Could not capture the photo.');
    return blob;
  }

  stop() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
    }
    this.stream = null;
    if (this.video) this.video.srcObject = null;
  }
}

function waitForFrames(video) {
  if (video.readyState >= 2 && video.videoWidth) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      video.removeEventListener('loadeddata', done);
      resolve();
    };
    video.addEventListener('loadeddata', done);
    setTimeout(done, 4000);
  });
}

function translate(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new CameraError('denied', 'Camera access was blocked. Allow it in your browser settings and try again.');
    case 'NotFoundError':
    case 'OverconstrainedError':
      return new CameraError('notfound', 'No camera was found on this device.');
    case 'NotReadableError':
    case 'AbortError':
      return new CameraError('busy', 'The camera is being used by another app. Close it and try again.');
    default:
      return new CameraError('unknown', 'The camera could not be started.');
  }
}
