const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const { avatarColor } = require('../utils/helpers');

function placeholderEmail() {
  return `ph_${crypto.randomBytes(8).toString('hex')}@placeholder.famly.local`;
}

async function findPlaceholderByEmail(email) {
  if (!email) return null;
  const [rows] = await pool.query(
    `SELECT * FROM users WHERE email = :email AND is_placeholder = 1 LIMIT 1`,
    { email: String(email).trim().toLowerCase() }
  );
  return rows[0] || null;
}

/**
 * Convert a placeholder user into a real account (keeps same user id so tasks stay linked).
 */
async function claimPlaceholderUser(placeholder, { name, password }) {
  const passwordHash = await bcrypt.hash(password, 10);
  await pool.query(
    `UPDATE users
     SET name = :name,
         password_hash = :passwordHash,
         is_placeholder = 0,
         avatar_color = COALESCE(avatar_color, :color)
     WHERE id = :id AND is_placeholder = 1`,
    {
      id: placeholder.id,
      name: name || placeholder.name,
      passwordHash,
      color: avatarColor(placeholder.email || name || 'famly'),
    }
  );
  const [rows] = await pool.query(
    `SELECT id, name, email, avatar_color, avatar_emoji,
            CASE WHEN avatar_expires_at IS NULL OR avatar_expires_at > UTC_TIMESTAMP() THEN avatar_url ELSE NULL END AS avatar_url,
            avatar_sha256 IS NOT NULL AS avatar_restore_available,
            birth_year, active_family_id, language, theme, timezone, is_placeholder
     FROM users WHERE id = :id`,
    { id: placeholder.id }
  );
  return rows[0];
}

/**
 * If a real user joins a family that already has a placeholder with the same email,
 * move all assignments from placeholder → real user and remove the stub.
 */
async function mergePlaceholderIntoUser(familyId, realUser) {
  const email = String(realUser.email || '').trim().toLowerCase();
  if (!email || email.endsWith('@placeholder.famly.local')) return null;

  const [rows] = await pool.query(
    `SELECT u.id AS user_id, fm.id AS membership_id, fm.relation, fm.role
     FROM family_members fm
     JOIN users u ON u.id = fm.user_id
     WHERE fm.family_id = :familyId
       AND fm.status IN ('active', 'pending', 'removed', 'left')
       AND u.is_placeholder = 1
       AND LOWER(u.email) = :email
     LIMIT 1`,
    { familyId, email }
  );
  if (!rows.length) return null;

  const stubId = rows[0].user_id;
  if (Number(stubId) === Number(realUser.id)) return null;

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    // Move task ownership / assignment
    await connection.query(
      `UPDATE tasks SET assigned_to = :realId WHERE family_id = :familyId AND assigned_to = :stubId`,
      { realId: realUser.id, familyId, stubId }
    );
    await connection.query(
      `UPDATE tasks SET completed_by = :realId WHERE family_id = :familyId AND completed_by = :stubId`,
      { realId: realUser.id, familyId, stubId }
    );
    await connection.query(
      `UPDATE tasks SET created_by = :realId WHERE family_id = :familyId AND created_by = :stubId`,
      { realId: realUser.id, familyId, stubId }
    );

    // Prefer keeping real user's membership; remove stub membership
    await connection.query(`DELETE FROM family_members WHERE id = :id`, { id: rows[0].membership_id });

    // Soft-delete stub email so UNIQUE allows nothing weird; mark removed
    await connection.query(
      `UPDATE users
       SET email = :email, is_placeholder = 0, name = CONCAT(name, ' (merged)')
       WHERE id = :stubId`,
      { stubId, email: `merged_${stubId}_${Date.now()}@placeholder.famly.local` }
    );

    // If real user already has membership, update relation from stub when empty
    const [existing] = await connection.query(
      `SELECT * FROM family_members WHERE family_id = :familyId AND user_id = :userId`,
      { familyId, userId: realUser.id }
    );
    if (existing.length && !existing[0].relation && rows[0].relation) {
      await connection.query(`UPDATE family_members SET relation = :relation WHERE id = :id`, {
        id: existing[0].id,
        relation: rows[0].relation,
      });
    }

    await connection.commit();
    return { merged_from: stubId, relation: rows[0].relation, role: rows[0].role };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function createPlaceholderUser({ name, email, relationLabel, permissionRole, familyId }) {
  const normalizedEmail = email
    ? String(email).trim().toLowerCase()
    : placeholderEmail();

  if (email) {
    const [existingReal] = await pool.query(
      `SELECT id, is_placeholder FROM users WHERE email = :email LIMIT 1`,
      { email: normalizedEmail }
    );
    if (existingReal.length && !existingReal[0].is_placeholder) {
      const err = new Error('A real account already exists with this email. Ask them to join with the family code.');
      err.status = 409;
      throw err;
    }
    if (existingReal.length && existingReal[0].is_placeholder) {
      // Re-use placeholder user if already in this family or orphaned
      const [mem] = await pool.query(
        `SELECT * FROM family_members WHERE family_id = :familyId AND user_id = :userId`,
        { familyId, userId: existingReal[0].id }
      );
      if (mem.length && mem[0].status === 'active') {
        const err = new Error('This member is already in the family');
        err.status = 409;
        throw err;
      }
      await pool.query(`UPDATE users SET name = :name WHERE id = :id`, {
        id: existingReal[0].id,
        name,
      });
      if (mem.length) {
        await pool.query(
          `UPDATE family_members SET role = :role, relation = :relation, status = 'active', joined_at = CURRENT_TIMESTAMP WHERE id = :id`,
          { id: mem[0].id, role: permissionRole, relation: relationLabel }
        );
      } else {
        await pool.query(
          `INSERT INTO family_members (family_id, user_id, role, relation, status)
           VALUES (:familyId, :userId, :role, :relation, 'active')`,
          { familyId, userId: existingReal[0].id, role: permissionRole, relation: relationLabel }
        );
      }
      return existingReal[0].id;
    }
  }

  const passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
  const color = avatarColor(normalizedEmail || name);
  const [result] = await pool.query(
    `INSERT INTO users (name, email, password_hash, avatar_color, is_placeholder)
     VALUES (:name, :email, :passwordHash, :color, 1)`,
    { name, email: normalizedEmail, passwordHash, color }
  );
  const userId = result.insertId;
  await pool.query(
    `INSERT INTO family_members (family_id, user_id, role, relation, status)
     VALUES (:familyId, :userId, :role, :relation, 'active')`,
    { familyId, userId, role: permissionRole, relation: relationLabel }
  );
  return userId;
}

module.exports = {
  placeholderEmail,
  findPlaceholderByEmail,
  claimPlaceholderUser,
  mergePlaceholderIntoUser,
  createPlaceholderUser,
};
