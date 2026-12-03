import { OTP_TTL_MS } from "./auth.js";

let mailer = null;
async function getMailer() {
  if (mailer) return mailer;
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER) return null;
  const { createTransport } = await import("nodemailer");
  mailer = createTransport({
    host: process.env.SMTP_HOST,
    port: +process.env.SMTP_PORT || 587,
    secure: process.env.SMTP_SECURE === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    tls: { minVersion: "TLSv1.2" },
  });
  return mailer;
}

export async function sendCodeEmail(to, code) {
  const t = await getMailer();
  if (!t) return { delivered: false, reason: "smtp-not-configured" };
  const mins = Math.round(OTP_TTL_MS / 60_000);
  await t.sendMail({
    from: process.env.OTP_EMAIL_FROM || "BYWC Admin <no-reply@localhost>",
    to,
    subject: `Your BYWC admin code is ${code}`,
    text:
      `Your one-time sign-in code for the ByteWave admin portal is:\n\n` +
      `    ${code}\n\n` +
      `It expires in ${mins} minutes and can be used once.\n` +
      `If you did not try to sign in, someone has your email address — reply to this message or tell an administrator.\n`,
    headers: { "X-Entity-Ref-ID": `otp-${Date.now()}` },
  });
  return { delivered: true };
}

export async function sendCodeSms(phone, code) {
  const sid = process.env.SMS_ACCOUNT_SID;
  const token = process.env.SMS_AUTH_TOKEN;
  if (!sid || !token) return { delivered: false, reason: "sms-not-configured" };
  const mins = Math.round(OTP_TTL_MS / 60_000);
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      From: process.env.SMS_FROM,
      To: phone,
      Body: `BYWC admin code ${code} — expires in ${mins} min. Ignore if you did not request it.`,
    }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(
      `SMS provider rejected the message (${res.status})` +
        (t.includes("Invalid") ? ": number not recognised" : "")
    );
  }
  return { delivered: true };
}

export async function notifyLead(lead) {
  const t = await getMailer();
  if (!t) return { delivered: false, reason: "smtp-not-configured" };
  const to = process.env.LEAD_NOTIFY || process.env.ADMIN_EMAILS?.split(",")[0]?.trim();
  if (!to) return { delivered: false, reason: "no-recipient" };
  await t.sendMail({
    from: process.env.OTP_EMAIL_FROM || "Website <no-reply@localhost>",
    to,
    replyTo: lead.email,
    subject: `New enquiry — ${lead.org || lead.name}`,
    text: [
      lead.message,
      "",
      "---",
      `Name: ${lead.name}`,
      `Email: ${lead.email}`,
      lead.phone && `Phone: ${lead.phone}`,
      `Organisation: ${lead.org || "—"}`,
      `Area: ${lead.industry || "—"}`,
      lead.needs?.length && `Needs: ${lead.needs.join(", ")}`,
      lead.budget && `Budget: ${lead.budget}`,
      lead.timeline && `Timing: ${lead.timeline}`,
      `Received: ${lead.at}  Reference: ${lead.id}`,
    ]
      .filter(Boolean)
      .join("\n"),
  });
  return { delivered: true };
}

export const smtpReady = () => !!process.env.SMTP_HOST && !!process.env.SMTP_USER;
export const smsReady = () => !!process.env.SMS_ACCOUNT_SID && !!process.env.SMS_AUTH_TOKEN;
