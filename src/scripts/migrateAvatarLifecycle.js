const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

async function columnExists(connection, column) {
  const [rows] = await connection.query(
    `SELECT COUNT(*) AS count
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = ?`,
    [process.env.DB_NAME || 'famly_db', column]
  );
  return rows[0].count > 0;
}

function getAvatarPath(url, uploadDir) {
  try {
    const pathname = new URL(url, 'http://localhost').pathname;
    const filename = path.basename(pathname);
    if (!pathname.startsWith('/uploads/') || filename !== pathname.slice('/uploads/'.length)) {
      return null;
    }
    return path.join(uploadDir, filename);
  } catch {
    return null;
  }
}

async function migrate() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'famly_db',
  });

  try {
    if (!(await columnExists(connection, 'avatar_sha256'))) {
      await connection.query('ALTER TABLE users ADD COLUMN avatar_sha256 CHAR(64) NULL');
    }
    if (!(await columnExists(connection, 'avatar_expires_at'))) {
      await connection.query('ALTER TABLE users ADD COLUMN avatar_expires_at DATETIME NULL');
    }

    const uploadDir = path.join(__dirname, '../../uploads');
    const [users] = await connection.query(
      `SELECT id, avatar_url
       FROM users
       WHERE avatar_url IS NOT NULL
         AND (avatar_sha256 IS NULL OR avatar_expires_at IS NULL)`
    );

    for (const user of users) {
      const filePath = getAvatarPath(user.avatar_url, uploadDir);
      if (!filePath || !fs.existsSync(filePath)) {
        await connection.query(
          'UPDATE users SET avatar_url = NULL, avatar_expires_at = NULL WHERE id = ?',
          [user.id]
        );
        continue;
      }

      const hash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
      await connection.query(
        `UPDATE users
         SET avatar_sha256 = ?,
             avatar_expires_at = COALESCE(avatar_expires_at, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 24 HOUR))
         WHERE id = ?`,
        [hash, user.id]
      );
    }

    console.log('Avatar lifecycle migration complete');
  } finally {
    await connection.end();
  }
}

migrate().catch((error) => {
  console.error('migrateAvatarLifecycle failed:', error);
  process.exit(1);
});
