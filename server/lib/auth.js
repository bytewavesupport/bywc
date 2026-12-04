import crypto from "node:crypto";
import {
  newToken,
  hash,
  digest,
  safeEqual,
  setCookie,
  delCookie,
  readCookie,
  rateLimit,
  lockState,
  lockFor,
  clearLock,
} from "./security.js";

const IDLE_MS = (+process.env.SESSION_IDLE_MINUTES || 30) * 60_000;
const ABS_MS = (+process.env.SESSION_ABSOLUTE_HOURS || 8) * 3_600_000;
const OTP_TTL_MS = (+process.env.OTP_TTL_MINUTES || 5) * 60_000;
const OTP_MAX = +process.env.OTP_MAX_ATTEMPTS || 5;
const COOLDOWN = (+process.env.OTP_SEND_COOLDOWN_SECONDS || 45) * 1000;

export const OTP_LENGTH = 6;
const sessions = new Map();
const challenges = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [k, s] of sessions) if (now > Math.min(s.expires, s.lastSeen + IDLE_MS)) sessions.delete(k);
  for (const [k, c] of challenges) if (now > c.expires) challenges.delete(k);
}, 30_000).unref();

export function normalizeEmail(v = "") {
  return String(v).trim().toLowerCase();
}
export function normalizePhone(v = "") {
  return String(v)
    .replace(/[^\d+]/g, "")
    .replace(/^(?!)\+/, "+");
}

export function findMember(db, { email, phone, id }) {
  const list = db?.members || [];
  if (id) return list.find((m) => m.id === id);
  if (email) return list.find((m) => normalizeEmail(m.email) === normalizeEmail(email));
  if (phone) return list.find((m) => normalizePhone(m.phone) === normalizePhone(phone));
  return undefined;
}

export function allowlistFromEnv() {
  const emails = (process.env.ADMIN_EMAILS || "").split(",").map(normalizeEmail).filter(Boolean);
  const phones = (process.env.ADMIN_PHONES || "").split(",").map(normalizePhone).filter(Boolean);
  const roles = Object.fromEntries(
    (process.env.ADMIN_ROLES || "")
      .split(",")
      .map((s) => s.split(":").map((x) => x.trim()))
      .filter((x) => x[1])
  );
  return { emails, phones, roles };
}

export function issueSession(res, member, meta = {}) {
  const token = newToken(32);
  const now = Date.now();
  const rec = {
    userId: member.id,
    role: member.role,
    name: member.name,
    email: member.email,
    csrf: newToken(24),
    created: now,
    lastSeen: now,
    expires: now + ABS_MS,
    ip: meta.ip || null,
    ua: (meta.ua || "").slice(0, 180),
  };
  sessions.set(hash(token), rec);
  setCookie(res, "bywc_session", token, { maxAge: Math.floor(ABS_MS / 1000) });
  return { token, csrf: rec.csrf };
}

export function authenticate(req) {
  const token = readCookie(req, "bywc_session");
  if (!token) return null;
  const key = hash(token);
  const s = sessions.get(key);
  if (!s) return null;
  const now = Date.now();
  if (now > s.expires || now > s.lastSeen + IDLE_MS) {
    sessions.delete(key);
    return null;
  }
  s.lastSeen = now;
  return { ...s, key, token };
}

export function destroySession(req, res) {
  const token = readCookie(req, "bywc_session");
  if (token) sessions.delete(hash(token));
  delCookie(res, "bywc_session");
}

export function revokeMemberSessions(userId) {
  let n = 0;
  for (const [k, s] of sessions)
    if (s.userId === userId) {
      sessions.delete(k);
      n++;
    }
  return n;
}

export const sessionCount = () => sessions.size;

export function guardCsrf(req, session) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return true;
  const sent = req.headers["x-csrf-token"] || req.headers["x-csrf"];
  return !!sent && safeEqual(sent, session.csrf);
}

const RANK = { viewer: 1, editor: 2, admin: 3 };

export function originAllowed(req) {
  const allow = (process.env.SITE_ORIGIN || "").replace(/\/$/, "");
  const origin = req.headers.origin;
  if (!origin) {
    const ref = req.headers.referer;
    if (!ref) return true;
    try {
      return new URL(ref).origin === allow;
    } catch {
      return false;
    }
  }
  return origin === allow;
}

export function requireAuth(level = "viewer") {
  return (req, res, next) => {
    const s = authenticate(req);
    if (!s) return res.status(401).json({ error: "Sign in required." });
    if (!guardCsrf(req, s))
      return res.status(403).json({ error: "Session check failed. Reload the page and sign in again." });
    if (!originAllowed(req))
      return res.status(403).json({ error: "This request did not originate from the site." });
    req.session = s;
    if (RANK[s.role] < RANK[level]) {
      return res.status(403).json({ error: `Your role (${s.role}) is not permitted to do this.` });
    }
    next();
  };
}

export function randomCode() {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}
export const mask = (v) => {
  const s = String(v);
  return s.includes("@") ? s.replace(/^(.{1,2}).*(@.*)$/, "$1•••$2") : s.replace(/.(?=.{3,}$)/g, "•");
};

export function beginOtp(member) {
  const id = newToken(18);
  const code = randomCode();
  challenges.set(id, {
    id,
    userId: member.id,
    channel: "email",
    codeHash: digest(code),
    expires: Date.now() + OTP_TTL_MS,
    attempts: 0,
    consumed: false,
  });
  return {
    id,
    code,
    masked: mask(member.email),
    expiresIn: OTP_TTL_MS / 1000,
  };
}

export function verifyOtp(id, code, ip) {
  const c = challenges.get(id);
  const lockKey = `otp:${id}`;
  if (!c) return { ok: false, error: "That code has expired. Request a new one." };
  if (lockState(lockKey).locked) return { ok: false, error: "Too many attempts. Request a fresh code." };
  if (c.consumed) return { ok: false, error: "That code was already used. Request a new one." };
  if (Date.now() > c.expires) {
    challenges.delete(id);
    return { ok: false, error: "That code has expired. Request a new one." };
  }
  c.attempts += 1;
  if (c.attempts > OTP_MAX) {
    lockFor(lockKey, +process.env.LOCKOUT_MINUTES || 15);
    return { ok: false, error: "Too many attempts. Request a fresh code." };
  }
  if (!safeEqual(digest(code), c.codeHash))
    return {
      ok: false,
      error: `Incorrect code. ${OTP_MAX - c.attempts} attempt${OTP_MAX - c.attempts === 1 ? "" : "s"} left.`,
    };
  c.consumed = true;
  challenges.delete(id);
  clearLock(lockKey);
  return { ok: true, userId: c.userId, channel: c.channel };
}

export { IDLE_MS, ABS_MS, OTP_TTL_MS, OTP_MAX, COOLDOWN };
