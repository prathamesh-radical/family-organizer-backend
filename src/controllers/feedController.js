const pool = require('../config/db');
const { getMembership } = require('../services/familyService');

exports.listFeed = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const { filter = 'all' } = req.query;
    let sql = `
      SELECT ff.*, u.name AS user_name, u.avatar_color
      FROM family_feed ff
      JOIN users u ON u.id = ff.user_id
      WHERE ff.family_id = :familyId
    `;
    const params = { familyId: membership.family_id };

    if (filter === 'tasks') {
      sql += ` AND ff.event_type LIKE 'task_%'`;
    } else if (filter === 'notes') {
      sql += ` AND ff.event_type IN ('note_added', 'announcement')`;
    }

    if (membership.plan === 'free') {
      sql += ' AND ff.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
    }

    sql += ' ORDER BY ff.created_at DESC LIMIT 100';

    const [rows] = await pool.query(sql, params);
    const data = rows.map((row) => ({
      ...row,
      reactions:
        typeof row.reactions === 'string' ? JSON.parse(row.reactions || '{}') : row.reactions || {},
    }));

    return res.json({ success: true, data });
  } catch (error) {
    console.error('listFeed error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch feed' });
  }
};

exports.react = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const emoji = req.body.emoji || '👍';
    const [rows] = await pool.query(
      'SELECT * FROM family_feed WHERE id = :id AND family_id = :familyId',
      { id: req.params.id, familyId: membership.family_id }
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'Feed item not found' });
    }

    const reactions =
      typeof rows[0].reactions === 'string'
        ? JSON.parse(rows[0].reactions || '{}')
        : rows[0].reactions || {};

    const key = String(req.user.id);
    reactions[key] = emoji;

    await pool.query('UPDATE family_feed SET reactions = :reactions WHERE id = :id', {
      id: req.params.id,
      reactions: JSON.stringify(reactions),
    });

    return res.json({ success: true, data: { reactions } });
  } catch (error) {
    console.error('react error:', error);
    return res.status(500).json({ success: false, message: 'Failed to react' });
  }
};
