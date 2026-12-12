const pool = require('../config/db');

async function getMembership(userId, familyId = null) {
  if (familyId) {
    const [rows] = await pool.query(
      `SELECT fm.*, f.name AS family_name, f.plan, f.require_join_approval, f.max_members, f.icon_color,
              f.google_calendar_sync, f.ai_enabled
       FROM family_members fm
       JOIN families f ON f.id = fm.family_id
       WHERE fm.user_id = :userId AND fm.family_id = :familyId AND fm.status = 'active'
       LIMIT 1`,
      { userId, familyId }
    );
    return rows[0] || null;
  }

  const [users] = await pool.query(
    'SELECT active_family_id FROM users WHERE id = :userId',
    { userId }
  );
  const activeFamilyId = users[0]?.active_family_id;

  if (activeFamilyId) {
    const membership = await getMembership(userId, activeFamilyId);
    if (membership) return membership;
  }

  const [rows] = await pool.query(
    `SELECT fm.*, f.name AS family_name, f.plan, f.require_join_approval, f.max_members, f.icon_color,
            f.google_calendar_sync, f.ai_enabled
     FROM family_members fm
     JOIN families f ON f.id = fm.family_id
     WHERE fm.user_id = :userId AND fm.status = 'active'
     ORDER BY fm.joined_at ASC
     LIMIT 1`,
    { userId }
  );
  return rows[0] || null;
}

async function setActiveFamily(userId, familyId) {
  await pool.query('UPDATE users SET active_family_id = :familyId WHERE id = :userId', {
    userId,
    familyId,
  });
}

async function addFeed(familyId, userId, eventType, message, relatedId = null, relatedType = null) {
  await pool.query(
    `INSERT INTO family_feed (family_id, user_id, event_type, message, related_id, related_type, reactions)
     VALUES (:familyId, :userId, :eventType, :message, :relatedId, :relatedType, :reactions)`,
    {
      familyId,
      userId,
      eventType,
      message,
      relatedId,
      relatedType,
      reactions: JSON.stringify({}),
    }
  );
}

async function addNotification(userId, familyId, title, body, type, relatedId = null) {
  if (!userId) return null;
  const [result] = await pool.query(
    `INSERT INTO notifications (user_id, family_id, title, body, type, related_id)
     VALUES (:userId, :familyId, :title, :body, :type, :relatedId)`,
    { userId, familyId, title, body, type, relatedId }
  );

  // Fire-and-forget remote push (Expo / future FCM). Local devices poll.
  setImmediate(() => {
    try {
      const { deliverPush } = require('./pushService');
      deliverPush(userId, {
        title,
        body,
        type,
        relatedId,
        familyId,
        notificationId: result.insertId,
      }).catch((err) => console.warn('deliverPush failed:', err.message));
    } catch (err) {
      console.warn('deliverPush load failed:', err.message);
    }
  });

  return result.insertId;
}

async function notifyFamilyExcept(familyId, excludeUserId, title, body, type, relatedId = null) {
  const [members] = await pool.query(
    `SELECT user_id FROM family_members
     WHERE family_id = :familyId AND status = 'active' AND user_id != :excludeUserId`,
    { familyId, excludeUserId }
  );
  for (const member of members) {
    await addNotification(member.user_id, familyId, title, body, type, relatedId);
  }
}

async function countActiveMembers(familyId) {
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS count FROM family_members
     WHERE family_id = :familyId AND status = 'active'`,
    { familyId }
  );
  return rows[0].count;
}

module.exports = {
  getMembership,
  setActiveFamily,
  addFeed,
  addNotification,
  notifyFamilyExcept,
  countActiveMembers,
};
