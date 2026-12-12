const pool = require('../config/db');
const { getMembership, addFeed, addNotification, notifyFamilyExcept } = require('../services/familyService');
const { can } = require('../utils/permissions');

exports.listNotes = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [notes] = await pool.query(
      `SELECT n.*, u.name AS author_name, u.avatar_color AS author_color, t.name AS target_name
       FROM notes n
       JOIN users u ON u.id = n.user_id
       LEFT JOIN users t ON t.id = n.target_user_id
       WHERE n.family_id = :familyId
         AND (n.note_type != 'direct' OR n.target_user_id = :userId OR n.user_id = :userId OR :role IN ('owner', 'parent'))
       ORDER BY n.is_pinned DESC, n.created_at DESC`,
      { familyId: membership.family_id, userId: req.user.id, role: membership.role }
    );

    return res.json({ success: true, data: notes });
  } catch (error) {
    console.error('listNotes error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch notes' });
  }
};

exports.createNote = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const {
      content,
      target_user_id = null,
      note_type = 'family',
      is_pinned = false,
    } = req.body;

    if (!content) {
      return res.status(400).json({ success: false, message: 'Content is required' });
    }

    let type = note_type;
    if (type === 'announcement' && !can(membership.role, 'post_announcement')) {
      return res.status(403).json({ success: false, message: 'Only parents/owners can post announcements' });
    }
    if (target_user_id) type = 'direct';

    const [result] = await pool.query(
      `INSERT INTO notes (family_id, user_id, target_user_id, note_type, content, is_pinned)
       VALUES (:familyId, :userId, :targetUserId, :noteType, :content, :isPinned)`,
      {
        familyId: membership.family_id,
        userId: req.user.id,
        targetUserId: target_user_id,
        noteType: type,
        content,
        isPinned: is_pinned || type === 'announcement' ? 1 : 0,
      }
    );

    await addFeed(
      membership.family_id,
      req.user.id,
      type === 'announcement' ? 'announcement' : 'note_added',
      `${req.user.name} left a ${type === 'announcement' ? 'announcement' : 'note'}`,
      result.insertId,
      'note'
    );

    if (type === 'direct' && target_user_id) {
      await addNotification(
        target_user_id,
        membership.family_id,
        'New note for you',
        `${req.user.name}: ${content.slice(0, 80)}`,
        'direct_note',
        result.insertId
      );
    } else if (type === 'announcement') {
      await notifyFamilyExcept(
        membership.family_id,
        req.user.id,
        'Family announcement',
        `${req.user.name}: ${content.slice(0, 100)}`,
        'announcement',
        result.insertId
      );
    } else {
      await notifyFamilyExcept(
        membership.family_id,
        req.user.id,
        'New family note',
        `${req.user.name}: ${content.slice(0, 100)}`,
        'family_note',
        result.insertId
      );
    }

    const [rows] = await pool.query('SELECT * FROM notes WHERE id = :id', { id: result.insertId });
    return res.status(201).json({ success: true, data: rows[0] });
  } catch (error) {
    console.error('createNote error:', error);
    return res.status(500).json({ success: false, message: 'Failed to create note' });
  }
};

exports.convertToTask = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [notes] = await pool.query(
      'SELECT * FROM notes WHERE id = :id AND family_id = :familyId',
      { id: req.params.id, familyId: membership.family_id }
    );
    if (!notes.length) {
      return res.status(404).json({ success: false, message: 'Note not found' });
    }

    const note = notes[0];
    const [result] = await pool.query(
      `INSERT INTO tasks (family_id, title, description, created_by, assigned_to, due_date, priority, category)
       VALUES (:familyId, :title, :description, :createdBy, :assignedTo, CURDATE(), 'normal', 'other')`,
      {
        familyId: membership.family_id,
        title: note.content.slice(0, 120),
        description: `Converted from note #${note.id}`,
        createdBy: req.user.id,
        assignedTo: note.target_user_id || req.user.id,
      }
    );

    return res.status(201).json({ success: true, data: { task_id: result.insertId } });
  } catch (error) {
    console.error('convertToTask error:', error);
    return res.status(500).json({ success: false, message: 'Failed to convert note' });
  }
};

exports.deleteNote = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [notes] = await pool.query(
      'SELECT * FROM notes WHERE id = :id AND family_id = :familyId',
      { id: req.params.id, familyId: membership.family_id }
    );
    if (!notes.length) {
      return res.status(404).json({ success: false, message: 'Note not found' });
    }

    if (notes[0].user_id !== req.user.id && !['owner', 'parent'].includes(membership.role)) {
      return res.status(403).json({ success: false, message: 'Not allowed to delete this note' });
    }

    await pool.query('DELETE FROM notes WHERE id = :id', { id: req.params.id });
    return res.json({ success: true, message: 'Note deleted' });
  } catch (error) {
    console.error('deleteNote error:', error);
    return res.status(500).json({ success: false, message: 'Failed to delete note' });
  }
};
