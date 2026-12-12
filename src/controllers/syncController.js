const pool = require('../config/db');
const { getMembership, addFeed } = require('../services/familyService');
const { buildIcs, parseIcs } = require('../services/ics');
const { assertPro } = require('../services/planGate');

exports.getConnection = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [rows] = await pool.query(
      `SELECT id, provider, account_email, sync_mode, last_synced_at, status
       FROM calendar_connections
       WHERE family_id = :familyId AND user_id = :userId
       ORDER BY id DESC LIMIT 1`,
      { familyId: membership.family_id, userId: req.user.id }
    );

    return res.json({
      success: true,
      data: {
        connection: rows[0] || null,
        family_sync_mode: membership.google_calendar_sync || 'off',
        gate: assertPro(membership, 'Google Calendar two-way sync'),
      },
    });
  } catch (error) {
    console.error('getConnection error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load calendar connection' });
  }
};

exports.connectGoogle = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const {
      account_email = req.user.email,
      sync_mode = 'read',
      access_token = 'demo-access-token',
      refresh_token = 'demo-refresh-token',
    } = req.body;

    // Local/demo connect (real OAuth can replace tokens later)
    await pool.query(
      `INSERT INTO calendar_connections
       (family_id, user_id, provider, account_email, access_token, refresh_token, sync_mode, status, last_synced_at)
       VALUES
       (:familyId, :userId, 'google', :email, :access, :refresh, :mode, 'connected', NOW())`,
      {
        familyId: membership.family_id,
        userId: req.user.id,
        email: account_email,
        access: access_token,
        refresh: refresh_token,
        mode: sync_mode === 'two_way' ? 'two_way' : 'read',
      }
    );

    await pool.query(
      `UPDATE families SET google_calendar_sync = :mode WHERE id = :id`,
      {
        id: membership.family_id,
        mode: sync_mode === 'two_way' ? 'two_way' : 'read',
      }
    );

    return res.json({
      success: true,
      data: {
        status: 'connected',
        account_email,
        sync_mode: sync_mode === 'two_way' ? 'two_way' : 'read',
        note: 'Demo Google connect saved. Replace with real OAuth in production.',
      },
    });
  } catch (error) {
    console.error('connectGoogle error:', error);
    return res.status(500).json({ success: false, message: 'Failed to connect Google Calendar' });
  }
};

exports.exportIcs = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const [events] = await pool.query(
      `SELECT id, title, event_date, event_time, location
       FROM upcoming_events
       WHERE family_id = :familyId
       ORDER BY event_date ASC`,
      { familyId: membership.family_id }
    );

    const ics = buildIcs({
      calendarName: membership.family_name || 'Famly',
      events,
    });

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="famly-family.ics"');
    return res.send(ics);
  } catch (error) {
    console.error('exportIcs error:', error);
    return res.status(500).json({ success: false, message: 'Failed to export ICS' });
  }
};

exports.importIcs = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    const icsText = req.body.ics || req.body.content || '';
    const events = parseIcs(icsText);
    if (!events.length) {
      return res.status(400).json({ success: false, message: 'No events found in ICS' });
    }

    let imported = 0;
    for (const event of events) {
      await pool.query(
        `INSERT INTO upcoming_events
         (family_id, title, event_date, event_time, created_by, location, event_type)
         VALUES
         (:familyId, :title, :eventDate, :eventTime, :userId, :location, 'event')`,
        {
          familyId: membership.family_id,
          title: event.title,
          eventDate: event.event_date,
          eventTime: event.event_time,
          userId: req.user.id,
          location: event.location,
        }
      );
      imported += 1;
    }

    await pool.query(
      `UPDATE calendar_connections
       SET last_synced_at = NOW(), status = 'connected'
       WHERE family_id = :familyId AND user_id = :userId`,
      { familyId: membership.family_id, userId: req.user.id }
    );

    await addFeed(
      membership.family_id,
      req.user.id,
      'calendar_imported',
      `${req.user.name} imported ${imported} calendar events`,
      null,
      'calendar'
    );

    return res.json({ success: true, data: { imported } });
  } catch (error) {
    console.error('importIcs error:', error);
    return res.status(500).json({ success: false, message: 'Failed to import ICS' });
  }
};

exports.disconnect = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }

    await pool.query(
      `UPDATE calendar_connections SET status = 'disconnected'
       WHERE family_id = :familyId AND user_id = :userId`,
      { familyId: membership.family_id, userId: req.user.id }
    );
    await pool.query(`UPDATE families SET google_calendar_sync = 'off' WHERE id = :id`, {
      id: membership.family_id,
    });

    return res.json({ success: true, message: 'Calendar disconnected' });
  } catch (error) {
    console.error('disconnect error:', error);
    return res.status(500).json({ success: false, message: 'Failed to disconnect' });
  }
};
