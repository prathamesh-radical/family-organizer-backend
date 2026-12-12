const pool = require('../config/db');
const { getMembership } = require('../services/familyService');
const { toDateString } = require('../utils/date');
const { refreshTaskStatus } = require('../utils/helpers');

exports.getCalendar = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const year = Number(req.query.year) || new Date().getFullYear();
    const month = Number(req.query.month) || new Date().getMonth() + 1;
    const view = req.query.view || 'month';

    const start = `${year}-${String(month).padStart(2, '0')}-01`;
    const endDate = new Date(year, month, 0);
    const end = `${year}-${String(month).padStart(2, '0')}-${String(endDate.getDate()).padStart(2, '0')}`;

    const [members] = await pool.query(
      `SELECT u.id, u.name, u.avatar_color, fm.role
       FROM family_members fm
       JOIN users u ON u.id = fm.user_id
       WHERE fm.family_id = :familyId AND fm.status = 'active'`,
      { familyId: membership.family_id }
    );

    const [tasks] = await pool.query(
      `SELECT t.id, t.title, t.due_date, t.due_time, t.status, t.priority, t.assigned_to,
              u.name AS assigned_to_name, u.avatar_color AS color
       FROM tasks t
       LEFT JOIN users u ON u.id = t.assigned_to
       WHERE t.family_id = :familyId
         AND t.status NOT IN ('cancelled')
         AND t.due_date BETWEEN :start AND :end`,
      { familyId: membership.family_id, start, end }
    );

    const [events] = await pool.query(
      `SELECT e.*, u.name AS created_by_name
       FROM upcoming_events e
       JOIN users u ON u.id = e.created_by
       WHERE e.family_id = :familyId
         AND e.event_date BETWEEN :start AND :end
       ORDER BY e.event_date, e.event_time`,
      { familyId: membership.family_id, start, end }
    );

    const days = {};
    for (const task of tasks) {
      const key = toDateString(task.due_date);
      if (!key) continue;
      if (!days[key]) days[key] = { date: key, tasks: [], events: [] };
      days[key].tasks.push({
        ...task,
        status: refreshTaskStatus(task),
        kind: 'task',
      });
    }

    for (const event of events) {
      const key = toDateString(event.event_date);
      if (!key) continue;
      if (!days[key]) days[key] = { date: key, tasks: [], events: [] };
      days[key].events.push({
        ...event,
        participants:
          typeof event.participants === 'string'
            ? JSON.parse(event.participants || '[]')
            : event.participants || [],
        kind: 'event',
        color: members.find((m) => m.id === event.created_by)?.avatar_color || '#2F5D50',
      });
    }

    return res.json({
      success: true,
      data: {
        year,
        month,
        view,
        members,
        days,
        items: Object.values(days).sort((a, b) => a.date.localeCompare(b.date)),
      },
    });
  } catch (error) {
    console.error('getCalendar error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load calendar' });
  }
};
