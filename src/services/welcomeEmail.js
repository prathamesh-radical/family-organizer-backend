const nodemailer = require('nodemailer');

const BREVO_EMAIL_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const BREVO_SMTP_HOST = process.env.BREVO_SMTP_HOST || 'smtp-relay.brevo.com';
const BREVO_SMTP_PORT = Number(process.env.BREVO_SMTP_PORT || 587);

function getEmailConfiguration() {
  const apiKey =
    process.env.BREVO_API_KEY?.trim() ||
    process.env.API_KEY?.trim();
  const smtpKey = process.env.SMTP_KEY?.trim();
  const senderEmail = process.env.BREVO_SENDER_EMAIL?.trim();

  return {apiKey, smtpKey, senderEmail};
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function getApiKey() {
  const {apiKey} = getEmailConfiguration();

  if (apiKey) {
    return apiKey;
  }

  const mcpKey = process.env.MCP_KEY?.trim();
  if (!mcpKey) {
    return '';
  }

  try {
    const payload = JSON.parse(Buffer.from(mcpKey, 'base64').toString('utf8'));
    return String(payload.api_key || payload.API_KEY || '').trim();
  } catch (error) {
    console.log('Could not decode MCP_KEY:', error.message);
    return '';
  }
}

async function getBrevoErrorDetails(response) {
  try {
    const body = await response.json();
    const code = typeof body?.code === 'string' ? body.code : '';
    const message = typeof body?.message === 'string' ? body.message : '';
    return [code, message].filter(Boolean).join(': ');
  } catch (error) {
    console.log('Could not read Brevo error details:', error);
    return '';
  }
}

async function sendWithBrevoApi(message, apiKey) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(BREVO_EMAIL_ENDPOINT, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'api-key': apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify(message),
      signal: controller.signal,
    });

    if (!response.ok) {
      const providerError = await getBrevoErrorDetails(response);
      throw new Error(
        `Brevo API rejected the request with HTTP ${response.status}${providerError ? `: ${providerError}` : ''}`
      );
    }

    return 'Brevo API';
  } finally {
    clearTimeout(timeout);
  }
}

async function sendWithBrevoSmtp(message) {
  const smtpKey = process.env.SMTP_KEY?.trim();
  const smtpLogin =
    process.env.BREVO_SMTP_LOGIN?.trim() ||
    process.env.BREVO_SENDER_EMAIL?.trim();

  if (!smtpKey) {
    throw new Error('SMTP_KEY is not configured');
  }

  const transporter = nodemailer.createTransport({
    host: BREVO_SMTP_HOST,
    port: BREVO_SMTP_PORT,
    secure: BREVO_SMTP_PORT === 465,
    auth: {
      user: smtpLogin,
      pass: smtpKey,
    },
  });

  await transporter.sendMail({
    from: {
      name: message.sender.name,
      address: message.sender.email,
    },
    to: message.to[0]?.name
      ? `"${message.to[0].name}" <${message.to[0].email}>`
      : message.to[0].email,
    subject: message.subject,
    html: message.htmlContent,
    text: message.textContent,
  });

  return 'Brevo SMTP';
}

async function sendWelcomeEmail(user) {
  const apiKey = getApiKey();
  const {smtpKey, senderEmail} = getEmailConfiguration();

  if (!senderEmail || (!apiKey && !smtpKey)) {
    console.error(
      `Brevo welcome email is not configured. Missing: ${[
        !senderEmail && 'BREVO_SENDER_EMAIL',
        !apiKey && 'API_KEY/MCP_KEY',
        !smtpKey && 'SMTP_KEY',
      ].filter(Boolean).join(', ')}.`
    );
    return;
  }

  if (!user?.email) {
    console.error('Cannot send a welcome email without a recipient email.');
    return;
  }

  const greeting = String(user.name || '').trim().split(/\s+/)[0] || 'there';
  const senderName = process.env.BREVO_SENDER_NAME || 'Famly';

  const message = {
    sender: {
      email: senderEmail,
      name: senderName,
    },
    to: [{
      email: user.email,
      ...(user.name ? { name: user.name } : {}),
    }],
    subject: 'Welcome to Famly Organizer!',
    htmlContent: `<html><body><p>Hello ${escapeHtml(greeting)},</p><p>Welcome to <strong>Famly Organizer!</strong></p><p>We're excited to have you on board. Your account has been successfully created, and your journey towards better family organization starts here.</p><p>With Famly Organizer, you can easily manage your family members, important events, daily activities, tasks, expenses, shared responsibilities, and other important family information — all in one place.</p><p>Keep your family organized, stay connected, manage everyday responsibilities, and never miss the important moments that matter most.</p><p><strong>Let's make organizing family life simpler and easier than ever!</strong></p><p>Best Regards,<br><strong>Team Famly Organizer</strong></p></body></html>`,
    textContent: `Hello ${greeting},\n\nWelcome to Famly Organizer!\n\nWe're excited to have you on board. Your account has been successfully created, and your journey towards better family organization starts here.\n\nWith Famly Organizer, you can easily manage your family members, important events, daily activities, tasks, expenses, shared responsibilities, and other important family information — all in one place.\n\nKeep your family organized, stay connected, manage everyday responsibilities, and never miss the important moments that matter most.\n\nLet's make organizing family life simpler and easier than ever!\n\nBest Regards,\nTeam Famly Organizer`
  };

  try {
    let provider;

    if (apiKey) {
      try {
        provider = await sendWithBrevoApi(message, apiKey);
      } catch (apiError) {
        console.log('Brevo API delivery failed; trying SMTP:', apiError.message);
        provider = await sendWithBrevoSmtp(message);
      }
    } else {
      provider = await sendWithBrevoSmtp(message);
    }

    console.info(`Welcome email accepted by ${provider}.`);
  } catch (error) {
    console.log('Could not send the welcome email:', error);
  }
}

async function sendPasswordResetEmail(user, otp) {
  const apiKey = getApiKey();
  const {smtpKey, senderEmail} = getEmailConfiguration();

  if (!senderEmail || (!apiKey && !smtpKey)) {
    throw new Error('Brevo password-reset email is not configured');
  }

  const firstName = String(user.name || '').trim().split(/\s+/)[0] || 'there';
  const appName = 'Famly Organizer';
  const senderName = process.env.BREVO_SENDER_NAME || appName;
  const message = {
    sender: {
      email: senderEmail,
      name: senderName,
    },
    to: [{
      email: user.email,
      ...(user.name ? {name: user.name} : {}),
    }],
    subject: `Your ${appName} password reset code`,
    htmlContent: `<html><body><p>Hello ${escapeHtml(firstName)},</p><p>We received a request to reset the password for your <strong>${appName}</strong> account.</p><p>To proceed with resetting your password, please use the verification code below:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px;text-align:center">${otp}</p><p>This code is valid for <strong>10 minutes</strong>. Enter this code in the app to verify your identity and create a new password.</p><p><strong>Security Reminder:</strong></p><ul><li>Never share this verification code with anyone.</li><li>If you didn't request a password reset, please ignore this email. Your current password will remain unchanged.</li></ul><p>Thank you for using ${appName}!</p><p>Best regards,<br><strong>The ${appName} Team</strong></p></body></html>`,
    textContent: `Hello ${firstName},\n\nWe received a request to reset the password for your ${appName} account.\n\nTo proceed with resetting your password, please use the verification code below:\n\n${otp}\n\nThis code is valid for 10 minutes. Enter this code in the app to verify your identity and create a new password.\n\nSecurity Reminder:\n\n- Never share this verification code with anyone.\n- If you didn't request a password reset, please ignore this email. Your current password will remain unchanged.\n\nThank you for using ${appName}!\n\nBest regards,\nThe ${appName} Team`,
  };

  try {
    const provider = apiKey
      ? await sendWithBrevoApi(message, apiKey).catch(async (apiError) => {
          console.log('Brevo API delivery failed; trying SMTP:', apiError.message);
          return sendWithBrevoSmtp(message);
        })
      : await sendWithBrevoSmtp(message);

    console.info(`Password-reset email accepted by ${provider}.`);
  } catch (error) {
    console.error('Could not send the password-reset email:', error);
    throw error;
  }
}

async function sendEmailVerificationEmail(user, otp) {
  const apiKey = getApiKey();
  const {smtpKey, senderEmail} = getEmailConfiguration();

  if (!senderEmail || (!apiKey && !smtpKey)) {
    throw new Error('Brevo email-verification service is not configured');
  }

  const firstName = String(user.name || '').trim().split(/\s+/)[0] || 'there';
  const appName = 'Famly Organizer';
  const senderName = process.env.BREVO_SENDER_NAME || appName;
  const message = {
    sender: {
      email: senderEmail,
      name: senderName,
    },
    to: [{
      email: user.email,
      ...(user.name ? {name: user.name} : {}),
    }],
    subject: `Verify your ${appName} email address`,
    htmlContent: `<html><body><p>Hello ${escapeHtml(firstName)},</p><p>We received a request to verify your email address for your <strong>${appName}</strong> account.</p><p>Please use the verification code below to confirm your email address:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px;text-align:center">${otp}</p><p>This code is valid for <strong>10 minutes</strong>. Enter this code in the app to complete your email verification.</p><p><strong>Security Reminder:</strong></p><ul><li>Do not share this verification code with anyone.</li><li>If you didn't request this verification, you can safely ignore this email.</li></ul><p>Thank you!</p><p>Best regards,<br><strong>The ${appName} Team</strong></p></body></html>`,
    textContent: `Hello ${firstName},\n\nWe received a request to verify your email address for your ${appName} account.\n\nPlease use the verification code below to confirm your email address:\n\n${otp}\n\nThis code is valid for 10 minutes. Enter this code in the app to complete your email verification.\n\nSecurity Reminder:\n\n- Do not share this verification code with anyone.\n- If you didn't request this verification, you can safely ignore this email.\n\nThank you!\n\nBest regards,\nThe ${appName} Team`,
  };

  try {
    const provider = apiKey
      ? await sendWithBrevoApi(message, apiKey).catch(async (apiError) => {
          console.log('Brevo API delivery failed; trying SMTP:', apiError.message);
          return sendWithBrevoSmtp(message);
        })
      : await sendWithBrevoSmtp(message);

    console.info(`Email-verification code accepted by ${provider}.`);
  } catch (error) {
    console.error('Could not send the email-verification code:', error);
    throw error;
  }
}

module.exports = {
  sendWelcomeEmail,
  sendPasswordResetEmail,
  sendEmailVerificationEmail,
};
