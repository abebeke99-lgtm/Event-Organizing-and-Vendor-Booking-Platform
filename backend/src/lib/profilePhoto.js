import { createR2ObjectKey, sha256Hex } from './r2Storage.js';

export { createR2Storage, getR2Configuration } from './r2Storage.js';
export { createR2ObjectKey, sha256Hex };

export function validateProfilePhoto(mimeType, photo) {
  if (!PROFILE_PHOTO_MIME_TYPES.has(mimeType)) {
    return { valid: false, error: 'Choose a JPG, PNG, or WebP image.' };
  }
  if (!Buffer.isBuffer(photo) || photo.length === 0) {
    return { valid: false, error: 'Choose an image to upload.' };
  }
  if (photo.length > MAX_PROFILE_PHOTO_BYTES) {
    return { valid: false, error: 'Profile photos must be 5 MB or smaller.' };
  }

  const isJpeg = mimeType === 'image/jpeg'
    && photo.length >= 3
    && photo[0] === 0xff
    && photo[1] === 0xd8
    && photo[2] === 0xff;
  const isPng = mimeType === 'image/png'
    && photo.length >= 8
    && photo.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isWebp = mimeType === 'image/webp'
    && photo.length >= 12
    && photo.toString('ascii', 0, 4) === 'RIFF'
    && photo.toString('ascii', 8, 12) === 'WEBP';

  return isJpeg || isPng || isWebp
    ? { valid: true }
    : { valid: false, error: 'The selected file does not match its image format.' };
}

export const MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024;
export const PROFILE_PHOTO_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export async function getProfilePhoto(database, userId, res, storage = null) {
  res.set({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  const result = await database.query(
    'SELECT profile_photo, profile_photo_mime, profile_photo_object_key FROM users WHERE id = $1',
    [userId],
  );
  const photo = result.rows[0];
  if (!photo?.profile_photo && !photo?.profile_photo_object_key) return res.status(204).end();
  if (photo.profile_photo_object_key && !storage) {
    return res.status(503).json({ error: 'Profile photo storage is not configured.' });
  }
  if (photo.profile_photo_object_key) {
    const object = await storage.getObject({ key: photo.profile_photo_object_key });
    res.set({
      'Content-Disposition': 'inline',
      'Content-Type': photo.profile_photo_mime || object.contentType || 'application/octet-stream',
    });
    return res.send(object.body);
  }

  res.set({
    'Content-Disposition': 'inline',
    'Content-Type': photo.profile_photo_mime,
  });
  return res.send(photo.profile_photo);
}

export async function saveProfilePhoto(database, userId, req, res, storage = null) {
  const mimeType = (req.file?.mimetype || req.get('content-type')?.split(';', 1)[0] || '')
    .trim()
    .toLowerCase();
  const photo = req.file?.buffer || req.body;
  const validation = validateProfilePhoto(mimeType, photo);
  if (!validation.valid) return res.status(400).json({ error: validation.error });

  if (!storage) {
    await database.query(
      'UPDATE users SET profile_photo = $1, profile_photo_mime = $2 WHERE id = $3',
      [photo, mimeType, userId],
    );
    return res.json({ message: 'Profile photo saved.' });
  }

  const objectKey = createR2ObjectKey('profile-photos', userId, mimeType);
  await storage.putObject({
    key: objectKey,
    body: photo,
    contentType: mimeType,
  });
  try {
    await database.query(
      `UPDATE users
       SET profile_photo = NULL, profile_photo_mime = $1,
           profile_photo_object_key = $2, profile_photo_sha256 = $3
       WHERE id = $4`,
      [mimeType, objectKey, sha256Hex(photo), userId],
    );
  } catch (error) {
    try {
      await storage.deleteObject({ key: objectKey });
    } catch {
      console.error('Failed to remove a new R2 profile photo after its database update failed.');
    }
    throw error;
  }

  return res.json({ message: 'Profile photo saved.' });
}

export async function removeProfilePhoto(database, userId, res, storage = null) {
  const result = await database.query(
    'SELECT profile_photo_object_key FROM users WHERE id = $1',
    [userId],
  );
  const objectKey = result.rows[0]?.profile_photo_object_key || null;
  if (objectKey && !storage) {
    return res.status(503).json({ error: 'Profile photo storage is not configured.' });
  }

  if (storage) {
    await database.query(
      `UPDATE users
       SET profile_photo = NULL, profile_photo_mime = NULL,
           profile_photo_object_key = NULL, profile_photo_sha256 = NULL
       WHERE id = $1`,
      [userId],
    );
  } else {
    await database.query(
      'UPDATE users SET profile_photo = NULL, profile_photo_mime = NULL WHERE id = $1',
      [userId],
    );
  }

  if (objectKey) {
    try {
      await storage.deleteObject({ key: objectKey });
    } catch {
      console.error('Failed to remove a deleted profile photo from Cloudflare R2.');
      return res.status(503).json({ error: 'Profile photo was removed, but storage cleanup failed.' });
    }
  }
  return res.status(204).end();
}

export function profilePhotoUploadParser(express) {
  return express.raw({
    type: [...PROFILE_PHOTO_MIME_TYPES],
    limit: MAX_PROFILE_PHOTO_BYTES,
  });
}