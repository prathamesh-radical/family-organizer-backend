const path = require('path');
const fs = require('fs');
const pool = require('../config/db');
const { getMembership, addFeed, addNotification } = require('../services/familyService');
const { photoToTaskSuggestion } = require('../services/aiPlanner');

function publicUrl(filename) {
  return `/uploads/${filename}`;
}

exports.createVoiceNote = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Voice file required' });
    }

    const content = req.body.content || 'Voice note';
    const duration = Number(req.body.duration_sec || 0);
    const fileUrl = publicUrl(req.file.filename);

    const [noteResult] = await pool.query(
      `INSERT INTO notes (family_id, user_id, note_type, content, voice_url, voice_duration_sec)
       VALUES (:familyId, :userId, 'family', :content, :voiceUrl, :duration)`,
      {
        familyId: membership.family_id,
        userId: req.user.id,
        content,
        voiceUrl: fileUrl,
        duration,
      }
    );

    await pool.query(
      `INSERT INTO media_assets (family_id, user_id, media_type, file_url, mime_type, related_type, related_id, meta_json)
       VALUES (:familyId, :userId, 'voice', :fileUrl, :mime, 'note', :relatedId, :meta)`,
      {
        familyId: membership.family_id,
        userId: req.user.id,
        fileUrl,
        mime: req.file.mimetype,
        relatedId: noteResult.insertId,
        meta: JSON.stringify({ duration_sec: duration }),
      }
    );

    await addFeed(
      membership.family_id,
      req.user.id,
      'voice_note',
      `${req.user.name} left a voice note`,
      noteResult.insertId,
      'note'
    );

    return res.status(201).json({
      success: true,
      data: {
        id: noteResult.insertId,
        content,
        voice_url: fileUrl,
        voice_duration_sec: duration,
      },
    });
  } catch (error) {
    console.error('createVoiceNote error:', error);
    return res.status(500).json({ success: false, message: 'Failed to save voice note' });
  }
};

exports.photoToTask = async (req, res) => {
  try {
    const membership = await getMembership(req.user.id);
    if (!membership) {
      return res.status(400).json({ success: false, message: 'Join a family first' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Photo required' });
    }

    const caption = req.body.caption || '';
    const suggestion = photoToTaskSuggestion({
      caption,
      fileName: req.file.originalname || '',
    });
    const fileUrl = publicUrl(req.file.filename);
    const assignedTo = req.body.assigned_to ? Number(req.body.assigned_to) : req.user.id;

    const [taskResult] = await pool.query(
      `INSERT INTO tasks
       (family_id, title, description, created_by, assigned_to, due_date, due_time, priority, category, photo_url, source)
       VALUES
       (:familyId, :title, :description, :createdBy, :assignedTo, :dueDate, :dueTime, 'normal', :category, :photoUrl, 'photo')`,
      {
        familyId: membership.family_id,
        title: suggestion.title,
        description: caption || `Created from photo ${req.file.originalname}`,
        createdBy: req.user.id,
        assignedTo,
        dueDate: suggestion.due_date,
        dueTime: suggestion.due_time,
        category: suggestion.category || 'other',
        photoUrl: fileUrl,
      }
    );

    await pool.query(
      `INSERT INTO media_assets (family_id, user_id, media_type, file_url, mime_type, related_type, related_id, meta_json)
       VALUES (:familyId, :userId, 'photo', :fileUrl, :mime, 'task', :relatedId, :meta)`,
      {
        familyId: membership.family_id,
        userId: req.user.id,
        fileUrl,
        mime: req.file.mimetype,
        relatedId: taskResult.insertId,
        meta: JSON.stringify({ caption, suggestion }),
      }
    );

    await addFeed(
      membership.family_id,
      req.user.id,
      'photo_task',
      `${req.user.name} created task from photo: ${suggestion.title}`,
      taskResult.insertId,
      'task'
    );

    if (assignedTo !== req.user.id) {
      await addNotification(
        assignedTo,
        membership.family_id,
        'Photo task assigned',
        `${req.user.name} created a task from a photo: ${suggestion.title}`,
        'task_assigned',
        taskResult.insertId
      );
    }

    return res.status(201).json({
      success: true,
      data: {
        task_id: taskResult.insertId,
        photo_url: fileUrl,
        suggestion,
      },
    });
  } catch (error) {
    console.error('photoToTask error:', error);
    return res.status(500).json({ success: false, message: 'Failed to create photo task' });
  }
};

exports.ensureUploadDir = () => {
  const dir = path.join(__dirname, '../../uploads');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
};
