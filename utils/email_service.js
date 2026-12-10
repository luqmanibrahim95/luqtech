function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
}

function getEmailConfig() {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const appBaseUrl = (process.env.APP_BASE_URL || '').replace(/\/$/, '');

  if (!apiKey || !from || !appBaseUrl) {
    throw new Error('Email service belum dikonfigurasi. Sila tetapkan RESEND_API_KEY, EMAIL_FROM dan APP_BASE_URL.');
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(appBaseUrl);
  } catch {
    throw new Error('APP_BASE_URL bukan URL yang sah.');
  }

  if (process.env.NODE_ENV === 'production' && parsedUrl.protocol !== 'https:') {
    throw new Error('APP_BASE_URL production mesti menggunakan HTTPS.');
  }

  return { apiKey, from, appBaseUrl };
}

async function sendEmail({ to, subject, html }) {
  const { apiKey, from } = getEmailConfig();
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ from, to: [to], subject, html })
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result.message || result.error || `Email provider returned HTTP ${response.status}`;
    throw new Error(message);
  }
  return result;
}

function buildActionEmail({ title, greeting, message, actionLabel, actionUrl, expiryText }) {
  return `<!doctype html><html><body style="margin:0;background:#f4f6fa;font-family:Arial,sans-serif;color:#172033;padding:28px 12px;">
  <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e5e9f0;border-radius:14px;padding:32px;">
    <div style="font-weight:700;letter-spacing:1px;color:#172033;font-size:19px;">LUQTECH MANAGEMENT</div>
    <h2 style="margin:28px 0 12px;font-size:23px;">${escapeHtml(title)}</h2>
    <p style="line-height:1.6;">Hi ${escapeHtml(greeting)},</p>
    <p style="line-height:1.6;">${escapeHtml(message)}</p>
    <p style="margin:28px 0;"><a href="${escapeHtml(actionUrl)}" style="display:inline-block;background:#d4af37;color:#102033;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:8px;">${escapeHtml(actionLabel)}</a></p>
    <p style="font-size:13px;color:#657086;line-height:1.6;">${escapeHtml(expiryText)} If you did not request this, you can safely ignore this email.</p>
    <hr style="border:0;border-top:1px solid #e8ebf0;margin:26px 0;">
    <p style="font-size:12px;color:#8791a3;">Automated message from LuqTech Management. Please do not reply.</p>
  </div></body></html>`;
}

async function sendVerificationEmail(user, token) {
  const { appBaseUrl } = getEmailConfig();
  const url = `${appBaseUrl}/verify-email.html?token=${encodeURIComponent(token)}`;
  return sendEmail({
    to: user.email,
    subject: 'Verify your LuqTech Management account',
    html: buildActionEmail({
      title: 'Verify your email address',
      greeting: `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'there',
      message: 'Thank you for registering with LuqTech Management. Verify your email address to activate access to your account.',
      actionLabel: 'Verify Email Address',
      actionUrl: url,
      expiryText: 'This verification link expires in 24 hours.'
    })
  });
}

async function sendPasswordResetEmail(user, token) {
  const { appBaseUrl } = getEmailConfig();
  const url = `${appBaseUrl}/reset-password.html?token=${encodeURIComponent(token)}`;
  return sendEmail({
    to: user.email,
    subject: 'Reset your LuqTech Management password',
    html: buildActionEmail({
      title: 'Reset your password',
      greeting: `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'there',
      message: 'We received a request to reset the password for your LuqTech Management account.',
      actionLabel: 'Reset Password',
      actionUrl: url,
      expiryText: 'This password reset link expires in 30 minutes.'
    })
  });
}

module.exports = { sendVerificationEmail, sendPasswordResetEmail };
