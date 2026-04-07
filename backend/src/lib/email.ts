import nodemailer from 'nodemailer';
import { config } from '../config';

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter | null {
  if (!config.smtp.host || !config.smtp.user) return null;

  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: {
        user: config.smtp.user,
        pass: config.smtp.pass,
      },
    });
  }
  return transporter;
}

export async function sendEmail(to: string, subject: string, html: string): Promise<boolean> {
  const t = getTransporter();
  if (!t) {
    console.warn('SMTP not configured — skipping email to', to);
    return false;
  }

  try {
    await t.sendMail({ from: config.smtp.from, to, subject, html });
    return true;
  } catch (error) {
    console.error('Failed to send email:', error);
    return false;
  }
}

export async function sendSuspensionEmail(
  to: string,
  username: string | null,
  reason?: string | null,
): Promise<boolean> {
  const name = username || 'there';
  const reasonBlock = reason
    ? `<p style="margin:16px 0;padding:12px 16px;background:#fff3f3;border-left:4px solid #e74c3c;border-radius:4px;color:#333;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>`
    : '';

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:560px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
    <div style="background:#1a1a2e;padding:32px;text-align:center;">
      <h1 style="margin:0;color:#fff;font-size:24px;letter-spacing:1px;">Prove<span style="color:#f7ba24;">IT</span></h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 16px;color:#333;">Account Suspended</h2>
      <p style="color:#555;line-height:1.6;">Hi ${escapeHtml(name)},</p>
      <p style="color:#555;line-height:1.6;">Your ProveIT account has been suspended due to a violation of our community guidelines.</p>
      ${reasonBlock}
      <p style="color:#555;line-height:1.6;">While suspended, you will not be able to upload new captures or access your account. Your existing verified captures remain on the blockchain.</p>
      <p style="color:#555;line-height:1.6;">If you believe this was a mistake, please contact us at <a href="mailto:contact@proveit-app.com" style="color:#f7ba24;">contact@proveit-app.com</a>.</p>
    </div>
    <div style="padding:16px 32px;background:#f9f9f9;text-align:center;color:#999;font-size:12px;">
      &copy; ${new Date().getFullYear()} ProveIT. All rights reserved.
    </div>
  </div>
</body>
</html>`;

  return sendEmail(to, 'Your ProveIT account has been suspended', html);
}

export async function sendUnsuspensionEmail(
  to: string,
  username: string | null,
): Promise<boolean> {
  const name = username || 'there';

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:560px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
    <div style="background:#1a1a2e;padding:32px;text-align:center;">
      <h1 style="margin:0;color:#fff;font-size:24px;letter-spacing:1px;">Prove<span style="color:#f7ba24;">IT</span></h1>
    </div>
    <div style="padding:32px;">
      <h2 style="margin:0 0 16px;color:#333;">Account Reinstated</h2>
      <p style="color:#555;line-height:1.6;">Hi ${escapeHtml(name)},</p>
      <p style="color:#555;line-height:1.6;">Good news — your ProveIT account has been reinstated. You can now log back in and continue using the app as normal.</p>
      <p style="color:#555;line-height:1.6;">Please make sure to review our <a href="https://proveit-app.com/legal" style="color:#f7ba24;">community guidelines</a> to avoid future issues.</p>
      <p style="color:#555;line-height:1.6;">Welcome back!</p>
    </div>
    <div style="padding:16px 32px;background:#f9f9f9;text-align:center;color:#999;font-size:12px;">
      &copy; ${new Date().getFullYear()} ProveIT. All rights reserved.
    </div>
  </div>
</body>
</html>`;

  return sendEmail(to, 'Your ProveIT account has been reinstated', html);
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
