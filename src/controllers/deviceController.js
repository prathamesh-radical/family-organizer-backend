const pool = require('../config/db');

exports.register = async (req, res) => {
  try {
    const {
      token,
      platform = 'android',
      provider = 'local',
      device_id = null,
    } = req.body || {};

    if (!token || typeof token !== 'string' || token.length < 8) {
      return res.status(400).json({ success: false, message: 'Valid device token is required' });
    }

    const safeProvider = ['local', 'expo', 'fcm'].includes(provider) ? provider : 'local';
    const safePlatform = ['android', 'ios', 'web'].includes(platform) ? platform : 'android';

    await pool.query(
      `INSERT INTO device_tokens (user_id, token, platform, provider, device_id)
       VALUES (:userId, :token, :platform, :provider, :deviceId)
       ON DUPLICATE KEY UPDATE
         user_id = VALUES(user_id),
         platform = VALUES(platform),
         provider = VALUES(provider),
         device_id = VALUES(device_id),
         updated_at = CURRENT_TIMESTAMP`,
      {
        userId: req.user.id,
        token: token.trim(),
        platform: safePlatform,
        provider: safeProvider,
        deviceId: device_id,
      }
    );

    return res.json({ success: true, message: 'Device registered' });
  } catch (error) {
    console.error('device register error:', error);
    return res.status(500).json({ success: false, message: 'Failed to register device' });
  }
};

exports.unregister = async (req, res) => {
  try {
    const token = req.body?.token;
    if (!token) {
      return res.status(400).json({ success: false, message: 'token is required' });
    }

    await pool.query(
      `DELETE FROM device_tokens WHERE user_id = :userId AND token = :token`,
      { userId: req.user.id, token }
    );

    return res.json({ success: true, message: 'Device unregistered' });
  } catch (error) {
    console.error('device unregister error:', error);
    return res.status(500).json({ success: false, message: 'Failed to unregister device' });
  }
};
