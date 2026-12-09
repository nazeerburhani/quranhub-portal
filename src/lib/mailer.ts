// Email via Zoho Mail SMTP (info@quranhub.online — already in use).
// Used for: monthly progress reports + missed-class alerts to the admin.
// Env-gated: if SMTP is not configured, sendMail logs and returns false instead
// of throwing, so the portal still works in demo mode without credentials.
import nodemailer from "nodemailer";

export interface MailResult {
  sent: boolean;
  messageId?: string;
  reason?: string;
}

function configured(): boolean {
  return Boolean(
    process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS,
  );
}

export function mailerConfigured(): boolean {
  return configured();
}

export async function sendMail(opts: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}): Promise<MailResult> {
  if (!configured()) {
    console.warn(
      `[mailer] SMTP not configured — email to ${opts.to} NOT sent (demo mode). Subject: ${opts.subject}`,
    );
    return { sent: false, reason: "SMTP not configured (demo mode)" };
  }

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 465),
    secure: Number(process.env.SMTP_PORT ?? 465) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });

  const from = process.env.SMTP_USER!;
  const info = await transporter.sendMail({
    from: `"QuranHub Portal" <${from}>`,
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    text: opts.text,
    attachments: opts.attachments,
  });

  return { sent: true, messageId: info.messageId };
}

/** HTML wrapper for portal emails (emerald/gold, mobile-friendly). */
export function emailShell(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html><html><body style="margin:0;font-family:system-ui,sans-serif;background:#f0fdf4;padding:24px;">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #d1fae5;">
<div style="background:#065f46;color:#fff;padding:20px 24px;">
<h1 style="margin:0;font-size:20px;">QuranHub — Online Quran Academy</h1>
<p style="margin:4px 0 0;color:#a7f3d0;font-size:13px;">${title}</p>
</div>
<div style="padding:24px;">${bodyHtml}</div>
<div style="padding:16px 24px;border-top:1px solid #ecfdf5;color:#6b7280;font-size:12px;">
WhatsApp +1 917 722 5120 · quranhub.online · info@quranhub.online
</div>
</div></body></html>`;
}
