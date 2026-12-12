function pad(n) {
  return String(n).padStart(2, '0');
}

function toIcsDate(date, time) {
  const d = date instanceof Date ? date : new Date(date);
  if (time) {
    const [h, m, s] = String(time).split(':');
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(h || 0)}${pad(m || 0)}${pad(s || 0)}`;
  }
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

function escapeText(value = '') {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function buildIcs({ calendarName = 'Famly Family', events = [] }) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Famly//Family Organizer//EN',
    `X-WR-CALNAME:${escapeText(calendarName)}`,
  ];

  events.forEach((event) => {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:famly-${event.id || Date.now()}@famly.app`);
    lines.push(`SUMMARY:${escapeText(event.title)}`);
    if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
    if (event.event_time) {
      lines.push(`DTSTART:${toIcsDate(event.event_date, event.event_time)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${toIcsDate(event.event_date)}`);
    }
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function parseIcs(icsText = '') {
  const events = [];
  const blocks = String(icsText).split('BEGIN:VEVENT');
  for (let i = 1; i < blocks.length; i += 1) {
    const block = blocks[i].split('END:VEVENT')[0] || '';
    const get = (key) => {
      const line = block.split(/\r?\n/).find((l) => l.startsWith(key));
      if (!line) return null;
      return line.slice(line.indexOf(':') + 1).trim();
    };
    const title = get('SUMMARY') || 'Imported event';
    const rawDate = get('DTSTART') || get('DTSTART;VALUE=DATE');
    if (!rawDate) continue;
    const compact = rawDate.replace(/[^0-9]/g, '');
    const event_date = `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
    const event_time =
      compact.length >= 13
        ? `${compact.slice(8, 10)}:${compact.slice(10, 12)}:${compact.slice(12, 14) || '00'}`
        : null;
    events.push({
      title: title.replace(/\\,/g, ',').replace(/\\n/g, ' '),
      event_date,
      event_time,
      location: get('LOCATION'),
      event_type: 'event',
      source: 'calendar',
    });
  }
  return events;
}

module.exports = {
  buildIcs,
  parseIcs,
};
