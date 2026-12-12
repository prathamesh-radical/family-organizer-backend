const pool = require('../config/db');
const { getMembership } = require('../services/familyService');

exports.weeklySummary = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const familyId = membership.family_id;

    const [familyRows] = await pool.query(
      `SELECT show_contribution, team_goal_weekly, leaderboard_enabled, plan FROM families WHERE id = :id`,
      { id: familyId }
    );
    const family = familyRows[0] || {};

    const [totals] = await pool.query(
      `SELECT
         COUNT(*) AS created,
         SUM(status = 'done') AS completed,
         SUM(status = 'overdue' OR is_late = 1) AS overdue
       FROM tasks
       WHERE family_id = :familyId
         AND created_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)`,
      { familyId }
    );

    const [byMember] = await pool.query(
      `SELECT u.id, u.name, u.avatar_color, fm.role, fm.stars, fm.weekly_stars,
              COUNT(t.id) AS completed_count
       FROM family_members fm
       JOIN users u ON u.id = fm.user_id
       LEFT JOIN tasks t ON t.completed_by = u.id
         AND t.family_id = fm.family_id
         AND t.status = 'done'
         AND t.completed_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
       WHERE fm.family_id = :familyId AND fm.status = 'active'
       GROUP BY u.id, u.name, u.avatar_color, fm.role, fm.stars, fm.weekly_stars
       ORDER BY completed_count DESC`,
      { familyId }
    );

    const [streaks] = await pool.query(
      `SELECT assigned_to AS user_id, COUNT(*) AS streak_count
       FROM tasks
       WHERE family_id = :familyId
         AND repeat_type != 'none'
         AND status = 'done'
         AND completed_at >= DATE_SUB(NOW(), INTERVAL 14 DAY)
       GROUP BY assigned_to`,
      { familyId }
    );

    const created = Number(totals[0].created || 0);
    const completed = Number(totals[0].completed || 0);
    const overdue = Number(totals[0].overdue || 0);
    const completionRate = created ? Math.round((completed / created) * 100) : 0;
    const teamGoal = family.team_goal_weekly || 20;
    const teamProgress = Math.min(100, Math.round((completed / teamGoal) * 100));

    const totalCompleted = byMember.reduce((sum, row) => sum + Number(row.completed_count), 0) || 1;
    const members = byMember.map((row) => ({
      ...row,
      completed_count: Number(row.completed_count),
      share: Math.round((Number(row.completed_count) / totalCompleted) * 100),
      streak: streaks.find((s) => s.user_id === row.id)?.streak_count || 0,
    }));

    const top = members[0];
    let fairnessInsight = null;
    let mostHelpful = null;

    if (top && Number(top.completed_count) > 0) {
      mostHelpful = {
        id: top.id,
        name: top.name,
        badge: 'Most helpful',
        completed_count: top.completed_count,
      };
      if (top.share >= 60) {
        fairnessInsight = `This week ${top.name} completed more tasks (${top.share}%). Consider sharing the load.`;
      }
    }

    const canSeeContribution =
      family.show_contribution !== 'admins' || ['owner', 'parent'].includes(membership.role);

    return res.json({
      success: true,
      data: {
        period: 'last_7_days',
        created,
        completed,
        overdue,
        completionRate,
        teamGoal,
        teamProgress,
        members: canSeeContribution ? members : members.map((m) => ({
          id: m.id,
          name: m.name,
          avatar_color: m.avatar_color,
          role: m.role,
        })),
        mostHelpful: canSeeContribution ? mostHelpful : null,
        fairnessInsight: canSeeContribution ? fairnessInsight : null,
        leaderboardEnabled: Boolean(family.leaderboard_enabled),
        plan: family.plan || membership.plan,
        detailed: ['plus', 'pro'].includes(family.plan || membership.plan),
      },
    });
  } catch (error) {
    console.error('weeklySummary error:', error);
    return res.status(500).json({ success: false, message: 'Failed to build summary' });
  }
};
