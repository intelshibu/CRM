import nodemailer from 'nodemailer';

interface ResetEmailParams {
  toEmail: string;
  resetUrl: string;
}

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

function getSmtpConfig(): SmtpConfig | null {
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  if (!user || !pass) {
    return null;
  }

  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const parsedPort = Number(process.env.SMTP_PORT || '587');
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 587;
  const secureEnv = (process.env.SMTP_SECURE || '').trim().toLowerCase();
  const secure = secureEnv === 'true' || (secureEnv === '' && port === 465);
  const from = (process.env.SMTP_FROM || `Shiv Enterprise ERP <${user}>`).trim();

  return { host, port, secure, user, pass, from };
}

export function isSmtpConfigured(): boolean {
  return getSmtpConfig() !== null;
}

export async function sendPasswordResetEmail({
  toEmail,
  resetUrl,
}: ResetEmailParams): Promise<void> {
  const cfg = getSmtpConfig();
  if (!cfg) {
    throw new Error(
      'SMTP email is not configured on this server. Set SMTP_USER and SMTP_PASS in .env.',
    );
  }

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
  });

  const subject = 'Shiv Enterprise ERP — Password Reset Request';
  const text = [
    'Hello,',
    '',
    'A password reset was requested for your Shiv Enterprise ERP account.',
    'Open the link below within 15 minutes to set a new password:',
    '',
    resetUrl,
    '',
    'If you did not request this change, you can safely ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; color: #0f172a; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 8px;">
      <h2 style="margin: 0 0 12px; font-size: 18px; color: #0f172a;">Shiv Enterprise ERP — Password Reset</h2>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5; color: #334155;">
        A password reset was requested for your Shiv Enterprise ERP workspace account. Click the button below within <strong>15 minutes</strong> to choose a new password.
      </p>
      <p style="margin: 20px 0;">
        <a href="${resetUrl}" style="display: inline-block; background-color: #1d4ed8; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 20px; border-radius: 6px;">
          Reset Password
        </a>
      </p>
      <p style="margin: 16px 0 6px; font-size: 12px; color: #64748b;">
        Or copy and paste this URL into your browser:
      </p>
      <p style="margin: 0 0 16px; font-size: 12px; word-break: break-all; color: #1d4ed8;">
        ${resetUrl}
      </p>
      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 16px 0;" />
      <p style="margin: 0; font-size: 12px; color: #64748b;">
        This link expires in 15 minutes and can only be used once. If you did not request a password reset, you can safely ignore this message.
      </p>
    </div>
  `;

  await transporter.sendMail({
    from: cfg.from,
    to: toEmail,
    subject,
    text,
    html,
  });
}
