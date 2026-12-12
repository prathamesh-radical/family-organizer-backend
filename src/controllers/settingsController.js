const pool = require('../config/db');
const { getMembership } = require('../services/familyService');

exports.getSettings = async (req, res) => {
  try {
    const [users] = await pool.query(
      `SELECT id, name, email, avatar_color, avatar_emoji, avatar_url, language, theme, timezone
       FROM users WHERE id = :id`,
      { id: req.user.id }
    );

    const membership = await getMembership(req.user.id);
    let family = null;
    if (membership) {
      const [rows] = await pool.query(
        `SELECT id, name, icon_color, plan, require_join_approval, kid_approval_required,
                show_contribution, team_goal_weekly, leaderboard_enabled, default_reminder_minutes, week_start
         FROM families WHERE id = :id`,
        { id: membership.family_id }
      );
      family = { ...rows[0], role: membership.role };
    }

    return res.json({
      success: true,
      data: {
        user: users[0],
        family,
      },
    });
  } catch (error) {
    console.error('getSettings error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load settings' });
  }
};

exports.updateUserSettings = async (req, res) => {
  try {
    const { language, theme, timezone, name, avatar_color } = req.body;
    await pool.query(
      `UPDATE users SET
         language = COALESCE(:language, language),
         theme = COALESCE(:theme, theme),
         timezone = COALESCE(:timezone, timezone),
         name = COALESCE(:name, name),
         avatar_color = COALESCE(:avatarColor, avatar_color)
       WHERE id = :id`,
      {
        id: req.user.id,
        language: language || null,
        theme: theme || null,
        timezone: timezone || null,
        name: name || null,
        avatarColor: avatar_color || null,
      }
    );
    return exports.getSettings(req, res);
  } catch (error) {
    console.error('updateUserSettings error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update settings' });
  }
};

exports.updateFamilySettings = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }
    if (!['owner', 'parent'].includes(membership.role)) {
      return res.status(403).json({ success: false, message: 'Only admins can update family settings' });
    }

    const {
      name,
      require_join_approval,
      kid_approval_required,
      show_contribution,
      team_goal_weekly,
      leaderboard_enabled,
      default_reminder_minutes,
      week_start,
    } = req.body;

    await pool.query(
      `UPDATE families SET
         name = COALESCE(:name, name),
         require_join_approval = COALESCE(:requireJoin, require_join_approval),
         kid_approval_required = COALESCE(:kidApproval, kid_approval_required),
         show_contribution = COALESCE(:showContribution, show_contribution),
         team_goal_weekly = COALESCE(:teamGoal, team_goal_weekly),
         leaderboard_enabled = COALESCE(:leaderboard, leaderboard_enabled),
         default_reminder_minutes = COALESCE(:reminder, default_reminder_minutes),
         week_start = COALESCE(:weekStart, week_start)
       WHERE id = :id`,
      {
        id: membership.family_id,
        name: name || null,
        requireJoin: require_join_approval === undefined ? null : require_join_approval ? 1 : 0,
        kidApproval: kid_approval_required === undefined ? null : kid_approval_required ? 1 : 0,
        showContribution: show_contribution || null,
        teamGoal: team_goal_weekly ?? null,
        leaderboard: leaderboard_enabled === undefined ? null : leaderboard_enabled ? 1 : 0,
        reminder: default_reminder_minutes ?? null,
        weekStart: week_start || null,
      }
    );

    return exports.getSettings(req, res);
  } catch (error) {
    console.error('updateFamilySettings error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update family settings' });
  }
};

exports.exportData = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const familyId = membership.family_id;
    const [tasks] = await pool.query('SELECT * FROM tasks WHERE family_id = :familyId', { familyId });
    const [notes] = await pool.query('SELECT * FROM notes WHERE family_id = :familyId', { familyId });
    const [events] = await pool.query('SELECT * FROM upcoming_events WHERE family_id = :familyId', { familyId });
    const [lists] = await pool.query('SELECT * FROM lists WHERE family_id = :familyId', { familyId });

    return res.json({
      success: true,
      data: {
        exported_at: new Date().toISOString(),
        family_id: familyId,
        tasks,
        notes,
        events,
        lists,
      },
    });
  } catch (error) {
    console.error('exportData error:', error);
    return res.status(500).json({ success: false, message: 'Failed to export data' });
  }
};

exports.widgetData = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [tasks] = await pool.query(
      `SELECT id, title, due_date, due_time, status
       FROM tasks
       WHERE family_id = :familyId
         AND assigned_to = :userId
         AND status NOT IN ('done', 'cancelled')
       ORDER BY due_date IS NULL, due_date
       LIMIT 5`,
      { familyId: membership.family_id, userId: req.user.id }
    );

    return res.json({
      success: true,
      data: {
        family_name: membership.family_name,
        tasks,
      },
    });
  } catch (error) {
    console.error('widgetData error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load widget data' });
  }
};
