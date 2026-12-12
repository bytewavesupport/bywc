import crypto from "node:crypto";

const SECRET = process.env.SESSION_SECRET || "";
if (!SECRET && process.env.NODE_ENV === "production") {
  console.error("[bywc-api] SESSION_SECRET is required in production");
  process.exit(1);
}

export const newToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
export const hash = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");
export const hmac = (v, key = SECRET) => crypto.createHmac("sha256", key).update(String(v)).digest("hex");

export function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export const digest = (v) => hmac(`${process.env.OTP_PEPPER || ""}:${String(v).toLowerCase().trim()}`);

export function setCookie(
  res,
  name,
  value,
  { maxAge = null, path = "/", sameSite = "Strict", httpOnly = true } = {}
) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSite}`];
  if (httpOnly) parts.push("HttpOnly");
  if (maxAge != null) parts.push(`Max-Age=${maxAge}`);
  if (process.env.NODE_ENV === "production" || process.env.FORCE_SECURE_COOKIE === "1") parts.push("Secure");
  res.append("Set-Cookie", parts.join("; "));
}
export function delCookie(res, name, path = "/") {
  setCookie(res, name, "", { maxAge: 0, path });
}
export function readCookie(req, name) {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const bit of raw.split(";")) {
    const i = bit.indexOf("=");
    if (i < 0) continue;
    if (bit.slice(0, i).trim() === name) return decodeURIComponent(bit.slice(i + 1));
  }
  return null;
}

export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

export function securityHeaders(req, res, next) {
  res.setHeader("Content-Security-Policy", CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Permissions-Policy",
    "geolocation=(), camera=(), microphone=(), payment=(), usb=(), interest-cohort=()"
  );
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  }
  if (req.path.startsWith("/api")) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
  }
  next();
}

const buckets = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) if (now - v.reset > 15 * 60_000) buckets.delete(k);
}, 60_000).unref();

export function rateLimit(key, max, windowMinutes) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now > b.reset) {
    b = { count: 0, reset: now + windowMinutes * 60_000 };
    buckets.set(key, b);
  }
  b.count += 1;
  return {
    ok: b.count <= max,
    remaining: Math.max(0, max - b.count),
    resetIn: Math.ceil((b.reset - now) / 1000),
  };
}

const locks = new Map();
export function lockState(key) {
  const until = locks.get(key);
  if (!until) return { locked: false, remaining: 0 };
  if (Date.now() > until) {
    locks.delete(key);
    return { locked: false, remaining: 0 };
  }
  return { locked: true, remaining: Math.ceil((until - Date.now()) / 1000) };
}
export const lockFor = (key, minutes) => locks.set(key, Date.now() + minutes * 60_000);
export const clearLock = (key) => locks.delete(key);

export const clientIp = (req) =>
  (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket?.remoteAddress || "unknown";
