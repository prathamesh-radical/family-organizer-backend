const pool = require('../config/db');
const { getMembership, addFeed, addNotification } = require('../services/familyService');
const { can } = require('../utils/permissions');

async function getTaskOrFail(taskId, familyId) {
  const [rows] = await pool.query(
    'SELECT * FROM tasks WHERE id = :id AND family_id = :familyId',
    { id: taskId, familyId }
  );
  return rows[0] || null;
}

exports.reassign = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const { assigned_to, note = null } = req.body;
    if (!assigned_to) {
      return res.status(400).json({ success: false, message: 'assigned_to is required' });
    }

    const task = await getTaskOrFail(req.params.id, membership.family_id);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }

    const isCreator = task.created_by === req.user.id;
    if (!isCreator && !can(membership.role, 'edit_others_tasks') && membership.role === 'kid') {
      return res.status(403).json({ success: false, message: 'Not allowed to reassign' });
    }

    await pool.query(
      `UPDATE tasks SET assigned_to = :assignedTo, swap_status = 'none', swap_requested_to = NULL
       WHERE id = :id`,
      { assignedTo: assigned_to, id: task.id }
    );

    await pool.query(
      `INSERT INTO task_actions (task_id, family_id, from_user_id, to_user_id, action_type, note, status)
       VALUES (:taskId, :familyId, :fromUser, :toUser, 'reassign', :note, 'done')`,
      {
        taskId: task.id,
        familyId: membership.family_id,
        fromUser: req.user.id,
        toUser: assigned_to,
        note,
      }
    );

    await addNotification(
      assigned_to,
      membership.family_id,
      'Task reassigned',
      `${req.user.name} assigned you a task: ${task.title}`,
      'task_reassigned',
      task.id
    );

    await addFeed(
      membership.family_id,
      req.user.id,
      'task_reassigned',
      `${req.user.name} reassigned "${task.title}"`,
      task.id,
      'task'
    );

    return res.json({ success: true, message: 'Task reassigned' });
  } catch (error) {
    console.error('reassign error:', error);
    return res.status(500).json({ success: false, message: 'Failed to reassign task' });
  }
};

exports.decline = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const task = await getTaskOrFail(req.params.id, membership.family_id);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }
    if (task.assigned_to !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Only assignee can decline' });
    }

    const reason = req.body.reason || null;
    await pool.query(
      `UPDATE tasks SET decline_reason = :reason WHERE id = :id`,
      { reason, id: task.id }
    );

    await pool.query(
      `INSERT INTO task_actions (task_id, family_id, from_user_id, to_user_id, action_type, note, status)
       VALUES (:taskId, :familyId, :fromUser, :toUser, 'decline_task', :note, 'done')`,
      {
        taskId: task.id,
        familyId: membership.family_id,
        fromUser: req.user.id,
        toUser: task.created_by,
        note: reason,
      }
    );

    await addNotification(
      task.created_by,
      membership.family_id,
      'Task declined',
      `${req.user.name} can't do "${task.title}"${reason ? `: ${reason}` : ''}`,
      'task_declined',
      task.id
    );

    return res.json({ success: true, message: 'Creator notified' });
  } catch (error) {
    console.error('decline error:', error);
    return res.status(500).json({ success: false, message: 'Failed to decline task' });
  }
};

exports.requestSwap = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const { to_user_id, note = null } = req.body;
    if (!to_user_id) {
      return res.status(400).json({ success: false, message: 'to_user_id is required' });
    }

    const task = await getTaskOrFail(req.params.id, membership.family_id);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }
    if (task.assigned_to !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Only assignee can request swap' });
    }

    await pool.query(
      `UPDATE tasks SET swap_requested_to = :toUser, swap_status = 'pending' WHERE id = :id`,
      { toUser: to_user_id, id: task.id }
    );

    await pool.query(
      `INSERT INTO task_actions (task_id, family_id, from_user_id, to_user_id, action_type, note, status)
       VALUES (:taskId, :familyId, :fromUser, :toUser, 'swap_request', :note, 'pending')`,
      {
        taskId: task.id,
        familyId: membership.family_id,
        fromUser: req.user.id,
        toUser: to_user_id,
        note,
      }
    );

    await addNotification(
      to_user_id,
      membership.family_id,
      'Swap request',
      `${req.user.name}: Can you take "${task.title}"?`,
      'swap_request',
      task.id
    );

    return res.json({ success: true, message: 'Swap requested' });
  } catch (error) {
    console.error('requestSwap error:', error);
    return res.status(500).json({ success: false, message: 'Failed to request swap' });
  }
};

exports.respondSwap = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const accept = Boolean(req.body.accept);
    const task = await getTaskOrFail(req.params.id, membership.family_id);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }
    if (task.swap_requested_to !== req.user.id || task.swap_status !== 'pending') {
      return res.status(400).json({ success: false, message: 'No pending swap for you' });
    }

    if (accept) {
      const previous = task.assigned_to;
      await pool.query(
        `UPDATE tasks
         SET assigned_to = :toUser, swap_status = 'accepted', swap_requested_to = NULL
         WHERE id = :id`,
        { toUser: req.user.id, id: task.id }
      );
      await pool.query(
        `INSERT INTO task_actions (task_id, family_id, from_user_id, to_user_id, action_type, status)
         VALUES (:taskId, :familyId, :fromUser, :toUser, 'swap_accept', 'done')`,
        {
          taskId: task.id,
          familyId: membership.family_id,
          fromUser: req.user.id,
          toUser: previous,
        }
      );
      await addNotification(
        previous,
        membership.family_id,
        'Swap accepted',
        `${req.user.name} took over "${task.title}"`,
        'swap_accepted',
        task.id
      );
    } else {
      await pool.query(
        `UPDATE tasks SET swap_status = 'declined', swap_requested_to = NULL WHERE id = :id`,
        { id: task.id }
      );
      await pool.query(
        `INSERT INTO task_actions (task_id, family_id, from_user_id, to_user_id, action_type, status)
         VALUES (:taskId, :familyId, :fromUser, :toUser, 'swap_decline', 'done')`,
        {
          taskId: task.id,
          familyId: membership.family_id,
          fromUser: req.user.id,
          toUser: task.assigned_to,
        }
      );
      await addNotification(
        task.assigned_to,
        membership.family_id,
        'Swap declined',
        `${req.user.name} declined the swap`,
        'swap_declined',
        task.id
      );
    }

    return res.json({ success: true, message: accept ? 'Swap accepted' : 'Swap declined' });
  } catch (error) {
    console.error('respondSwap error:', error);
    return res.status(500).json({ success: false, message: 'Failed to respond to swap' });
  }
};
