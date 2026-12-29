const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('fs');
const { OAuth2Client } = require('google-auth-library');
const pool = require('../config/db');
const { avatarColor } = require('../utils/helpers');
const {
  sendWelcomeEmail,
  sendPasswordResetEmail,
  sendEmailVerificationEmail,
} = require('../services/welcomeEmail');
const {
  hashFile,
  removeUnreferencedAvatarFile,
} = require('../services/avatarStorage');

const OTP_MAX_ATTEMPTS = 5;
const googleClient = new OAuth2Client(process.env.GOOGLE_WEB_CLIENT_ID);

function hashValue(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function generateOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

function generateResetToken() {
  return crypto.randomBytes(32).toString('hex');
}

function generateVerificationToken() {
  return crypto.randomBytes(32).toString('hex');
}

function signToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, name: user.name },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatar_color: user.avatar_color,
    avatar_emoji: user.avatar_emoji,
    avatar_url: user.avatar_url || null,
    avatar_restore_available: Boolean(user.avatar_restore_available),
    birth_year: user.birth_year,
    active_family_id: user.active_family_id,
    language: user.language || 'en',
    theme: user.theme || 'system',
    timezone: user.timezone || 'Asia/Kolkata',
  };
}

function publicUrl(filename) {
  return `/uploads/${filename}`;
}

exports.register = async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      emailVerificationToken,
      avatar_emoji = null,
      birth_year = null,
    } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: 'Name, email and password are required' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const verificationToken = String(emailVerificationToken || '').trim();

    if (!verificationToken) {
      return res.status(403).json({
        success: false,
        message: 'Please verify your email before registering',
      });
    }

    const [verificationRows] = await pool.query(
      `SELECT id
       FROM email_verification_otps
       WHERE email = :email
         AND verification_token_hash = :tokenHash
         AND verified_at IS NOT NULL
         AND expires_at > UTC_TIMESTAMP()`,
      {
        email: normalizedEmail,
        tokenHash: hashValue(verificationToken),
      }
    );
    if (!verificationRows.length) {
      return res.status(403).json({
        success: false,
        message: 'Email verification has expired. Please verify your email again',
      });
    }

    await pool.query(
      'DELETE FROM email_verification_otps WHERE id = :id',
      { id: verificationRows[0].id }
    );

    const {
      findPlaceholderByEmail,
      claimPlaceholderUser,
    } = require('../services/memberClaim');

    // If a parent already added this email as a placeholder, claim that user id
    // so previously assigned tasks stay attached.
    const placeholder = await findPlaceholderByEmail(normalizedEmail);
    if (placeholder) {
      const claimed = await claimPlaceholderUser(placeholder, { name, password });
      if (avatar_emoji || birth_year) {
        await pool.query(
          `UPDATE users SET
             avatar_emoji = COALESCE(:emoji, avatar_emoji),
             birth_year = COALESCE(:birthYear, birth_year)
           WHERE id = :id`,
          { id: claimed.id, emoji: avatar_emoji, birthYear: birth_year }
        );
      }
      const [fresh] = await pool.query(
        `SELECT id, name, email, avatar_color, avatar_emoji,
                CASE WHEN avatar_expires_at IS NULL OR avatar_expires_at > UTC_TIMESTAMP() THEN avatar_url ELSE NULL END AS avatar_url,
                avatar_sha256 IS NOT NULL AS avatar_restore_available,
                birth_year, active_family_id, language, theme, timezone
         FROM users WHERE id = :id`,
        { id: claimed.id }
      );
      sendWelcomeEmail(fresh[0]).catch((error) => {
        console.error('Could not send welcome email:', error);
      });
      return res.status(201).json({
        success: true,
        data: {
          user: publicUser(fresh[0]),
          token: signToken(fresh[0]),
          claimed_placeholder: true,
        },
      });
    }

    const [existing] = await pool.query('SELECT id, is_placeholder FROM users WHERE email = :email', {
      email: normalizedEmail,
    });
    if (existing.length) {
      return res.status(409).json({ success: false, message: 'Email already registered' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const color = avatarColor(normalizedEmail);
    const [result] = await pool.query(
      `INSERT INTO users (name, email, password_hash, avatar_color, avatar_emoji, birth_year, is_placeholder)
       VALUES (:name, :email, :passwordHash, :color, :emoji, :birthYear, 0)`,
      {
        name,
        email: normalizedEmail,
        passwordHash,
        color,
        emoji: avatar_emoji,
        birthYear: birth_year,
      }
    );

    const user = {
      id: result.insertId,
      name,
      email: normalizedEmail,
      avatar_color: color,
      avatar_emoji,
      birth_year,
      active_family_id: null,
    };

    sendWelcomeEmail(user).catch((error) => {
      console.error('Could not send welcome email:', error);
    });

    return res.status(201).json({ success: true, data: { user: publicUser(user), token: signToken(user) } });
  } catch (error) {
    console.error('register error:', error);
    return res.status(500).json({ success: false, message: 'Registration failed' });
  }
};

exports.googleSignIn = async (req, res) => {
  try {
    const idToken = String(req.body.idToken || '').trim();
    if (!idToken) {
      return res.status(400).json({ success: false, message: 'Google ID token is required' });
    }
    if (!process.env.GOOGLE_WEB_CLIENT_ID) {
      return res.status(500).json({ success: false, message: 'Google sign-in is not configured' });
    }

    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_WEB_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload || !payload.email || payload.email_verified !== true) {
      return res.status(401).json({ success: false, message: 'Invalid Google account' });
    }

    const email = String(payload.email).trim().toLowerCase();
    const name = String(payload.name || email.split('@')[0]).trim();
    const avatarUrl = String(payload.picture || '').trim() || null;
    const [existing] = await pool.query(
      'SELECT id, is_placeholder FROM users WHERE email = :email',
      { email }
    );

    let user;
    let claimedPlaceholder = false;
    if (existing.length && existing[0].is_placeholder) {
      const randomPassword = crypto.randomBytes(32).toString('hex');
      const { claimPlaceholderUser } = require('../services/memberClaim');
      user = await claimPlaceholderUser(existing[0], { name, password: randomPassword });
      if (avatarUrl) {
        await pool.query(
          'UPDATE users SET avatar_url = :avatarUrl, avatar_expires_at = NULL WHERE id = :id',
          { avatarUrl, id: user.id }
        );
        user.avatar_url = avatarUrl;
      }
      claimedPlaceholder = true;
    } else if (existing.length) {
      if (avatarUrl) {
        await pool.query(
          'UPDATE users SET avatar_url = :avatarUrl, avatar_expires_at = NULL WHERE id = :id',
          { avatarUrl, id: existing[0].id }
        );
      }
      const [rows] = await pool.query(
        `SELECT id, name, email, avatar_color, avatar_emoji,
                CASE WHEN avatar_expires_at IS NULL OR avatar_expires_at > UTC_TIMESTAMP() THEN avatar_url ELSE NULL END AS avatar_url,
                avatar_sha256 IS NOT NULL AS avatar_restore_available,
                birth_year, active_family_id, language, theme, timezone, is_placeholder
         FROM users WHERE id = :id`,
        { id: existing[0].id }
      );
      user = rows[0];
    } else {
      const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
      const color = avatarColor(email);
      const [result] = await pool.query(
        `INSERT INTO users (name, email, password_hash, avatar_color, avatar_url, is_placeholder)
         VALUES (:name, :email, :passwordHash, :color, :avatarUrl, 0)`,
        { name, email, passwordHash, color, avatarUrl }
      );
      user = {
        id: result.insertId,
        name,
        email,
        avatar_color: color,
        avatar_emoji: null,
        avatar_url: avatarUrl,
        birth_year: null,
        active_family_id: null,
      };
      sendWelcomeEmail(user).catch((error) => {
        console.error('Could not send welcome email:', error);
      });
    }

    return res.json({
      success: true,
      data: {
        user: publicUser(user),
        token: signToken(user),
        claimed_placeholder: claimedPlaceholder,
      },
    });
  } catch (error) {
    console.error('google sign-in error:', error);
    const message = error && error.message ? error.message : '';
    if (/Wrong recipient|audience|Token used too early|expired/i.test(message)) {
      return res.status(401).json({ success: false, message: 'Google sign-in token is invalid or expired' });
    }
    return res.status(500).json({ success: false, message: 'Google sign-in failed' });
  }
};

exports.requestEmailVerification = async (req, res) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();
    const name = String(req.body.name || '').trim();

    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address' });
    }

    const [existing] = await pool.query(
      'SELECT id FROM users WHERE email = :email',
      { email: normalizedEmail }
    );

    const otp = generateOtp();
    await pool.query(
      `INSERT INTO email_verification_otps
         (email, otp_hash, expires_at, attempts, verified_at, verification_token_hash)
       VALUES (:email, :otpHash, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE), 0, NULL, NULL)
       ON DUPLICATE KEY UPDATE
         otp_hash = VALUES(otp_hash),
         verification_token_hash = NULL,
         expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE),
         verified_at = NULL,
         attempts = 0`,
      {
        email: normalizedEmail,
        otpHash: hashValue(otp),
      }
    );

    try {
      await sendEmailVerificationEmail({ name, email: normalizedEmail }, otp);
    } catch (error) {
      await pool.query('DELETE FROM email_verification_otps WHERE email = :email', {
        email: normalizedEmail,
      });
      throw error;
    }

    return res.json({
      success: true,
      data: { message: 'Verification code sent' },
    });
  } catch (error) {
    console.error('requestEmailVerification error:', error);
    return res.status(500).json({ success: false, message: 'Could not send verification code' });
  }
};

exports.verifyRegistrationEmail = async (req, res) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();
    const otp = String(req.body.otp || '').trim();

    if (!normalizedEmail || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        success: false,
        message: 'A valid email and 6-digit code are required',
      });
    }

    const [records] = await pool.query(
      `SELECT id, otp_hash, attempts, verified_at
       FROM email_verification_otps
       WHERE email = :email
         AND expires_at > UTC_TIMESTAMP()`,
      { email: normalizedEmail }
    );
    const record = records[0];

    if (!record || record.verified_at || record.attempts >= OTP_MAX_ATTEMPTS) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired verification code',
      });
    }

    if (record.otp_hash !== hashValue(otp)) {
      await pool.query(
        'UPDATE email_verification_otps SET attempts = attempts + 1 WHERE id = :id',
        { id: record.id }
      );
      return res.status(400).json({ success: false, message: 'Invalid verification code' });
    }

    const verificationToken = generateVerificationToken();
    await pool.query(
      `UPDATE email_verification_otps
       SET verification_token_hash = :tokenHash,
           verified_at = CURRENT_TIMESTAMP,
           attempts = 0
       WHERE id = :id`,
      {
        id: record.id,
        tokenHash: hashValue(verificationToken),
      }
    );

    return res.json({
      success: true,
      data: { emailVerificationToken: verificationToken },
    });
  } catch (error) {
    console.error('verifyRegistrationEmail error:', error);
    return res.status(500).json({ success: false, message: 'Could not verify email' });
  }
};

exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password are required' });
    }

    const [rows] = await pool.query(
      `SELECT id, name, email, password_hash, avatar_color, avatar_emoji,
              CASE WHEN avatar_expires_at IS NULL OR avatar_expires_at > UTC_TIMESTAMP() THEN avatar_url ELSE NULL END AS avatar_url,
              avatar_sha256 IS NOT NULL AS avatar_restore_available,
              birth_year, active_family_id, language, theme, timezone, is_placeholder
       FROM users WHERE email = :email`,
      { email: String(email).trim().toLowerCase() }
    );

    if (!rows.length) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    const user = rows[0];
    if (user.is_placeholder) {
      return res.status(403).json({
        success: false,
        message: 'This is a family placeholder. Create a real account with this email to claim it.',
      });
    }
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    return res.json({ success: true, data: { user: publicUser(user), token: signToken(user) } });
  } catch (error) {
    console.error('login error:', error);
    return res.status(500).json({ success: false, message: 'Login failed' });
  }
};

exports.changePassword = async (req, res) => {
  try {
    const password = String(req.body.password || '');
    const confirmPassword = String(req.body.confirmPassword || '');

    if (!password || !confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password and confirmation are required',
      });
    }
    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 8 characters',
      });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Passwords do not match',
      });
    }

    const [users] = await pool.query(
      'SELECT id, password_hash FROM users WHERE id = :id AND is_placeholder = 0',
      { id: req.user.id }
    );
    if (!users.length) {
      return res.status(404).json({ success: false, message: 'Account not found' });
    }

    const isSamePassword = await bcrypt.compare(password, users[0].password_hash);
    if (isSamePassword) {
      return res.status(400).json({
        success: false,
        message: 'New password must be different from the current password',
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    await pool.query(
      'UPDATE users SET password_hash = :passwordHash WHERE id = :id',
      { passwordHash, id: req.user.id }
    );

    return res.json({
      success: true,
      data: { message: 'Password updated successfully' },
    });
  } catch (error) {
    console.error('changePassword error:', error);
    return res.status(500).json({ success: false, message: 'Could not update password' });
  }
};

exports.requestPasswordReset = async (req, res) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();
    if (!normalizedEmail) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    const [users] = await pool.query(
      'SELECT id, name, email FROM users WHERE email = :email',
      { email: normalizedEmail }
    );

    if (!users.length) {
      return res.status(404).json({ success: false, message: 'No account found with this email' });
    }

    const otp = generateOtp();
    await pool.query(
      `INSERT INTO password_reset_otps
         (user_id, otp_hash, expires_at, attempts, verified_at, reset_token_hash)
       VALUES (:userId, :otpHash, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE), 0, NULL, NULL)
       ON DUPLICATE KEY UPDATE
         otp_hash = VALUES(otp_hash),
         reset_token_hash = NULL,
         expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE),
         verified_at = NULL,
         attempts = 0`,
      {
        userId: users[0].id,
        otpHash: hashValue(otp),
      }
    );

    try {
      await sendPasswordResetEmail(users[0], otp);
    } catch (error) {
      await pool.query('DELETE FROM password_reset_otps WHERE user_id = :userId', {
        userId: users[0].id,
      });
      throw error;
    }

    return res.json({
      success: true,
      data: { message: 'Verification code sent' },
    });
  } catch (error) {
    console.error('requestPasswordReset error:', error);
    return res.status(500).json({ success: false, message: 'Could not send verification code' });
  }
};

exports.verifyPasswordResetOtp = async (req, res) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();
    const otp = String(req.body.otp || '').trim();

    if (!normalizedEmail || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ success: false, message: 'A valid email and 6-digit code are required' });
    }

    const [users] = await pool.query(
      `SELECT u.id
       FROM users u
       JOIN password_reset_otps r ON r.user_id = u.id
       WHERE u.email = :email`,
      { email: normalizedEmail }
    );
    if (!users.length) {
      return res.status(400).json({ success: false, message: 'Invalid or expired verification code' });
    }

    const [records] = await pool.query(
      `SELECT otp_hash, attempts, verified_at
       FROM password_reset_otps
       WHERE user_id = :userId
         AND expires_at > UTC_TIMESTAMP()`,
      { userId: users[0].id }
    );
    const record = records[0];

    if (
      !record ||
      record.verified_at ||
      record.attempts >= OTP_MAX_ATTEMPTS
    ) {
      return res.status(400).json({ success: false, message: 'Invalid or expired verification code' });
    }

    if (record.otp_hash !== hashValue(otp)) {
      await pool.query(
        'UPDATE password_reset_otps SET attempts = attempts + 1 WHERE user_id = :userId',
        { userId: users[0].id }
      );
      return res.status(400).json({ success: false, message: 'Invalid verification code' });
    }

    const resetToken = generateResetToken();
    await pool.query(
      `UPDATE password_reset_otps
       SET reset_token_hash = :resetTokenHash,
           verified_at = CURRENT_TIMESTAMP,
           attempts = 0
       WHERE user_id = :userId`,
      {
        userId: users[0].id,
        resetTokenHash: hashValue(resetToken),
      }
    );

    return res.json({
      success: true,
      data: { resetToken },
    });
  } catch (error) {
    console.error('verifyPasswordResetOtp error:', error);
    return res.status(500).json({ success: false, message: 'Could not verify code' });
  }
};

exports.resetPassword = async (req, res) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();
    const resetToken = String(req.body.resetToken || '').trim();
    const password = String(req.body.password || '');
    const confirmPassword = String(req.body.confirmPassword || '');

    if (!normalizedEmail || !resetToken || !password || password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Email, reset token and matching passwords are required',
      });
    }
    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters',
      });
    }

    const [users] = await pool.query(
      `SELECT u.id
       FROM users u
       JOIN password_reset_otps r ON r.user_id = u.id
       WHERE u.email = :email
         AND r.reset_token_hash = :resetTokenHash
         AND r.verified_at IS NOT NULL
         AND r.expires_at > CURRENT_TIMESTAMP`,
      {
        email: normalizedEmail,
        resetTokenHash: hashValue(resetToken),
      }
    );
    if (!users.length) {
      return res.status(400).json({ success: false, message: 'Invalid or expired reset session' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    await pool.query(
      'UPDATE users SET password_hash = :passwordHash WHERE id = :userId',
      { passwordHash, userId: users[0].id }
    );
    await pool.query('DELETE FROM password_reset_otps WHERE user_id = :userId', {
      userId: users[0].id,
    });

    return res.json({
      success: true,
      data: { message: 'Password reset successfully' },
    });
  } catch (error) {
    console.error('resetPassword error:', error);
    return res.status(500).json({ success: false, message: 'Could not reset password' });
  }
};

exports.me = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, name, email, avatar_color, avatar_emoji,
              CASE WHEN avatar_expires_at IS NULL OR avatar_expires_at > UTC_TIMESTAMP() THEN avatar_url ELSE NULL END AS avatar_url,
              avatar_sha256 IS NOT NULL AS avatar_restore_available,
              birth_year, active_family_id, language, theme, timezone, created_at
       FROM users WHERE id = :id`,
      { id: req.user.id }
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    return res.json({ success: true, data: publicUser(rows[0]) });
  } catch (error) {
    console.error('me error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch profile' });
  }
};

exports.updateProfile = async (req, res) => {
  try {
    const { name, email, avatar_color, avatar_emoji, birth_year, language, theme, timezone } = req.body;

    if (email) {
      const [existing] = await pool.query(
        'SELECT id FROM users WHERE email = :email AND id <> :id',
        { email, id: req.user.id }
      );
      if (existing.length) {
        return res.status(409).json({ success: false, message: 'Email already in use' });
      }
    }

    await pool.query(
      `UPDATE users SET
         name = COALESCE(:name, name),
         email = COALESCE(:email, email),
         avatar_color = COALESCE(:avatarColor, avatar_color),
         avatar_emoji = COALESCE(:avatarEmoji, avatar_emoji),
         birth_year = COALESCE(:birthYear, birth_year),
         language = COALESCE(:language, language),
         theme = COALESCE(:theme, theme),
         timezone = COALESCE(:timezone, timezone)
       WHERE id = :id`,
      {
        id: req.user.id,
        name: name || null,
        email: email || null,
        avatarColor: avatar_color || null,
        avatarEmoji: avatar_emoji || null,
        birthYear: birth_year || null,
        language: language || null,
        theme: theme || null,
        timezone: timezone || null,
      }
    );
    return exports.me(req, res);
  } catch (error) {
    console.error('updateProfile error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update profile' });
  }
};

exports.uploadAvatar = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Profile photo required' });
    }
    if (!req.file.mimetype || !req.file.mimetype.startsWith('image/')) {
      await fs.promises.unlink(req.file.path);
      return res.status(400).json({ success: false, message: 'An image file is required' });
    }

    const fileUrl = publicUrl(req.file.filename);
    const [users] = await pool.query('SELECT avatar_url FROM users WHERE id = :id', {
      id: req.user.id,
    });
    if (!users.length) {
      await fs.promises.unlink(req.file.path);
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const oldUrl = users[0].avatar_url;
    try {
      await pool.query(
        `UPDATE users
         SET avatar_url = :avatarUrl,
             avatar_sha256 = :avatarHash,
             avatar_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 24 HOUR)
         WHERE id = :id`,
        {
          id: req.user.id,
          avatarUrl: fileUrl,
          avatarHash: hashFile(req.file.path),
        }
      );
    } catch (error) {
      await fs.promises.unlink(req.file.path);
      throw error;
    }

    if (oldUrl && oldUrl !== fileUrl) {
      await removeUnreferencedAvatarFile(oldUrl);
    }

    return exports.me(req, res);
  } catch (error) {
    console.error('uploadAvatar error:', error);
    return res.status(500).json({ success: false, message: 'Failed to upload profile photo' });
  }
};

exports.restoreFamilyAvatar = async (req, res) => {
  try {
    const targetUserId = Number(req.body.user_id);
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Profile photo required' });
    }
    if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
      await fs.promises.unlink(req.file.path);
      return res.status(400).json({ success: false, message: 'A valid family member is required' });
    }
    if (!req.file.mimetype || !req.file.mimetype.startsWith('image/')) {
      await fs.promises.unlink(req.file.path);
      return res.status(400).json({ success: false, message: 'An image file is required' });
    }

    const [members] = await pool.query(
      `SELECT target.avatar_url, target.avatar_sha256
       FROM family_members requester
       JOIN family_members target_membership
         ON target_membership.family_id = requester.family_id
        AND target_membership.status = 'active'
       JOIN users target ON target.id = target_membership.user_id
       WHERE requester.user_id = :requesterId
         AND requester.status = 'active'
         AND target_membership.user_id = :targetUserId`,
      { requesterId: req.user.id, targetUserId }
    );
    if (!members.length) {
      await fs.promises.unlink(req.file.path);
      return res.status(404).json({ success: false, message: 'Family member not found' });
    }
    if (!members[0].avatar_sha256) {
      await fs.promises.unlink(req.file.path);
      return res.status(409).json({ success: false, message: 'No saved profile photo is available to restore' });
    }

    if (hashFile(req.file.path) !== members[0].avatar_sha256) {
      await fs.promises.unlink(req.file.path);
      return res.status(422).json({ success: false, message: 'Saved profile photo does not match' });
    }

    const fileUrl = publicUrl(req.file.filename);
    const oldUrl = members[0].avatar_url;
    try {
      await pool.query(
        `UPDATE users
         SET avatar_url = :avatarUrl,
             avatar_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 24 HOUR)
         WHERE id = :userId AND avatar_sha256 = :avatarHash`,
        {
          userId: targetUserId,
          avatarUrl: fileUrl,
          avatarHash: members[0].avatar_sha256,
        }
      );
    } catch (error) {
      await fs.promises.unlink(req.file.path);
      throw error;
    }

    if (oldUrl && oldUrl !== fileUrl) {
      await removeUnreferencedAvatarFile(oldUrl);
    }

    return res.status(201).json({
      success: true,
      data: { user_id: targetUserId, avatar_url: fileUrl },
    });
  } catch (error) {
    console.error('restoreFamilyAvatar error:', error);
    return res.status(500).json({ success: false, message: 'Failed to restore family profile photo' });
  }
};
