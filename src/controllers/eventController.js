const pool = require('../config/db');
const { getMembership, addFeed, notifyFamilyExcept } = require('../services/familyService');

function mapEvent(event) {
  return {
    ...event,
    participants:
      typeof event.participants === 'string'
        ? JSON.parse(event.participants || '[]')
        : event.participants || [],
  };
}

exports.listEvents = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [events] = await pool.query(
      `SELECT e.*, u.name AS created_by_name
       FROM upcoming_events e
       JOIN users u ON u.id = e.created_by
       WHERE e.family_id = :familyId
       ORDER BY e.event_date ASC`,
      { familyId: membership.family_id }
    );

    return res.json({ success: true, data: events.map(mapEvent) });
  } catch (error) {
    console.error('listEvents error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch events' });
  }
};

exports.createEvent = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const {
      title,
      event_date,
      event_time = null,
      location = null,
      reminder_minutes = 60,
      repeat_type = 'none',
      event_type = 'event',
      participants = [],
    } = req.body;

    if (!title || !event_date) {
      return res.status(400).json({ success: false, message: 'Title and event_date are required' });
    }

    const [result] = await pool.query(
      `INSERT INTO upcoming_events
       (family_id, title, event_date, event_time, created_by, location, reminder_minutes, repeat_type, event_type, participants)
       VALUES
       (:familyId, :title, :eventDate, :eventTime, :createdBy, :location, :reminder, :repeatType, :eventType, :participants)`,
      {
        familyId: membership.family_id,
        title,
        eventDate: event_date,
        eventTime: event_time,
        createdBy: req.user.id,
        location,
        reminder: reminder_minutes,
        repeatType: repeat_type,
        eventType: event_type,
        participants: JSON.stringify(participants || []),
      }
    );

    await addFeed(
      membership.family_id,
      req.user.id,
      'event_created',
      `${req.user.name} added event "${title}"`,
      result.insertId,
      'event'
    );

    await notifyFamilyExcept(
      membership.family_id,
      req.user.id,
      'New event',
      `${req.user.name} added "${title}"${event_date ? ` on ${event_date}` : ''}`,
      'event_created',
      result.insertId
    );

    const [rows] = await pool.query('SELECT * FROM upcoming_events WHERE id = :id', { id: result.insertId });
    return res.status(201).json({ success: true, data: mapEvent(rows[0]) });
  } catch (error) {
    console.error('createEvent error:', error);
    return res.status(500).json({ success: false, message: 'Failed to create event' });
  }
};

exports.deleteEvent = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [result] = await pool.query(
      'DELETE FROM upcoming_events WHERE id = :id AND family_id = :familyId',
      { id: req.params.id, familyId: membership.family_id }
    );

    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    return res.json({ success: true, message: 'Event deleted' });
  } catch (error) {
    console.error('deleteEvent error:', error);
    return res.status(500).json({ success: false, message: 'Failed to delete event' });
  }
};
