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
const TWO_FACTOR = process.env.AUTH_REQUIRE_SECOND_FACTOR !== "false";

const sessions = new Map();
const challenges = new Map();
export const googleStates = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [k, s] of sessions) if (now > Math.min(s.expires, s.lastSeen + IDLE_MS)) sessions.delete(k);
  for (const [k, c] of challenges) if (now > c.expires) challenges.delete(k);
  for (const [k, g] of googleStates) if (now > g.expires) googleStates.delete(k);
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

export function beginOtp(member, channel) {
  const id = newToken(18);
  const code = randomCode();
  challenges.set(id, {
    id,
    userId: member.id,
    channel,
    codeHash: digest(code),
    expires: Date.now() + OTP_TTL_MS,
    attempts: 0,
    consumed: false,
  });
  return {
    id,
    code,
    masked: mask(channel === "email" ? member.email : member.phone),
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

const b64url = (buf) => Buffer.from(buf).toString("base64url");

export function googleAuthorizeUrl() {
  const verifier = b64url(crypto.randomBytes(48));
  const state = newToken(18);
  const nonce = newToken(16);
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  googleStates.set(state, { verifier, nonce, expires: Date.now() + 10 * 60_000 });
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID || "",
    redirect_uri: `${process.env.SITE_ORIGIN || ""}/api/auth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
    nonce,
  });
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, state };
}

let jwksCache = { keys: [], at: 0 };
async function jwks() {
  if (Date.now() - jwksCache.at < 60 * 60_000) return jwksCache.keys;
  const r = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!r.ok) throw new Error("could not fetch Google signing keys");
  jwksCache = { keys: (await r.json()).keys, at: Date.now() };
  return jwksCache.keys;
}

export async function verifyIdToken(idToken, nonce) {
  const [h, p, s] = idToken.split(".");
  if (!h || !p || !s) throw new Error("malformed id_token");
  const header = JSON.parse(Buffer.from(h, "base64url").toString());
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  const keys = await jwks();
  const key = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
  if (!key) throw new Error("unknown signing key");
  const publicKey = crypto.createPublicKey({ key, format: "jwk" });
  const ok = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, "base64url"));
  if (!ok) throw new Error("bad signature");
  const now = Math.floor(Date.now() / 1000);
  if (!["https://accounts.google.com", "accounts.google.com"].includes(claims.iss))
    throw new Error("bad issuer");
  if (claims.aud !== process.env.GOOGLE_CLIENT_ID) throw new Error("bad audience");
  if (claims.exp < now) throw new Error("token expired");
  if (nonce && claims.nonce !== nonce) throw new Error("nonce mismatch");
  return claims;
}

export async function googleTokenExchange(code, verifier) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: process.env.GOOGLE_CLIENT_ID || "",
    client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
    redirect_uri: `${process.env.SITE_ORIGIN || ""}/api/auth/google/callback`,
    code_verifier: verifier,
  });
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.id_token) throw new Error(json.error_description || "Google did not return a token");
  return json;
}

export { TWO_FACTOR, IDLE_MS, ABS_MS, OTP_TTL_MS };
