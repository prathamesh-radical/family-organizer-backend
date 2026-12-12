function generateInviteCode(length = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function avatarColor(seed = '') {
  const colors = ['#2F5D50', '#E07A3D', '#4A7C6F', '#C45C26', '#5B8A7A', '#D97757'];
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
}

function suggestFromTitle(title = '') {
  const text = title.toLowerCase();
  if (/grocery|groceries|sabzi|doodh|milk|fruit|vegetables/.test(text)) {
    return {
      category: 'shopping',
      due_hint: 'today_evening',
      reminder_offsets: ['at_time'],
    };
  }
  if (/bill|recharge|electricity|rent/.test(text)) {
    return {
      category: 'bills',
      reminder_offsets: ['1_day'],
    };
  }
  if (/pickup|drop|school|tuition/.test(text)) {
    return {
      category: 'school',
      reminder_offsets: ['30_min'],
    };
  }
  if (/trash|kachra|garbage|dustbin/.test(text)) {
    return {
      category: 'home',
      repeat_type: 'weekly',
      reminder_offsets: ['at_time'],
    };
  }
  if (/doctor|medicine|hospital|health/.test(text)) {
    return {
      category: 'health',
      reminder_offsets: ['1_hour'],
    };
  }
  return { category: 'home', reminder_offsets: ['at_time'] };
}

function refreshTaskStatus(task) {
  if (['done', 'cancelled'].includes(task.status)) return task.status;
  if (!task.due_date) return task.status === 'in_progress' ? 'in_progress' : 'pending';

  const now = new Date();
  const due = task.due_date instanceof Date ? new Date(task.due_date) : new Date(task.due_date);
  if (Number.isNaN(due.getTime())) {
    return task.status === 'in_progress' ? 'in_progress' : 'pending';
  }

  if (task.due_time) {
    const [h, m, s] = String(task.due_time).split(':');
    due.setHours(Number(h || 0), Number(m || 0), Number(s || 0), 0);
  } else {
    due.setHours(23, 59, 59, 0);
  }

  if (due < now) return 'overdue';
  return task.status === 'in_progress' ? 'in_progress' : 'pending';
}

function daysFromNow(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date;
}

const RELATION_PRESETS = ['Father', 'Mother', 'Daughter', 'Son'];

function normalizeFamilyRelation(relation, customRelation = '') {
  const raw = String(relation || '').trim();
  if (!raw) {
    const error = new Error('Please tell us who you are in the family');
    error.status = 400;
    throw error;
  }

  let label = raw;
  if (raw.toLowerCase() === 'custom') {
    label = String(customRelation || '').trim();
    if (!label) {
      const error = new Error('Please enter your custom family role');
      error.status = 400;
      throw error;
    }
  } else if (!RELATION_PRESETS.includes(raw)) {
    // Allow free-form values already filled in as the relation itself.
    label = raw;
  }

  let permissionRole = 'adult';
  if (label === 'Father' || label === 'Mother') permissionRole = 'parent';
  if (label === 'Daughter' || label === 'Son') permissionRole = 'kid';

  return { label, permissionRole };
}

module.exports = {
  generateInviteCode,
  avatarColor,
  suggestFromTitle,
  refreshTaskStatus,
  daysFromNow,
  RELATION_PRESETS,
  normalizeFamilyRelation,
};
