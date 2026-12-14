const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const pool = require('../config/db');

const uploadDir = path.join(__dirname, '../../uploads');

function normalizeUploadPath(url) {
  const filePath = getAvatarPath(url);
  return filePath ? path.resolve(filePath) : null;
}

function getAvatarPath(url) {
  if (!url) return null;

  let pathname;
  try {
    pathname = new URL(url, 'http://localhost').pathname;
  } catch {
    return null;
  }

  const filename = path.basename(pathname);
  if (!pathname.startsWith('/uploads/') || filename !== pathname.slice('/uploads/'.length)) {
    return null;
  }

  return path.join(uploadDir, filename);
}

function hashFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function removeUnreferencedAvatarFile(url) {
  const filePath = getAvatarPath(url);
  if (!filePath) return;

  const [references] = await pool.query(
    'SELECT COUNT(*) AS count FROM users WHERE avatar_url = :url',
    { url }
  );
  if (references[0].count > 0) return;

  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function removeExpiredAvatarFile(url) {
  const filePath = getAvatarPath(url);
  if (!filePath) return;

  const [references] = await pool.query(
    `SELECT COUNT(*) AS count
     FROM users
     WHERE avatar_url = :url
       AND (avatar_expires_at IS NULL OR avatar_expires_at > UTC_TIMESTAMP())`,
    { url }
  );
  if (references[0].count > 0) return;

  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function cleanupExpiredAvatars() {
  const [expired] = await pool.query(
    `SELECT id, avatar_url
     FROM users
     WHERE avatar_url IS NOT NULL
       AND avatar_expires_at IS NOT NULL
       AND avatar_expires_at <= UTC_TIMESTAMP()`
  );

  for (const avatar of expired) {
    try {
      await removeExpiredAvatarFile(avatar.avatar_url);
      await pool.query(
        `UPDATE users
         SET avatar_url = NULL, avatar_expires_at = NULL
         WHERE id = :id
           AND avatar_url = :avatarUrl
           AND avatar_expires_at <= UTC_TIMESTAMP()`,
        { id: avatar.id, avatarUrl: avatar.avatar_url }
      );
    } catch (error) {
      console.error(`Could not remove expired profile photo for user ${avatar.id}:`, error);
    }

  }
}

async function cleanupOrphanedAvatarDuplicates() {
  const [avatars] = await pool.query(
    `SELECT avatar_url, avatar_sha256
     FROM users
     WHERE avatar_url IS NOT NULL AND avatar_sha256 IS NOT NULL`
  );
  if (!avatars.length) return;

  const [taskPhotos] = await pool.query(
    'SELECT photo_url FROM tasks WHERE photo_url IS NOT NULL'
  );
  const [mediaAssets] = await pool.query(
    'SELECT file_url FROM media_assets WHERE file_url IS NOT NULL'
  );

  const protectedPaths = new Set(
    [...avatars, ...taskPhotos, ...mediaAssets]
      .map((row) => normalizeUploadPath(
        row.avatar_url || row.photo_url || row.file_url
      ))
      .filter(Boolean)
  );
  const avatarHashes = new Set(avatars.map((avatar) => avatar.avatar_sha256));

  const entries = await fs.promises.readdir(uploadDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;

    const filePath = path.resolve(uploadDir, entry.name);
    if (protectedPaths.has(filePath)) continue;

    const hash = hashFile(filePath);
    if (avatarHashes.has(hash)) {
      await fs.promises.unlink(filePath);
    }
  }
}

module.exports = {
  cleanupExpiredAvatars,
  cleanupOrphanedAvatarDuplicates,
  getAvatarPath,
  hashFile,
  removeUnreferencedAvatarFile,
};
