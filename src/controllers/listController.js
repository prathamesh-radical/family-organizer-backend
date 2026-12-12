const pool = require('../config/db');
const { getMembership, addFeed, notifyFamilyExcept } = require('../services/familyService');

function categorizeItem(name = '') {
  const text = name.toLowerCase();
  if (/tomato|onion|potato|sabzi|vegetable|carrot|spinach/.test(text)) return 'vegetables';
  if (/milk|doodh|curd|cheese|butter|dairy/.test(text)) return 'dairy';
  if (/apple|banana|mango|fruit|orange|grapes/.test(text)) return 'fruits';
  if (/soap|detergent|cleaner|tissue|household/.test(text)) return 'household';
  return 'other';
}

async function ensureGroceryList(familyId, userId) {
  const [lists] = await pool.query(
    `SELECT * FROM lists WHERE family_id = :familyId AND list_type = 'grocery' ORDER BY id ASC LIMIT 1`,
    { familyId }
  );
  if (lists.length) return lists[0];

  const [result] = await pool.query(
    `INSERT INTO lists (family_id, name, list_type, created_by)
     VALUES (:familyId, 'Grocery List', 'grocery', :userId)`,
    { familyId, userId }
  );
  return { id: result.insertId, family_id: familyId, name: 'Grocery List', list_type: 'grocery' };
}

exports.getLists = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    await ensureGroceryList(membership.family_id, req.user.id);
    const [lists] = await pool.query(
      `SELECT * FROM lists WHERE family_id = :familyId ORDER BY FIELD(list_type, 'grocery', 'shopping', 'packing', 'wishlist', 'custom'), name`,
      { familyId: membership.family_id }
    );

    return res.json({ success: true, data: lists });
  } catch (error) {
    console.error('getLists error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch lists' });
  }
};

exports.createList = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const { name, list_type = 'custom' } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, message: 'List name is required' });
    }

    const allowedTypes = ['grocery', 'shopping', 'packing', 'wishlist', 'custom'];
    const listType = allowedTypes.includes(list_type) ? list_type : 'custom';

    const [countRows] = await pool.query(
      'SELECT COUNT(*) AS count FROM lists WHERE family_id = :familyId',
      { familyId: membership.family_id }
    );
    if (countRows[0].count >= 20) {
      return res.status(400).json({
        success: false,
        message: 'List limit reached (20). Delete an old list to create a new one.',
        code: 'LIST_LIMIT',
      });
    }

    const [result] = await pool.query(
      `INSERT INTO lists (family_id, name, list_type, created_by)
       VALUES (:familyId, :name, :listType, :userId)`,
      {
        familyId: membership.family_id,
        name: String(name).trim(),
        listType,
        userId: req.user.id,
      }
    );

    return res.status(201).json({
      success: true,
      data: { id: result.insertId, name, list_type, family_id: membership.family_id },
    });
  } catch (error) {
    console.error('createList error:', error);
    return res.status(500).json({ success: false, message: 'Failed to create list' });
  }
};

exports.getList = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    let list;
    if (req.params.id === 'grocery') {
      list = await ensureGroceryList(membership.family_id, req.user.id);
    } else {
      const [rows] = await pool.query(
        'SELECT * FROM lists WHERE id = :id AND family_id = :familyId',
        { id: req.params.id, familyId: membership.family_id }
      );
      list = rows[0];
    }

    if (!list) {
      return res.status(404).json({ success: false, message: 'List not found' });
    }

    const [items] = await pool.query(
      `SELECT li.*,
              adder.name AS added_by_name,
              completer.name AS completed_by_name
       FROM list_items li
       JOIN users adder ON adder.id = li.added_by
       LEFT JOIN users completer ON completer.id = li.completed_by
       WHERE li.list_id = :listId
       ORDER BY li.is_completed ASC, li.created_at DESC`,
      { listId: list.id }
    );

    return res.json({ success: true, data: { ...list, items } });
  } catch (error) {
    console.error('getList error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch list' });
  }
};

exports.addItem = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const listId = req.params.id === 'grocery'
      ? (await ensureGroceryList(membership.family_id, req.user.id)).id
      : Number(req.params.id);

    const { name, quantity = '1', category } = req.body;
    if (!name) {
      return res.status(400).json({ success: false, message: 'Item name is required' });
    }

    const [result] = await pool.query(
      `INSERT INTO list_items (list_id, name, quantity, category, added_by)
       VALUES (:listId, :name, :quantity, :category, :addedBy)`,
      {
        listId,
        name,
        quantity,
        category: category || categorizeItem(name),
        addedBy: req.user.id,
      }
    );

    await addFeed(
      membership.family_id,
      req.user.id,
      'list_item_added',
      `${req.user.name} added "${name}" to the list`,
      result.insertId,
      'list_item'
    );

    await notifyFamilyExcept(
      membership.family_id,
      req.user.id,
      'List updated',
      `${req.user.name} added "${name}" to the list`,
      'list_item_added',
      result.insertId
    );

    const [rows] = await pool.query('SELECT * FROM list_items WHERE id = :id', { id: result.insertId });
    return res.status(201).json({ success: true, data: rows[0] });
  } catch (error) {
    console.error('addItem error:', error);
    return res.status(500).json({ success: false, message: 'Failed to add item' });
  }
};

exports.toggleItem = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [items] = await pool.query(
      `SELECT li.*, l.family_id
       FROM list_items li
       JOIN lists l ON l.id = li.list_id
       WHERE li.id = :id AND l.family_id = :familyId`,
      { id: req.params.itemId, familyId: membership.family_id }
    );
    if (!items.length) {
      return res.status(404).json({ success: false, message: 'Item not found' });
    }

    const item = items[0];
    const next = item.is_completed ? 0 : 1;
    await pool.query(
      `UPDATE list_items SET is_completed = :completed, completed_by = :completedBy WHERE id = :id`,
      {
        id: item.id,
        completed: next,
        completedBy: next ? req.user.id : null,
      }
    );

    if (next) {
      await addFeed(
        membership.family_id,
        req.user.id,
        'list_item_bought',
        `${req.user.name} bought "${item.name}"`,
        item.id,
        'list_item'
      );
      await notifyFamilyExcept(
        membership.family_id,
        req.user.id,
        'List item bought',
        `${req.user.name} bought "${item.name}"`,
        'list_item_bought',
        item.id
      );
    }

    const [rows] = await pool.query('SELECT * FROM list_items WHERE id = :id', { id: item.id });
    return res.json({ success: true, data: rows[0] });
  } catch (error) {
    console.error('toggleItem error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update item' });
  }
};

exports.clearCompleted = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const listId = req.params.id === 'grocery'
      ? (await ensureGroceryList(membership.family_id, req.user.id)).id
      : Number(req.params.id);

    await pool.query(
      `DELETE li FROM list_items li
       JOIN lists l ON l.id = li.list_id
       WHERE li.list_id = :listId AND l.family_id = :familyId AND li.is_completed = 1`,
      { listId, familyId: membership.family_id }
    );

    return res.json({ success: true, message: 'Completed items cleared' });
  } catch (error) {
    console.error('clearCompleted error:', error);
    return res.status(500).json({ success: false, message: 'Failed to clear items' });
  }
};

exports.frequentItems = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [rows] = await pool.query(
      `SELECT li.name, COUNT(*) AS times
       FROM list_items li
       JOIN lists l ON l.id = li.list_id
       WHERE l.family_id = :familyId
       GROUP BY li.name
       ORDER BY times DESC
       LIMIT 8`,
      { familyId: membership.family_id }
    );

    return res.json({ success: true, data: rows.map((r) => r.name) });
  } catch (error) {
    console.error('frequentItems error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch frequent items' });
  }
};
