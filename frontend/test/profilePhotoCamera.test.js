import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PROFILE_PHOTO_MAX_BYTES,
  PROFILE_PHOTO_VALIDATION_ERROR,
  cameraFailureMessage,
  captureProfileCameraFrame,
  formatProfilePhotoSize,
  isCameraSecureContext,
  requestProfileCamera,
  stopProfileCamera,
  validateProfilePhotoFile,
} from '../src/profilePhotoCamera.js';

test('profile photo validation is shared for selected and captured files', () => {
  assert.equal(validateProfilePhotoFile({ type: 'image/jpeg', size: 1200 }), '');
  assert.equal(validateProfilePhotoFile({ type: 'image/png', size: PROFILE_PHOTO_MAX_BYTES }), '');
  assert.equal(validateProfilePhotoFile({ type: 'image/webp', size: PROFILE_PHOTO_MAX_BYTES + 1 }), PROFILE_PHOTO_VALIDATION_ERROR);
  assert.equal(validateProfilePhotoFile({ type: 'image/gif', size: 1200 }), PROFILE_PHOTO_VALIDATION_ERROR);
  assert.equal(validateProfilePhotoFile({ type: 'image/jpeg', size: 0 }), PROFILE_PHOTO_VALIDATION_ERROR);
  assert.equal(formatProfilePhotoSize(32 * 1024), '32 KB');
});

test('camera request uses the front camera by default and never requests audio', async () => {
  let constraints;
  const expectedStream = { getTracks: () => [] };
  const mediaDevices = {
    async getUserMedia(value) {
      constraints = value;
      return expectedStream;
    },
  };
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices },
  });
  try {
    const stream = await requestProfileCamera(globalThis.navigator.mediaDevices);
    assert.equal(stream, expectedStream);
    assert.deepEqual(constraints, { video: { facingMode: 'user' }, audio: false });
    await requestProfileCamera(globalThis.navigator.mediaDevices, 'environment');
    assert.deepEqual(constraints, { video: { facingMode: 'environment' }, audio: false });
  } finally {
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else delete globalThis.navigator;
  }
});

test('camera frame is scaled to 1024px maximum and encoded as JPEG without transform mirroring', async () => {
  const calls = [];
  const canvas = {
    getContext: () => ({ drawImage: (...args) => calls.push(args) }),
    toBlob(callback, type, quality) {
      calls.push([type, quality]);
      callback(new Blob(['jpeg-data'], { type }));
    },
  };
  const blob = await captureProfileCameraFrame(
    { videoWidth: 2048, videoHeight: 1024 },
    () => canvas,
  );
  assert.equal(canvas.width, 1024);
  assert.equal(canvas.height, 512);
  assert.deepEqual(calls[0], [{ videoWidth: 2048, videoHeight: 1024 }, 0, 0, 1024, 512]);
  assert.deepEqual(calls[1], ['image/jpeg', 0.9]);
  assert.equal(blob.type, 'image/jpeg');
  assert.equal(validateProfilePhotoFile(blob), '');
  const oversizedCapture = new Blob([new Uint8Array(PROFILE_PHOTO_MAX_BYTES + 1)], { type: 'image/jpeg' });
  assert.equal(validateProfilePhotoFile(oversizedCapture), PROFILE_PHOTO_VALIDATION_ERROR);
});

test('camera errors are specific and secure-context detection allows localhost only', () => {
  assert.match(cameraFailureMessage({ name: 'NotAllowedError' }), /Camera access was blocked/);
  assert.match(cameraFailureMessage({ name: 'NotFoundError' }), /No camera was found/);
  assert.match(cameraFailureMessage({ name: 'NotReadableError' }), /in use by another app/);
  assert.match(cameraFailureMessage(null, { secureContext: false }), /HTTPS or localhost/);
  assert.match(cameraFailureMessage({ name: 'NotSupportedError' }), /not supported by this browser/);
  assert.equal(isCameraSecureContext({ hostname: 'localhost' }, false), true);
  assert.equal(isCameraSecureContext({ hostname: '127.0.0.1' }, false), true);
  assert.equal(isCameraSecureContext({ hostname: 'eventhub.example' }, false), false);
});

test('camera tracks are all stopped when the stream is released', () => {
  const stopped = [];
  const stream = {
    getTracks: () => [
      { stop: () => stopped.push('video') },
      { stop: () => stopped.push('audio') },
    ],
  };
  stopProfileCamera(stream);
  assert.deepEqual(stopped, ['video', 'audio']);
});

test('unsupported camera APIs report a friendly fallback path', async () => {
  await assert.rejects(
    requestProfileCamera({}),
    (error) => error.name === 'NotSupportedError',
  );
});
