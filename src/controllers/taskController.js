const pool = require('../config/db');
const { getMembership, addFeed, addNotification, notifyFamilyExcept } = require('../services/familyService');
const { suggestFromTitle, refreshTaskStatus } = require('../utils/helpers');
const { can } = require('../utils/permissions');
const { handleKidCompletion, awardStars } = require('../services/kidsService');

function mapTask(task) {
  return {
    ...task,
    status: refreshTaskStatus(task),
    reminder_offsets:
      typeof task.reminder_offsets === 'string'
        ? JSON.parse(task.reminder_offsets || '[]')
        : task.reminder_offsets || [],
    checklist:
      typeof task.checklist === 'string' ? JSON.parse(task.checklist || '[]') : task.checklist || [],
  };
}

exports.suggest = async (req, res) => {
  return res.json({ success: true, data: suggestFromTitle(req.query.title || '') });
};

exports.listTasks = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const { filter = 'all', category, priority, q } = req.query;
    let sql = `
      SELECT t.*,
             creator.name AS created_by_name,
             assignee.name AS assigned_to_name,
             assignee.avatar_color AS assigned_to_color
      FROM tasks t
      JOIN users creator ON creator.id = t.created_by
      LEFT JOIN users assignee ON assignee.id = t.assigned_to
      WHERE t.family_id = :familyId AND t.status != 'cancelled'
    `;
    const params = { familyId: membership.family_id, userId: req.user.id };

    if (filter === 'mine') sql += ' AND t.assigned_to = :userId';
    if (filter === 'assigned_by_me') sql += ' AND t.created_by = :userId';
    if (filter === 'done') sql += ` AND t.status = 'done'`;
    if (category) {
      sql += ' AND t.category = :category';
      params.category = category;
    }
    if (priority) {
      sql += ' AND t.priority = :priority';
      params.priority = priority;
    }
    if (q) {
      sql += ' AND t.title LIKE :q';
      params.q = `%${q}%`;
    }

    sql += ` ORDER BY FIELD(t.status, 'overdue', 'in_progress', 'pending', 'done'), t.due_date IS NULL, t.due_date, t.due_time`;

    const [tasks] = await pool.query(sql, params);
    return res.json({ success: true, data: tasks.map(mapTask) });
  } catch (error) {
    console.error('listTasks error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch tasks' });
  }
};

exports.createTask = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const {
      title,
      description = null,
      assigned_to = null,
      due_date = null,
      due_time = null,
      priority = 'normal',
      category,
      repeat_type = 'none',
      reminder_offsets,
      checklist = [],
    } = req.body;

    if (!title || String(title).trim().length === 0) {
      return res.status(400).json({ success: false, message: 'Title is required' });
    }
    if (String(title).length > 120) {
      return res.status(400).json({ success: false, message: 'Title max 120 characters' });
    }

    const suggestion = suggestFromTitle(title);
    let assignee = assigned_to || req.user.id;

    if (membership.role === 'kid' && Number(assignee) !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Kids can only create tasks for themselves' });
    }
    if (!can(membership.role, 'create_task_for_anyone') && Number(assignee) !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Not allowed to assign tasks to others' });
    }

    if (repeat_type !== 'none' && membership.plan === 'free') {
      const [countRows] = await pool.query(
        `SELECT COUNT(*) AS count FROM tasks
         WHERE family_id = :familyId AND repeat_type != 'none' AND status NOT IN ('cancelled')`,
        { familyId: membership.family_id }
      );
      if (countRows[0].count >= 3) {
        return res.status(402).json({
          success: false,
          message: 'Free plan allows 3 recurring tasks. Upgrade to Plus for unlimited.',
          code: 'RECURRING_LIMIT',
        });
      }
    }

    const [result] = await pool.query(
      `INSERT INTO tasks
       (family_id, title, description, created_by, assigned_to, due_date, due_time, priority, category, repeat_type, reminder_offsets, checklist)
       VALUES
       (:familyId, :title, :description, :createdBy, :assignedTo, :dueDate, :dueTime, :priority, :category, :repeatType, :reminders, :checklist)`,
      {
        familyId: membership.family_id,
        title: title.trim(),
        description,
        createdBy: req.user.id,
        assignedTo: assignee,
        dueDate: due_date,
        dueTime: due_time,
        priority: priority === 'important' ? 'important' : 'normal',
        category: category || suggestion.category || 'home',
        repeatType: repeat_type || suggestion.repeat_type || 'none',
        reminders: JSON.stringify(reminder_offsets || suggestion.reminder_offsets || ['at_time']),
        checklist: JSON.stringify(checklist || []),
      }
    );

    await addFeed(
      membership.family_id,
      req.user.id,
      'task_created',
      `${req.user.name} created task "${title.trim()}"`,
      result.insertId,
      'task'
    );

    if (assignee && Number(assignee) !== req.user.id) {
      const when = due_date ? ` (${due_date}${due_time ? ` ${due_time.slice(0, 5)}` : ''})` : '';
      await addNotification(
        assignee,
        membership.family_id,
        'New task assigned',
        `${req.user.name} assigned you a task: ${title.trim()}${when}`,
        'task_assigned',
        result.insertId
      );
    }

    const [rows] = await pool.query('SELECT * FROM tasks WHERE id = :id', { id: result.insertId });
    return res.status(201).json({ success: true, data: mapTask(rows[0]) });
  } catch (error) {
    console.error('createTask error:', error);
    return res.status(500).json({ success: false, message: 'Failed to create task' });
  }
};

exports.updateTask = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [existing] = await pool.query(
      'SELECT * FROM tasks WHERE id = :id AND family_id = :familyId',
      { id: req.params.id, familyId: membership.family_id }
    );
    if (!existing.length) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }

    const current = existing[0];
    const isCreator = current.created_by === req.user.id;
    const isAssignee = current.assigned_to === req.user.id;
    const canEditOthers = can(membership.role, 'edit_others_tasks');

    if (!isCreator && !isAssignee && !canEditOthers) {
      return res.status(403).json({ success: false, message: 'Not allowed to edit this task' });
    }

    const next = {
      title: req.body.title ?? current.title,
      description: req.body.description ?? current.description,
      assigned_to: req.body.assigned_to ?? current.assigned_to,
      due_date: req.body.due_date ?? current.due_date,
      due_time: req.body.due_time ?? current.due_time,
      priority: req.body.priority ?? current.priority,
      category: req.body.category ?? current.category,
      repeat_type: req.body.repeat_type ?? current.repeat_type,
      reminder_offsets: req.body.reminder_offsets
        ? JSON.stringify(req.body.reminder_offsets)
        : current.reminder_offsets,
      checklist: req.body.checklist ? JSON.stringify(req.body.checklist) : current.checklist,
      status: req.body.status ?? current.status,
      completed_at: current.completed_at,
      completed_by: current.completed_by,
      is_late: current.is_late,
    };

    let approvalStatus = current.approval_status || 'none';
    let kidPending = false;

    if (next.status === 'done' && current.status !== 'done') {
      const [familyRows] = await pool.query(
        'SELECT kid_approval_required FROM families WHERE id = :id',
        { id: membership.family_id }
      );
      const family = familyRows[0] || {};

      if (membership.role === 'kid' && family.kid_approval_required !== 0) {
        const result = await handleKidCompletion({
          membership,
          task: current,
          user: req.user,
          family,
        });
        kidPending = result.pendingApproval;
        next.status = 'pending';
        approvalStatus = 'pending_approval';
        next.completed_at = null;
        next.completed_by = req.user.id;
        next.is_late = 0;
      } else {
        next.completed_at = new Date();
        next.completed_by = req.user.id;
        const wasOverdue = refreshTaskStatus(current) === 'overdue';
        next.is_late = wasOverdue ? 1 : 0;
        approvalStatus = 'none';
      }
    }
    if (next.status !== 'done' && !kidPending) {
      next.completed_at = null;
      if (!kidPending) next.completed_by = null;
      next.is_late = 0;
      if (req.body.status && req.body.status !== 'done') approvalStatus = 'none';
    }

    await pool.query(
      `UPDATE tasks SET
         title = :title,
         description = :description,
         assigned_to = :assignedTo,
         due_date = :dueDate,
         due_time = :dueTime,
         priority = :priority,
         category = :category,
         repeat_type = :repeatType,
         reminder_offsets = :reminders,
         checklist = :checklist,
         status = :status,
         completed_at = :completedAt,
         completed_by = :completedBy,
         is_late = :isLate,
         approval_status = :approvalStatus
       WHERE id = :id`,
      {
        id: req.params.id,
        title: next.title,
        description: next.description,
        assignedTo: next.assigned_to,
        dueDate: next.due_date,
        dueTime: next.due_time,
        priority: next.priority,
        category: next.category,
        repeatType: next.repeat_type,
        reminders: typeof next.reminder_offsets === 'string'
          ? next.reminder_offsets
          : JSON.stringify(next.reminder_offsets || []),
        checklist: typeof next.checklist === 'string'
          ? next.checklist
          : JSON.stringify(next.checklist || []),
        status: next.status,
        completedAt: next.completed_at,
        completedBy: next.completed_by,
        isLate: next.is_late,
        approvalStatus,
      }
    );

    // Notify on assignee change
    if (
      next.assigned_to &&
      Number(next.assigned_to) !== Number(current.assigned_to) &&
      Number(next.assigned_to) !== req.user.id
    ) {
      await addNotification(
        next.assigned_to,
        membership.family_id,
        'Task assigned',
        `${req.user.name} assigned you a task: ${next.title}`,
        'task_assigned',
        Number(req.params.id)
      );
    }

    // Notify on status change (pending / overdue / etc.)
    if (req.body.status && next.status !== current.status && !(next.status === 'done' && !kidPending)) {
      await notifyFamilyExcept(
        membership.family_id,
        req.user.id,
        'Task status updated',
        `${req.user.name} updated "${next.title}" → ${next.status}`,
        'task_status',
        Number(req.params.id)
      );
    }

    if (next.status === 'done' && current.status !== 'done' && !kidPending) {
      await addFeed(
        membership.family_id,
        req.user.id,
        'task_completed',
        `${req.user.name} completed "${next.title}"`,
        Number(req.params.id),
        'task'
      );
      await notifyFamilyExcept(
        membership.family_id,
        req.user.id,
        'Task completed',
        `${req.user.name} completed "${next.title}"`,
        'task_completed',
        Number(req.params.id)
      );

      if (membership.role === 'kid') {
        await awardStars({
          familyId: membership.family_id,
          userId: req.user.id,
          taskId: Number(req.params.id),
          stars: 5,
          reason: `Completed task: ${next.title}`,
        });
      }

      if (current.repeat_type && current.repeat_type !== 'none') {
        const base = current.due_date ? new Date(current.due_date) : new Date();
        if (current.repeat_type === 'daily') base.setDate(base.getDate() + 1);
        if (current.repeat_type === 'weekly') base.setDate(base.getDate() + 7);
        if (current.repeat_type === 'monthly') base.setMonth(base.getMonth() + 1);
        await pool.query(
          `INSERT INTO tasks
           (family_id, title, description, created_by, assigned_to, due_date, due_time, priority, category, repeat_type, reminder_offsets, checklist)
           VALUES
           (:familyId, :title, :description, :createdBy, :assignedTo, :dueDate, :dueTime, :priority, :category, :repeatType, :reminders, :checklist)`,
          {
            familyId: membership.family_id,
            title: current.title,
            description: current.description,
            createdBy: current.created_by,
            assignedTo: current.assigned_to,
            dueDate: base.toISOString().slice(0, 10),
            dueTime: current.due_time,
            priority: current.priority,
            category: current.category,
            repeatType: current.repeat_type,
            reminders: current.reminder_offsets,
            checklist: current.checklist,
          }
        );
      }
    }

    const [rows] = await pool.query('SELECT * FROM tasks WHERE id = :id', { id: req.params.id });
    return res.json({
      success: true,
      data: mapTask(rows[0]),
      meta: kidPending ? { pendingApproval: true, message: 'Waiting for parent approval' } : undefined,
    });
  } catch (error) {
    console.error('updateTask error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update task' });
  }
};

exports.deleteTask = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [existing] = await pool.query(
      'SELECT * FROM tasks WHERE id = :id AND family_id = :familyId',
      { id: req.params.id, familyId: membership.family_id }
    );
    if (!existing.length) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }

    const current = existing[0];
    if (current.created_by !== req.user.id && !can(membership.role, 'edit_others_tasks')) {
      return res.status(403).json({ success: false, message: 'Not allowed to delete this task' });
    }

    await pool.query(`UPDATE tasks SET status = 'cancelled' WHERE id = :id`, { id: req.params.id });
    return res.json({ success: true, message: 'Task cancelled' });
  } catch (error) {
    console.error('deleteTask error:', error);
    return res.status(500).json({ success: false, message: 'Failed to delete task' });
  }
};

exports.listComments = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [comments] = await pool.query(
      `SELECT c.*, u.name AS user_name, u.avatar_color
       FROM task_comments c
       JOIN users u ON u.id = c.user_id
       JOIN tasks t ON t.id = c.task_id
       WHERE c.task_id = :taskId AND t.family_id = :familyId
       ORDER BY c.created_at ASC`,
      { taskId: req.params.id, familyId: membership.family_id }
    );

    return res.json({ success: true, data: comments });
  } catch (error) {
    console.error('listComments error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch comments' });
  }
};

exports.addComment = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const { comment } = req.body;
    if (!comment) {
      return res.status(400).json({ success: false, message: 'Comment is required' });
    }

    const [tasks] = await pool.query(
      'SELECT * FROM tasks WHERE id = :id AND family_id = :familyId',
      { id: req.params.id, familyId: membership.family_id }
    );
    if (!tasks.length) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }

    const [result] = await pool.query(
      'INSERT INTO task_comments (task_id, user_id, comment) VALUES (:taskId, :userId, :comment)',
      { taskId: req.params.id, userId: req.user.id, comment }
    );

    await notifyFamilyExcept(
      membership.family_id,
      req.user.id,
      'New comment',
      `${req.user.name}: ${comment.slice(0, 80)}`,
      'task_comment',
      Number(req.params.id)
    );

    return res.status(201).json({
      success: true,
      data: {
        id: result.insertId,
        task_id: Number(req.params.id),
        user_id: req.user.id,
        comment,
        user_name: req.user.name,
      },
    });
  } catch (error) {
    console.error('addComment error:', error);
    return res.status(500).json({ success: false, message: 'Failed to add comment' });
  }
};

exports.getTask = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [rows] = await pool.query(
      `SELECT t.*,
              creator.name AS created_by_name,
              assignee.name AS assigned_to_name,
              assignee.avatar_color AS assigned_to_color
       FROM tasks t
       JOIN users creator ON creator.id = t.created_by
       LEFT JOIN users assignee ON assignee.id = t.assigned_to
       WHERE t.id = :id AND t.family_id = :familyId`,
      { id: req.params.id, familyId: membership.family_id }
    );

    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }

    return res.json({ success: true, data: mapTask(rows[0]) });
  } catch (error) {
    console.error('getTask error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch task' });
  }
};
