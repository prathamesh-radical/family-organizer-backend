const pool = require('../config/db');

exports.list = async (req, res) => {
  try {
    const unreadOnly = String(req.query.unread || '') === '1';
    const [rows] = await pool.query(
      `SELECT * FROM notifications
       WHERE user_id = :userId
         ${unreadOnly ? 'AND is_read = 0' : ''}
       ORDER BY created_at DESC
       LIMIT 50`,
      { userId: req.user.id }
    );
    return res.json({ success: true, data: rows });
  } catch (error) {
    console.error('notifications list error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch notifications' });
  }
};

/** Poll for notifications newer than a given id — used by mobile push bridge. */
exports.poll = async (req, res) => {
  try {
    const afterId = Number(req.query.after_id || 0);
    const [rows] = await pool.query(
      `SELECT * FROM notifications
       WHERE user_id = :userId AND id > :afterId
       ORDER BY id ASC
       LIMIT 30`,
      { userId: req.user.id, afterId }
    );
    return res.json({ success: true, data: rows });
  } catch (error) {
    console.error('notifications poll error:', error);
    return res.status(500).json({ success: false, message: 'Failed to poll notifications' });
  }
};

exports.markRead = async (req, res) => {
  try {
    await pool.query(
      `UPDATE notifications SET is_read = 1
       WHERE user_id = :userId AND (:id = 0 OR id = :id)`,
      { userId: req.user.id, id: Number(req.params.id || 0) }
    );
    return res.json({ success: true, message: 'Marked as read' });
  } catch (error) {
    console.error('markRead error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update notifications' });
  }
};
