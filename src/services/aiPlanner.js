const { suggestFromTitle } = require('../utils/helpers');

function startOfWeek(date = new Date()) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function ymd(date) {
  const d = new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function balanceAssignees(members, index) {
  if (!members.length) return null;
  const adults = members.filter((m) => m.role !== 'kid');
  const pool = adults.length ? adults : members;
  return pool[index % pool.length];
}

function weekdayOffset(dateLike) {
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return 0;
  const day = d.getDay();
  return day === 0 ? 6 : day - 1; // Mon=0 ... Sun=6
}

function normalizeTitle(title = '') {
  return String(title)
    .replace(/^catch up:\s*/i, '')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Build next week's plan primarily from last week's assigned tasks.
 * Falls back to light defaults only when history is thin.
 */
function buildWeeklyPlan({ members = [], recentTasks = [], overdue = [] }) {
  const weekStart = startOfWeek();
  const planItems = [];
  let assignIndex = 0;
  const seen = new Set();

  const history = (recentTasks || [])
    .map((task) => ({
      title: normalizeTitle(task.title),
      category: task.category || suggestFromTitle(task.title || '').category || 'home',
      repeat_type: task.repeat_type || suggestFromTitle(task.title || '').repeat_type || 'none',
      priority: task.priority || 'normal',
      due_time: task.due_time ? String(task.due_time).slice(0, 5) : '18:00',
      dayOffset: task.due_date ? weekdayOffset(task.due_date) : weekdayOffset(task.created_at || new Date()),
      assigned_to: task.assigned_to || null,
    }))
    .filter((task) => task.title.length > 0);

  // Prefer last-week patterns first (already filtered by SQL), then any recent.
  for (const item of history) {
    const key = item.title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const preferred = item.assigned_to
      ? members.find((m) => Number(m.id) === Number(item.assigned_to))
      : null;
    const assignee = preferred || balanceAssignees(members, assignIndex);
    assignIndex += 1;

    planItems.push({
      title: item.title,
      category: item.category,
      priority: item.priority,
      repeat_type: item.repeat_type,
      due_date: ymd(addDays(weekStart, item.dayOffset % 7)),
      due_time: item.due_time || '18:00',
      assigned_to: assignee?.id || null,
      assigned_to_name: assignee?.name || null,
      reason: preferred
        ? 'Based on last week — same person kept for continuity'
        : 'Based on last week — reassigned for balance',
      source: 'ai',
    });

    if (planItems.length >= 10) break;
  }

  // If history is sparse, add a few generic household tasks.
  if (planItems.length < 5) {
    const defaults = [
      { title: 'Take out trash', category: 'home', dayOffset: 0, due_time: '19:00' },
      { title: 'Buy groceries', category: 'shopping', dayOffset: 1, due_time: '18:00' },
      { title: 'Wipe kitchen counters', category: 'home', dayOffset: 2, due_time: '20:00' },
      { title: 'Laundry day', category: 'home', dayOffset: 3, due_time: '10:00' },
      { title: 'Family outdoor time', category: 'health', dayOffset: 5, due_time: '17:00' },
    ];
    for (const item of defaults) {
      const key = item.title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const assignee = balanceAssignees(members, assignIndex);
      assignIndex += 1;
      planItems.push({
        title: item.title,
        category: item.category,
        priority: 'normal',
        repeat_type: 'weekly',
        due_date: ymd(addDays(weekStart, item.dayOffset)),
        due_time: item.due_time,
        assigned_to: assignee?.id || null,
        assigned_to_name: assignee?.name || null,
        reason: 'Suggested because last week had few tasks',
        source: 'ai',
      });
      if (planItems.length >= 7) break;
    }
  }

  overdue.slice(0, 3).forEach((task) => {
    const title = `Catch up: ${normalizeTitle(task.title)}`;
    const key = title.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const assignee = balanceAssignees(members, assignIndex);
    assignIndex += 1;
    planItems.push({
      title,
      category: task.category || 'home',
      priority: 'important',
      repeat_type: 'none',
      due_date: ymd(addDays(weekStart, 0)),
      due_time: '20:00',
      assigned_to: assignee?.id || null,
      assigned_to_name: assignee?.name || null,
      reason: 'Overdue recovery from last week',
      source: 'ai',
    });
  });

  const loadMap = {};
  planItems.forEach((item) => {
    if (!item.assigned_to) return;
    loadMap[item.assigned_to] = (loadMap[item.assigned_to] || 0) + 1;
  });

  const fromHistory = history.length;
  return {
    week_start: ymd(weekStart),
    week_end: ymd(addDays(weekStart, 6)),
    items: planItems,
    fairness: Object.entries(loadMap).map(([userId, count]) => ({
      user_id: Number(userId),
      planned_tasks: count,
    })),
    summary:
      fromHistory > 0
        ? `${planItems.length} tasks planned from last week's ${fromHistory} assigned task${fromHistory === 1 ? '' : 's'}`
        : `${planItems.length} starter tasks planned for the week`,
    based_on_last_week: fromHistory > 0,
    last_week_task_count: fromHistory,
  };
}

function mealSuggestions(weekStart = startOfWeek()) {
  const meals = [
    ['Oats and fruit', 'Lentil rice bowl', 'Grilled veggies with flatbread'],
    ['Savory rice flakes', 'One-pot rice stew', 'Paneer wrap'],
    ['Eggs and toast', 'Salad bowl', 'Family pasta night'],
    ['Smoothie', 'Rice and curry', 'Tacos'],
    ['Stuffed flatbread', 'Soup and sandwich', 'Homemade pizza'],
    ['Cereal', 'Leftover remix', 'Stir fry'],
    ['Pancakes', 'Buddha bowl', 'Light dinner and dessert'],
  ];

  return meals.map((dayMeals, idx) => ({
    date: ymd(addDays(weekStart, idx)),
    breakfast: dayMeals[0],
    lunch: dayMeals[1],
    dinner: dayMeals[2],
  }));
}

function photoToTaskSuggestion({ caption = '', fileName = '' }) {
  const text = `${caption} ${fileName}`.toLowerCase();
  let title = caption.trim() || 'New photo task';
  if (/grocery|vegetable|receipt|bill/.test(text)) title = caption || 'Buy items from photo list';
  if (/homework|school|worksheet/.test(text)) title = caption || 'Complete school worksheet';
  if (/messy|clean|room|kitchen/.test(text)) title = caption || 'Clean area from photo';
  const suggestion = suggestFromTitle(title);
  return {
    title: title.slice(0, 120),
    ...suggestion,
    due_date: ymd(new Date()),
    due_time: '18:00',
    source: 'photo',
  };
}

module.exports = {
  buildWeeklyPlan,
  mealSuggestions,
  photoToTaskSuggestion,
  startOfWeek,
  ymd,
};
