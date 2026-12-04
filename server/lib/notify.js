import { OTP_TTL_MS } from "./auth.js";

const withDeadline = (promise, ms, label) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ]);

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
    connectionTimeout: 8000,
    greetingTimeout: 6000,
    socketTimeout: 10000,
  });
  return mailer;
}

export async function sendCodeEmail(to, code) {
  const transport = await getMailer();
  if (!transport) return { delivered: false, reason: "smtp-not-configured" };
  const mins = Math.round(OTP_TTL_MS / 60_000);
  await withDeadline(
    transport.sendMail({
      from: process.env.OTP_EMAIL_FROM || "BYWC Admin <no-reply@localhost>",
      to,
      subject: `Your BYWC sign-in code is ${code}`,
      text:
        `Your one-time sign-in code for the ByteWave admin portal is:\n\n` +
        `    ${code}\n\n` +
        `It expires in ${mins} minutes and can be used once.\n` +
        `If you did not request this, tell an administrator: someone has your address.\n`,
      headers: { "X-Entity-Ref-ID": `otp-${Date.now()}` },
    }),
    9000,
    "smtp"
  );
  return { delivered: true };
}

export async function notifyLead(lead) {
  const transport = await getMailer();
  if (!transport) return { delivered: false, reason: "smtp-not-configured" };
  const to = process.env.LEAD_NOTIFY || process.env.ADMIN_EMAILS?.split(",")[0]?.trim();
  if (!to) return { delivered: false, reason: "no-recipient" };
  const body = [
    lead.message,
    "",
    "---",
    `Name: ${lead.name}`,
    `Email: ${lead.email}`,
    `Organisation: ${lead.org || "—"}`,
    `Area: ${lead.industry || "—"}`,
    lead.needs?.length && `Needs: ${lead.needs.join(", ")}`,
    lead.budget && `Budget: ${lead.budget}`,
    lead.timeline && `Timing: ${lead.timeline}`,
    `Received: ${lead.at}  Reference: ${lead.id}`,
  ]
    .filter(Boolean)
    .join("\n");
  await withDeadline(
    transport.sendMail({
      from: process.env.OTP_EMAIL_FROM || "Website <no-reply@localhost>",
      to,
      replyTo: lead.email,
      subject: `New enquiry — ${lead.org || lead.name}`,
      text: body,
    }),
    12000,
    "smtp"
  );
  return { delivered: true };
}

export const smtpReady = () => !!process.env.SMTP_HOST && !!process.env.SMTP_USER;
