import express, { Router } from 'express';
import { normalizeDatabaseAdapter } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAdmin } from '../middleware/requireAdmin.js';
import { requirePlatformUser } from '../middleware/requirePlatformUser.js';
import {
  profilePhotoUploadParser,
  validateProfilePhoto,
} from '../lib/profilePhoto.js';
import { createR2ObjectKey, sha256Hex } from '../lib/r2Storage.js';

export function createPostgresProfilePhotoRouter({ database, administrator = false, storage = null }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();
  const authenticate = administrator ? requireAdmin : requirePlatformUser;
  const userIdFor = (req) => administrator ? req.admin.id : req.platformUser.id;

  router.get('/', authenticate, asyncHandler(async (req, res) => {
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    const result = await database.query(
      `SELECT profile_photo, profile_photo_mime, profile_photo_object_key
       FROM users WHERE id = $1`,
      [userIdFor(req)],
    );
    const photo = result.rows[0];
    if (!photo?.profile_photo && !photo?.profile_photo_object_key) return res.status(204).end();
    if (photo.profile_photo_object_key) {
      if (!storage) return res.status(503).json({ error: 'Private file storage is unavailable.' });
      let object;
      try {
        object = await storage.getObject({ key: photo.profile_photo_object_key });
      } catch (error) {
        if (error?.name === 'NoSuchKey' || error?.Code === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404) {
          return res.status(204).end();
        }
        throw error;
      }
      if (!object?.body) return res.status(204).end();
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
  }));

  router.put('/', authenticate, profilePhotoUploadParser(express), asyncHandler(async (req, res) => {
    const contentType = req.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    const validation = validateProfilePhoto(contentType, req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const userId = userIdFor(req);
    const previous = await database.query(
      'SELECT profile_photo_object_key FROM users WHERE id = $1',
      [userId],
    );
    const previousObjectKey = previous.rows[0]?.profile_photo_object_key || null;
    if (previousObjectKey && !storage) {
      return res.status(503).json({ error: 'Private file storage is unavailable.' });
    }
    const objectKey = storage ? createR2ObjectKey('profile-photos', userId, contentType) : null;
    if (storage) await storage.putObject({ key: objectKey, body: req.body, contentType });
    const updatePhoto = async (executor) => {
      await executor.query(
        `UPDATE users
         SET profile_photo = $1, profile_photo_mime = $2,
             profile_photo_object_key = $3, profile_photo_sha256 = $4
         WHERE id = $5`,
        [storage ? null : req.body, contentType, objectKey, sha256Hex(req.body), userId],
      );
      if (administrator) {
        await executor.query(
          `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address)
           VALUES ($1, 'admin.profile_photo_updated', 'user', $2, $3::jsonb, $4)`,
          [userId, String(userId), JSON.stringify({ content_type: contentType, size: req.body.length }), req.ip || null],
        );
      }
    };
    try {
      if (administrator) await database.inTransaction(updatePhoto);
      else await updatePhoto(database);
    } catch (error) {
      if (objectKey) {
        try {
          await storage.deleteObject({ key: objectKey });
        } catch {
          console.error('Failed to remove a new R2 profile photo after its database update failed.');
        }
      }
      throw error;
    }
    if (previousObjectKey) {
      try {
        await storage.deleteObject({ key: previousObjectKey });
      } catch {
        console.error('Failed to remove a replaced profile photo from Cloudflare R2.');
      }
    }
    return res.json({ message: 'Profile photo saved.' });
  }));

  router.delete('/', authenticate, asyncHandler(async (req, res) => {
    const userId = userIdFor(req);
    const previous = await database.query(
      'SELECT profile_photo_object_key FROM users WHERE id = $1',
      [userId],
    );
    const previousObjectKey = previous.rows[0]?.profile_photo_object_key || null;
    if (previousObjectKey && !storage) {
      return res.status(503).json({ error: 'Private file storage is unavailable.' });
    }
    const removePhoto = async (executor) => {
      await executor.query(
        `UPDATE users
         SET profile_photo = NULL, profile_photo_mime = NULL,
             profile_photo_object_key = NULL, profile_photo_sha256 = NULL
         WHERE id = $1`,
        [userId],
      );
      if (administrator) {
        await executor.query(
          `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address)
           VALUES ($1, 'admin.profile_photo_removed', 'user', $2, '{}'::jsonb, $3)`,
          [userId, String(userId), req.ip || null],
        );
      }
    };
    if (administrator) await database.inTransaction(removePhoto);
    else await removePhoto(database);
    if (previousObjectKey) {
      try {
        await storage.deleteObject({ key: previousObjectKey });
      } catch {
        console.error('Failed to remove a deleted profile photo from Cloudflare R2.');
        return res.status(503).json({ error: 'The photo was removed, but storage cleanup failed.' });
      }
    }
    return res.status(204).end();
  }));

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error?.type === 'entity.too.large') {
      return res.status(400).json({ error: 'Profile photos must be 5 MB or smaller.' });
    }
    if (error) return next(error);
    return undefined;
  });
  return router;
}
