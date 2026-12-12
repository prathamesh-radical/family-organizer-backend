const pool = require('../config/db');

async function getTokensForUser(userId) {
  const [rows] = await pool.query(
    `SELECT token, provider, platform FROM device_tokens WHERE user_id = :userId`,
    { userId }
  );
  return rows;
}

async function sendExpoPush(messages) {
  if (!messages.length) return;
  try {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-Encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
    });
    if (!response.ok) {
      const text = await response.text();
      console.warn('Expo push failed:', response.status, text.slice(0, 200));
    }
  } catch (error) {
    console.warn('Expo push error:', error.message);
  }
}

/**
 * Deliver a push for a stored in-app notification.
 * Expo / FCM providers get an immediate remote push.
 * `local` tokens rely on the mobile app polling /notifications/poll.
 */
async function deliverPush(userId, payload) {
  if (!userId) return;

  const tokens = await getTokensForUser(userId);
  if (!tokens.length) return;

  const data = {
    type: String(payload.type || ''),
    relatedId: payload.relatedId != null ? String(payload.relatedId) : '',
    notificationId: payload.notificationId != null ? String(payload.notificationId) : '',
    familyId: payload.familyId != null ? String(payload.familyId) : '',
  };

  const expoMessages = [];
  for (const row of tokens) {
    if (row.provider === 'expo' || String(row.token).startsWith('ExponentPushToken')) {
      expoMessages.push({
        to: row.token,
        sound: 'default',
        title: payload.title,
        body: payload.body,
        data,
        priority: 'high',
        channelId: 'famly_activity',
      });
    }
    // FCM remote send needs google credentials — skipped until configured.
  }

  if (expoMessages.length) {
    await sendExpoPush(expoMessages);
  }
}

module.exports = {
  deliverPush,
  getTokensForUser,
};
