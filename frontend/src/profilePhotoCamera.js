export const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const PROFILE_PHOTO_VALIDATION_ERROR = 'Use a JPG, PNG or WebP image up to 5 MB.';

const PROFILE_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function validateProfilePhotoFile(file) {
  if (!file || !PROFILE_PHOTO_TYPES.has(file.type) || !Number.isFinite(file.size)
    || file.size <= 0 || file.size > PROFILE_PHOTO_MAX_BYTES) {
    return PROFILE_PHOTO_VALIDATION_ERROR;
  }
  return '';
}

export function formatProfilePhotoSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) {
    const kilobytes = bytes / 1024;
    return `${Number.isInteger(kilobytes) ? kilobytes : kilobytes.toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function isCameraSecureContext(location = globalThis.location, secureContext = globalThis.isSecureContext) {
  if (secureContext === true) return true;
  const hostname = String(location?.hostname || '').toLowerCase();
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

export function cameraFailureMessage(error, { secureContext = true } = {}) {
  if (!secureContext) return 'Camera access needs HTTPS or localhost. Use Choose Image instead.';
  const name = String(error?.name || '');
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'Camera access was blocked. Allow it in your browser settings, or use Choose Image.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera was found. Connect a camera, or use Choose Image.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'The camera is in use by another app. Close that app, or use Choose Image.';
  }
  if (name === 'NotSupportedError' || name === 'TypeError') {
    return 'Camera capture is not supported by this browser. Use Choose Image instead.';
  }
  return 'The camera could not start. Try again, or use Choose Image.';
}

export async function requestProfileCamera(mediaDevices, facingMode = 'user') {
  if (typeof mediaDevices?.getUserMedia !== 'function') {
    throw Object.assign(new Error('Camera capture is not supported'), { name: 'NotSupportedError' });
  }
  return mediaDevices.getUserMedia({
    video: { facingMode },
    audio: false,
  });
}

export function stopProfileCamera(stream) {
  for (const track of stream?.getTracks?.() || []) {
    track.stop();
  }
}

export async function captureProfileCameraFrame(video, createCanvas = () => document.createElement('canvas')) {
  const sourceWidth = Number(video?.videoWidth);
  const sourceHeight = Number(video?.videoHeight);
  if (!sourceWidth || !sourceHeight) throw new Error('The camera preview is not ready yet.');

  const scale = Math.min(1, 1024 / Math.max(sourceWidth, sourceHeight));
  const canvas = createCanvas();
  canvas.width = Math.max(1, Math.round(sourceWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The camera photo could not be prepared.');
  context.drawImage(video, 0, 0, canvas.width, canvas.height);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('The camera photo could not be created.'));
        return;
      }
      resolve(blob);
    }, 'image/jpeg', 0.9);
  });
}
