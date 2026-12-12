import crypto from "node:crypto";
import {
  newToken,
  hash,
  digest,
  safeEqual,
  setCookie,
  delCookie,
  readCookie,
  lockState,
  lockFor,
  clearLock,
} from "./security.js";
import { makeCredentials, verifyPassword, normalizeEmail } from "./credentials.js";
import { verifyTotp } from "./totp.js";

const IDLE_MS = (+process.env.SESSION_IDLE_MINUTES || 60) * 60_000;
const ABS_MS = (+process.env.SESSION_ABSOLUTE_HOURS || 12) * 3_600_000;
const CODE_TTL_MS = (+process.env.OTP_TTL_MINUTES || 5) * 60_000;
const PENDING_MS = 10 * 60_000;
const MAX_ATTEMPTS = +process.env.OTP_MAX_ATTEMPTS || 5;
const SESSION_COOKIE = "bywc_session";

const sessions = new Map();
const pending = new Map();
const failures = new Map();

const sweep = setInterval(() => {
  const now = Date.now();
  for (const [key, session] of sessions) {
    if (now > Math.min(session.expires, session.lastSeen + IDLE_MS)) sessions.delete(key);
  }
  for (const [key, challenge] of pending) {
    if (now > challenge.expires) pending.delete(key);
  }
  for (const [ip, count] of failures) {
    if (count <= 0) failures.delete(ip);
  }
}, 30_000);
sweep.unref();

export const mask = (value) => {
  const text = String(value);
  if (text.includes("@")) {
    const [user, domain] = text.split("@");
    return `${user.slice(0, 2)}${"•".repeat(Math.max(3, user.length - 2))}@${domain}`;
  }
  return text.replace(/.(?=.{3}$)/g, "•");
};

export function createAuth(store) {
  const credentials = makeCredentials(store);

  async function startLogin({ email, password, ip }) {
    const record = await credentials.ensure();
    const attemptKey = `login:${ip}`;
    const lock = lockState(attemptKey);
    if (lock.locked) return { ok: false, error: `Too many attempts. Try again in ${lock.remaining}s.` };

    const matches = normalizeEmail(email) === record.email;
    const valid = verifyPassword(password, record.passwordHash);
    if (!matches || !valid) {
      const count = (failures.get(ip) || 0) + 1;
      failures.set(ip, count);
      if (count >= 5) lockFor(attemptKey, +process.env.LOCKOUT_MINUTES || 15);
      return { ok: false, error: "That email and password do not match." };
    }
    clearLock(attemptKey);
    failures.delete(ip);

    const id = newToken(18);
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    pending.set(id, {
      id,
      codeHash: digest(code),
      expires: Date.now() + PENDING_MS,
      attempts: 0,
      ip,
    });
    return {
      ok: true,
      challenge: id,
      code,
      masked: mask(record.email),
      email: record.email,
      expiresIn: PENDING_MS / 1000,
    };
  }

  async function completeLogin({ challenge, code, ip }) {
    const record = await credentials.ensure();
    const entry = pending.get(String(challenge || ""));
    if (!entry) return { ok: false, error: "That sign-in attempt expired. Start again." };
    if (Date.now() > entry.expires) {
      pending.delete(entry.id);
      return { ok: false, error: "That sign-in attempt expired. Start again." };
    }
    if (entry.attempts >= MAX_ATTEMPTS) {
      pending.delete(entry.id);
      lockFor(`otp:${ip}`, +process.env.LOCKOUT_MINUTES || 15);
      return { ok: false, error: "Too many wrong codes. Start again." };
    }
    entry.attempts += 1;

    const entered = String(code || "").trim();
    const emailMatch = safeEqual(digest(entered), entry.codeHash);
    if (!emailMatch) {
      const step = verifyTotp(record.totpSecret, entered, { after: record.totpStep });
      if (!step) {
        const left = MAX_ATTEMPTS - entry.attempts;
        return { ok: false, error: `That code is not right. ${left} attempt${left === 1 ? "" : "s"} left.` };
      }
      await credentials.markTotpUsed(step);
    }

    pending.delete(entry.id);
    return { ok: true, record };
  }

  function issueSession(res, record, meta = {}) {
    const token = newToken(32);
    const now = Date.now();
    const session = {
      email: record.email,
      role: "admin",
      name: record.email
        .split("@")[0]
        .replace(/[._]/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase()),
      csrf: newToken(24),
      created: now,
      lastSeen: now,
      expires: now + ABS_MS,
      ip: meta.ip || null,
      ua: String(meta.ua || "").slice(0, 180),
    };
    sessions.set(hash(token), session);
    setCookie(res, SESSION_COOKIE, token, { maxAge: Math.floor(ABS_MS / 1000) });
    return { csrf: session.csrf, idleMinutes: Math.round(IDLE_MS / 60_000) };
  }

  function authenticate(req) {
    const token = readCookie(req, SESSION_COOKIE);
    if (!token) return null;
    const key = hash(token);
    const session = sessions.get(key);
    if (!session) return null;
    const now = Date.now();
    if (now > session.expires || now > session.lastSeen + IDLE_MS) {
      sessions.delete(key);
      return null;
    }
    session.lastSeen = now;
    return { ...session, key, token };
  }

  function destroySession(req, res) {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) sessions.delete(hash(token));
    delCookie(res, SESSION_COOKIE);
  }

  const sessionCount = () => sessions.size;

  function revokeAll() {
    const count = sessions.size;
    sessions.clear();
    return count;
  }

  function guardCsrf(req, session) {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return true;
    const sent = req.headers["x-csrf-token"] || req.headers["x-csrf"];
    return !!sent && safeEqual(sent, session.csrf);
  }

  function originAllowed(req) {
    const allowed = (process.env.SITE_ORIGIN || "").replace(/\/$/, "");
    const origin = req.headers.origin;
    if (!origin) {
      const referer = req.headers.referer;
      if (!referer) return true;
      try {
        return new URL(referer).origin === allowed;
      } catch {
        return false;
      }
    }
    return origin === allowed;
  }

  function surfaceAllowed(req) {
    const site = req.headers["sec-fetch-site"];
    if (site && site !== "same-origin" && site !== "none") return false;
    const referer = req.headers.referer;
    if (!referer) return true;
    try {
      const { pathname } = new URL(referer);
      return pathname.startsWith("/admin");
    } catch {
      return false;
    }
  }

  function requireAuth() {
    return (req, res, next) => {
      const session = authenticate(req);
      if (!session) return res.status(401).json({ error: "Sign in required." });
      if (!guardCsrf(req, session))
        return res.status(403).json({ error: "Session check failed. Reload and sign in again." });
      if (!originAllowed(req) || !surfaceAllowed(req))
        return res.status(403).json({ error: "This request did not originate from the admin panel." });
      req.session = session;
      next();
    };
  }

  async function totpState() {
    const record = await credentials.ensure();
    return { enrolled: !!record.totpEnrolledAt, secret: record.totpSecret, email: record.email };
  }

  return {
    credentials,
    startLogin,
    completeLogin,
    issueSession,
    authenticate,
    destroySession,
    sessionCount,
    revokeAll,
    guardCsrf,
    originAllowed,
    surfaceAllowed,
    requireAuth,
    totpState,
  };
}

export { IDLE_MS, ABS_MS, CODE_TTL_MS, MAX_ATTEMPTS, SESSION_COOKIE };
