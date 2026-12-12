const pool = require('../config/db');
const { getMembership, addFeed, addNotification } = require('../services/familyService');
const { awardStars } = require('../services/kidsService');

exports.getKidsHome = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [memberRows] = await pool.query(
      `SELECT stars, weekly_stars, role FROM family_members
       WHERE family_id = :familyId AND user_id = :userId AND status = 'active'`,
      { familyId: membership.family_id, userId: req.user.id }
    );

    const [tasks] = await pool.query(
      `SELECT * FROM tasks
       WHERE family_id = :familyId
         AND assigned_to = :userId
         AND status NOT IN ('done', 'cancelled')
       ORDER BY due_date IS NULL, due_date, due_time`,
      { familyId: membership.family_id, userId: req.user.id }
    );

    const [notes] = await pool.query(
      `SELECT n.*, u.name AS author_name
       FROM notes n
       JOIN users u ON u.id = n.user_id
       WHERE n.family_id = :familyId
       ORDER BY n.is_pinned DESC, n.created_at DESC
       LIMIT 5`,
      { familyId: membership.family_id }
    );

    const [rewards] = await pool.query(
      `SELECT * FROM kid_rewards
       WHERE family_id = :familyId AND is_active = 1
       ORDER BY stars_required ASC`,
      { familyId: membership.family_id }
    );

    const [pendingApprovals] = await pool.query(
      `SELECT t.*, u.name AS kid_name
       FROM tasks t
       JOIN users u ON u.id = t.assigned_to
       WHERE t.family_id = :familyId AND t.approval_status = 'pending_approval'`,
      { familyId: membership.family_id }
    );

    const stars = memberRows[0]?.stars || 0;
    const weeklyStars = memberRows[0]?.weekly_stars || 0;
    const nextReward = rewards.find((r) => r.stars_required > stars) || rewards[rewards.length - 1] || null;

    return res.json({
      success: true,
      data: {
        role: membership.role,
        stars,
        weeklyStars,
        weeklyGoal: 50,
        progress: Math.min(100, Math.round((weeklyStars / 50) * 100)),
        tasks,
        notes,
        rewards,
        nextReward,
        pendingApprovals: ['owner', 'parent'].includes(membership.role) ? pendingApprovals : [],
      },
    });
  } catch (error) {
    console.error('getKidsHome error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load kids mode' });
  }
};

exports.createReward = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }
    if (!['owner', 'parent'].includes(membership.role)) {
      return res.status(403).json({ success: false, message: 'Only parents can set rewards' });
    }

    const { title, stars_required = 50 } = req.body;
    if (!title) {
      return res.status(400).json({ success: false, message: 'Reward title required' });
    }

    const [result] = await pool.query(
      `INSERT INTO kid_rewards (family_id, title, stars_required, created_by)
       VALUES (:familyId, :title, :stars, :userId)`,
      {
        familyId: membership.family_id,
        title,
        stars: stars_required,
        userId: req.user.id,
      }
    );

    return res.status(201).json({
      success: true,
      data: { id: result.insertId, title, stars_required },
    });
  } catch (error) {
    console.error('createReward error:', error);
    return res.status(500).json({ success: false, message: 'Failed to create reward' });
  }
};

exports.approveKidTask = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }
    if (!['owner', 'parent'].includes(membership.role)) {
      return res.status(403).json({ success: false, message: 'Only parents can approve' });
    }

    const [tasks] = await pool.query(
      `SELECT * FROM tasks WHERE id = :id AND family_id = :familyId AND approval_status = 'pending_approval'`,
      { id: req.params.taskId, familyId: membership.family_id }
    );
    if (!tasks.length) {
      return res.status(404).json({ success: false, message: 'Pending task not found' });
    }

    const task = tasks[0];
    await pool.query(
      `UPDATE tasks
       SET status = 'done', approval_status = 'approved', completed_at = NOW(), is_late = 0
       WHERE id = :id`,
      { id: task.id }
    );

    await awardStars({
      familyId: membership.family_id,
      userId: task.assigned_to,
      taskId: task.id,
      stars: 5,
      reason: `Approved: ${task.title}`,
    });

    await addFeed(
      membership.family_id,
      req.user.id,
      'kid_approved',
      `${req.user.name} approved a kid task: ${task.title} ⭐`,
      task.id,
      'task'
    );

    await addNotification(
      task.assigned_to,
      membership.family_id,
      'Task approved!',
      `Great job! You earned 5 stars for "${task.title}"`,
      'stars_earned',
      task.id
    );

    return res.json({ success: true, message: 'Approved and stars awarded' });
  } catch (error) {
    console.error('approveKidTask error:', error);
    return res.status(500).json({ success: false, message: 'Failed to approve task' });
  }
};
