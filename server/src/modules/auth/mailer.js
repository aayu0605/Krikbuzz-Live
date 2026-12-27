import nodemailer from 'nodemailer';

export function createPasswordResetMailer({
  smtpUser,
  smtpAppPassword,
  appBaseUrl,
}) {
  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: {
      user: smtpUser,
      pass: smtpAppPassword?.replace(/\s/g, ''),
    },
  });

  async function sendPasswordResetEmail({ email, name, token }) {
    const resetUrl = new URL('/reset-password', appBaseUrl);
    resetUrl.searchParams.set('token', token);

    await transporter.sendMail({
      from: `"Krikbuzz Live" <${smtpUser}>`,
      to: email,
      subject: 'Reset your Krikbuzz Live password',
      text: `Hi ${name || 'there'},\n\nUse this link to reset your password:\n${resetUrl.toString()}\n\nThis link expires in 30 minutes. If you did not request this, ignore this email.`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto">
          <h2>Krikbuzz Live</h2>
          <p>Hi ${escapeHtml(name || 'there')},</p>
          <p>We received a request to reset your password.</p>
          <p>
            <a href="${escapeHtml(resetUrl.toString())}"
               style="background:#2563eb;color:white;padding:12px 20px;text-decoration:none;border-radius:6px">
              Reset Password
            </a>
          </p>
          <p>This link expires in 30 minutes.</p>
          <p>If you did not request this, you can ignore this email.</p>
        </div>
      `,
    });
  }

  return { sendPasswordResetEmail };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}
