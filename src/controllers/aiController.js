const pool = require('../config/db');
const { getMembership, addFeed } = require('../services/familyService');
const { buildWeeklyPlan, mealSuggestions, startOfWeek, ymd } = require('../services/aiPlanner');
const { assertPro } = require('../services/planGate');

exports.generatePlan = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const gate = assertPro(membership, 'AI planner');
    const familyId = membership.family_id;

    const [members] = await pool.query(
      `SELECT u.id, u.name, u.avatar_color, fm.role
       FROM family_members fm
       JOIN users u ON u.id = fm.user_id
       WHERE fm.family_id = :familyId AND fm.status = 'active'`,
      { familyId }
    );

    // Prefer tasks assigned/created in the last 7 days as the basis for the new week plan.
    const [recentTasks] = await pool.query(
      `SELECT title, category, repeat_type, priority, assigned_to, due_date, due_time, created_at
       FROM tasks
       WHERE family_id = :familyId
         AND status NOT IN ('cancelled')
         AND (
           (due_date IS NOT NULL AND due_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) AND due_date < CURDATE())
           OR (due_date IS NULL AND created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY))
           OR created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
         )
       ORDER BY COALESCE(due_date, DATE(created_at)) DESC, created_at DESC
       LIMIT 40`,
      { familyId }
    );

    // If last week was empty, fall back to most recent history so Generate still works.
    let history = recentTasks;
    if (!history.length) {
      const [fallback] = await pool.query(
        `SELECT title, category, repeat_type, priority, assigned_to, due_date, due_time, created_at
         FROM tasks
         WHERE family_id = :familyId AND status NOT IN ('cancelled')
         ORDER BY created_at DESC
         LIMIT 20`,
        { familyId }
      );
      history = fallback;
    }

    const [overdue] = await pool.query(
      `SELECT id, title, category
       FROM tasks
       WHERE family_id = :familyId
         AND status NOT IN ('done', 'cancelled')
         AND due_date < CURDATE()
       ORDER BY due_date ASC
       LIMIT 10`,
      { familyId }
    );

    const plan = buildWeeklyPlan({ members, recentTasks: history, overdue });
    const meals = mealSuggestions(startOfWeek());

    const [result] = await pool.query(
      `INSERT INTO ai_plans (family_id, created_by, week_start, plan_json, status)
       VALUES (:familyId, :userId, :weekStart, :planJson, 'draft')`,
      {
        familyId,
        userId: req.user.id,
        weekStart: plan.week_start,
        planJson: JSON.stringify({ ...plan, meals }),
      }
    );

    return res.json({
      success: true,
      data: {
        id: result.insertId,
        ...plan,
        meals,
        gate,
      },
    });
  } catch (error) {
    console.error('generatePlan error:', error);
    return res.status(500).json({ success: false, message: 'Failed to generate AI plan' });
  }
};

exports.applyPlan = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const planId = req.params.id;
    const [rows] = await pool.query(
      `SELECT * FROM ai_plans WHERE id = :id AND family_id = :familyId`,
      { id: planId, familyId: membership.family_id }
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'Plan not found' });
    }

    const planRow = rows[0];
    const plan =
      typeof planRow.plan_json === 'string' ? JSON.parse(planRow.plan_json) : planRow.plan_json;
    const created = [];

    for (const item of plan.items || []) {
      const [result] = await pool.query(
        `INSERT INTO tasks
         (family_id, title, created_by, assigned_to, due_date, due_time, priority, category, repeat_type, source)
         VALUES
         (:familyId, :title, :createdBy, :assignedTo, :dueDate, :dueTime, :priority, :category, :repeatType, 'ai')`,
        {
          familyId: membership.family_id,
          title: item.title,
          createdBy: req.user.id,
          assignedTo: item.assigned_to,
          dueDate: item.due_date,
          dueTime: item.due_time || null,
          priority: item.priority || 'normal',
          category: item.category || 'home',
          repeatType: item.repeat_type || 'none',
        }
      );
      created.push(result.insertId);
    }

    for (const meal of plan.meals || []) {
      for (const [mealType, title] of [
        ['breakfast', meal.breakfast],
        ['lunch', meal.lunch],
        ['dinner', meal.dinner],
      ]) {
        await pool.query(
          `INSERT INTO meal_plans (family_id, plan_date, meal_type, title, created_by)
           VALUES (:familyId, :planDate, :mealType, :title, :userId)
           ON DUPLICATE KEY UPDATE title = VALUES(title)`,
          {
            familyId: membership.family_id,
            planDate: meal.date,
            mealType,
            title,
            userId: req.user.id,
          }
        );
      }
    }

    await pool.query(`UPDATE ai_plans SET status = 'applied' WHERE id = :id`, { id: planId });
    await addFeed(
      membership.family_id,
      req.user.id,
      'ai_plan_applied',
      `${req.user.name} applied AI weekly plan (${created.length} tasks)`,
      Number(planId),
      'ai_plan'
    );

    return res.json({
      success: true,
      data: { created_task_ids: created, meals_saved: (plan.meals || []).length },
    });
  } catch (error) {
    console.error('applyPlan error:', error);
    return res.status(500).json({ success: false, message: 'Failed to apply AI plan' });
  }
};

exports.listMeals = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const start = ymd(startOfWeek());
    const [rows] = await pool.query(
      `SELECT * FROM meal_plans
       WHERE family_id = :familyId AND plan_date >= :start
       ORDER BY plan_date, FIELD(meal_type,'breakfast','lunch','dinner','snack')`,
      { familyId: membership.family_id, start }
    );

    return res.json({ success: true, data: rows });
  } catch (error) {
    console.error('listMeals error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load meals' });
  }
};
