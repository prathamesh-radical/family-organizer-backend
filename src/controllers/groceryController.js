const pool = require('../config/db');
const { getUserFamily } = require('./familyController');

async function getFamilyList(familyId) {
  const [lists] = await pool.query(
    'SELECT * FROM grocery_lists WHERE family_id = :familyId ORDER BY id ASC LIMIT 1',
    { familyId }
  );
  return lists[0] || null;
}

exports.getList = async (req, res) => {
  try {
    const family = await getUserFamily(req.user.id);
    if (!family) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    let list = await getFamilyList(family.id);
    if (!list) {
      const [result] = await pool.query(
        'INSERT INTO grocery_lists (family_id, name) VALUES (:familyId, :name)',
        { familyId: family.id, name: 'Grocery List' }
      );
      list = { id: result.insertId, family_id: family.id, name: 'Grocery List' };
    }

    const [items] = await pool.query(
      `SELECT gi.*, u.name AS added_by_name
       FROM grocery_items gi
       JOIN users u ON u.id = gi.added_by
       WHERE gi.list_id = :listId
       ORDER BY gi.is_completed ASC, gi.created_at DESC`,
      { listId: list.id }
    );

    return res.json({ success: true, data: { ...list, items } });
  } catch (error) {
    console.error('getList error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch grocery list' });
  }
};

exports.addItem = async (req, res) => {
  try {
    const family = await getUserFamily(req.user.id);
    if (!family) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const { name, category = 'general' } = req.body;
    if (!name) {
      return res.status(400).json({ success: false, message: 'Item name is required' });
    }

    let list = await getFamilyList(family.id);
    if (!list) {
      const [result] = await pool.query(
        'INSERT INTO grocery_lists (family_id, name) VALUES (:familyId, :name)',
        { familyId: family.id, name: 'Grocery List' }
      );
      list = { id: result.insertId };
    }

    const [insert] = await pool.query(
      `INSERT INTO grocery_items (list_id, name, category, added_by)
       VALUES (:listId, :name, :category, :addedBy)`,
      { listId: list.id, name, category, addedBy: req.user.id }
    );

    const [rows] = await pool.query('SELECT * FROM grocery_items WHERE id = :id', { id: insert.insertId });
    return res.status(201).json({ success: true, data: rows[0] });
  } catch (error) {
    console.error('addItem error:', error);
    return res.status(500).json({ success: false, message: 'Failed to add item' });
  }
};

exports.toggleItem = async (req, res) => {
  try {
    const family = await getUserFamily(req.user.id);
    if (!family) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const list = await getFamilyList(family.id);
    if (!list) {
      return res.status(404).json({ success: false, message: 'List not found' });
    }

    const [items] = await pool.query(
      'SELECT * FROM grocery_items WHERE id = :id AND list_id = :listId',
      { id: req.params.id, listId: list.id }
    );

    if (!items.length) {
      return res.status(404).json({ success: false, message: 'Item not found' });
    }

    const item = items[0];
    const nextCompleted = item.is_completed ? 0 : 1;

    await pool.query(
      `UPDATE grocery_items
       SET is_completed = :completed, completed_by = :completedBy
       WHERE id = :id`,
      {
        id: item.id,
        completed: nextCompleted,
        completedBy: nextCompleted ? req.user.id : null,
      }
    );

    const [rows] = await pool.query('SELECT * FROM grocery_items WHERE id = :id', { id: item.id });
    return res.json({ success: true, data: rows[0] });
  } catch (error) {
    console.error('toggleItem error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update item' });
  }
};

exports.deleteItem = async (req, res) => {
  try {
    const family = await getUserFamily(req.user.id);
    if (!family) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const list = await getFamilyList(family.id);
    if (!list) {
      return res.status(404).json({ success: false, message: 'List not found' });
    }

    const [result] = await pool.query(
      'DELETE FROM grocery_items WHERE id = :id AND list_id = :listId',
      { id: req.params.id, listId: list.id }
    );

    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: 'Item not found' });
    }

    return res.json({ success: true, message: 'Item deleted' });
  } catch (error) {
    console.error('deleteItem error:', error);
    return res.status(500).json({ success: false, message: 'Failed to delete item' });
  }
};
