const express = require('express');
const auth = require('../middleware/auth');
const authController = require('../controllers/authController');
const familyController = require('../controllers/familyController');
const taskController = require('../controllers/taskController');
const taskActionsController = require('../controllers/taskActionsController');
const noteController = require('../controllers/noteController');
const listController = require('../controllers/listController');
const feedController = require('../controllers/feedController');
const summaryController = require('../controllers/summaryController');
const notificationController = require('../controllers/notificationController');
const deviceController = require('../controllers/deviceController');
const eventController = require('../controllers/eventController');
const calendarController = require('../controllers/calendarController');
const kidsController = require('../controllers/kidsController');
const settingsController = require('../controllers/settingsController');
const aiController = require('../controllers/aiController');
const syncController = require('../controllers/syncController');
const mediaController = require('../controllers/mediaController');
const upload = require('../middleware/upload');

const router = express.Router();

router.get('/health', (_req, res) => {
  res.json({ success: true, message: 'Famly API is running' });
});

router.post('/auth/register', authController.register);
router.post('/auth/login', authController.login);
router.post('/auth/google', authController.googleSignIn);
router.post('/auth/email-verification/request', authController.requestEmailVerification);
router.post('/auth/email-verification/verify', authController.verifyRegistrationEmail);
router.post('/auth/password-reset/request', authController.requestPasswordReset);
router.post('/auth/password-reset/verify-otp', authController.verifyPasswordResetOtp);
router.post('/auth/password-reset/reset', authController.resetPassword);
router.get('/auth/me', auth, authController.me);
router.patch('/auth/me', auth, authController.updateProfile);
router.post('/auth/me/avatar', auth, upload.single('avatar'), authController.uploadAvatar);
router.post('/families/me/avatars/restore', auth, upload.single('avatar'), authController.restoreFamilyAvatar);
router.patch('/auth/password', auth, authController.changePassword);

router.post('/families', auth, familyController.createFamily);
router.post('/families/join', auth, familyController.joinFamily);
router.get('/families', auth, familyController.listMyFamilies);
router.post('/families/:id/switch', auth, familyController.switchFamily);
router.get('/families/me', auth, familyController.getMyFamily);
router.post('/families/invite/regenerate', auth, familyController.regenerateInvite);
router.patch('/families/members/:userId/role', auth, familyController.updateMemberRole);
router.delete('/families/members/:userId', auth, familyController.removeMember);
router.post('/families/leave', auth, familyController.leaveFamily);
router.post('/families/members/:userId/approve', auth, familyController.approveMember);
router.post('/families/members', auth, familyController.addPlaceholderMember);
router.get('/families/members/:userId', auth, familyController.getMemberDetail);
router.get('/dashboard', auth, familyController.getDashboard);

router.get('/tasks/suggest', auth, taskController.suggest);
router.get('/tasks', auth, taskController.listTasks);
router.post('/tasks', auth, taskController.createTask);
router.get('/tasks/:id', auth, taskController.getTask);
router.patch('/tasks/:id', auth, taskController.updateTask);
router.delete('/tasks/:id', auth, taskController.deleteTask);
router.get('/tasks/:id/comments', auth, taskController.listComments);
router.post('/tasks/:id/comments', auth, taskController.addComment);
router.post('/tasks/:id/reassign', auth, taskActionsController.reassign);
router.post('/tasks/:id/decline', auth, taskActionsController.decline);
router.post('/tasks/:id/swap', auth, taskActionsController.requestSwap);
router.post('/tasks/:id/swap/respond', auth, taskActionsController.respondSwap);

router.get('/notes', auth, noteController.listNotes);
router.post('/notes', auth, noteController.createNote);
router.post('/notes/:id/convert-task', auth, noteController.convertToTask);
router.delete('/notes/:id', auth, noteController.deleteNote);

router.get('/lists', auth, listController.getLists);
router.post('/lists', auth, listController.createList);
router.get('/lists/meta/frequent', auth, listController.frequentItems);
router.get('/lists/:id', auth, listController.getList);
router.post('/lists/:id/items', auth, listController.addItem);
router.patch('/lists/items/:itemId/toggle', auth, listController.toggleItem);
router.delete('/lists/:id/completed', auth, listController.clearCompleted);

router.get('/grocery', auth, (req, res, next) => {
  req.params.id = 'grocery';
  return listController.getList(req, res, next);
});
router.post('/grocery/items', auth, (req, res, next) => {
  req.params.id = 'grocery';
  return listController.addItem(req, res, next);
});

router.get('/feed', auth, feedController.listFeed);
router.post('/feed/:id/react', auth, feedController.react);

router.get('/summary/weekly', auth, summaryController.weeklySummary);

router.get('/notifications', auth, notificationController.list);
router.get('/notifications/poll', auth, notificationController.poll);
router.post('/notifications/:id/read', auth, notificationController.markRead);
router.post('/notifications/read-all', auth, (req, res, next) => {
  req.params.id = '0';
  return notificationController.markRead(req, res, next);
});

router.post('/devices/register', auth, deviceController.register);
router.post('/devices/unregister', auth, deviceController.unregister);

router.get('/events', auth, eventController.listEvents);
router.post('/events', auth, eventController.createEvent);
router.delete('/events/:id', auth, eventController.deleteEvent);

router.get('/calendar', auth, calendarController.getCalendar);

router.get('/kids', auth, kidsController.getKidsHome);
router.post('/kids/rewards', auth, kidsController.createReward);
router.post('/kids/tasks/:taskId/approve', auth, kidsController.approveKidTask);

router.get('/settings', auth, settingsController.getSettings);
router.patch('/settings/user', auth, settingsController.updateUserSettings);
router.patch('/settings/family', auth, settingsController.updateFamilySettings);
router.get('/export', auth, settingsController.exportData);
router.get('/widget', auth, settingsController.widgetData);

// Phase 3
router.post('/ai/plan', auth, aiController.generatePlan);
router.post('/ai/plan/:id/apply', auth, aiController.applyPlan);
router.get('/ai/meals', auth, aiController.listMeals);

router.get('/calendar/sync', auth, syncController.getConnection);
router.post('/calendar/sync/google', auth, syncController.connectGoogle);
router.post('/calendar/sync/disconnect', auth, syncController.disconnect);
router.get('/calendar/export.ics', auth, syncController.exportIcs);
router.post('/calendar/import.ics', auth, syncController.importIcs);

router.post('/media/voice-note', auth, upload.single('audio'), mediaController.createVoiceNote);
router.post('/media/photo-task', auth, upload.single('photo'), mediaController.photoToTask);

module.exports = router;
