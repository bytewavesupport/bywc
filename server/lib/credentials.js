import crypto from "node:crypto";
import { generateSecret } from "./totp.js";

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const KEY = "credentials.json";
const MIN_PASSWORD = 12;

export const normalizeEmail = (value = "") => String(value).trim().toLowerCase();

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(password).normalize("NFKC"), salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: 64 * 1024 * 1024,
  });
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), derived.toString("base64")].join(
    "$"
  );
}

export function verifyPassword(password, stored = "") {
  const [scheme, N, r, p, salt, hash] = String(stored).split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = crypto.scryptSync(
    String(password).normalize("NFKC"),
    Buffer.from(salt, "base64"),
    expected.length,
    {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: 64 * 1024 * 1024,
    }
  );
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function passwordProblem(password) {
  const value = String(password || "");
  if (value.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (/^(.)\1+$/.test(value)) return "That password repeats one character.";
  if (/^(password|admin|bywc|changeme)/i.test(value)) return "Choose something that is not guessable.";
  return "";
}

export function makeCredentials(store) {
  async function load() {
    return store.readPrivate(KEY, null);
  }

  async function save(record) {
    const next = { ...record, updatedAt: new Date().toISOString(), version: (record.version || 0) + 1 };
    await store.writePrivate(KEY, next);
    return next;
  }

  async function ensure() {
    const existing = await load();
    if (existing?.passwordHash) return existing;

    const email = normalizeEmail(process.env.ADMIN_EMAIL);
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !password) {
      throw new Error(
        "No admin credentials exist yet. Set ADMIN_EMAIL and ADMIN_PASSWORD on the first boot (12+ characters)."
      );
    }
    const problem = passwordProblem(password);
    if (problem) throw new Error(`ADMIN_PASSWORD is too weak: ${problem}`);

    const record = await save({
      email,
      passwordHash: hashPassword(password),
      totpSecret: String(process.env.ADMIN_TOTP_SECRET || "").trim() || generateSecret(),
      totpStep: 0,
      totpEnrolledAt: null,
      version: 0,
      createdAt: new Date().toISOString(),
      seededFromEnv: true,
    });
    console.log("[bywc-api] bootstrap admin credentials created for", email);
    if (process.env.ADMIN_PASSWORD) {
      console.log(
        "[bywc-api] ADMIN_PASSWORD is now stored hashed in the database; you may remove it from the environment."
      );
    }
    return record;
  }

  async function setPassword(current, next) {
    const record = await ensure();
    if (!verifyPassword(current, record.passwordHash))
      return { ok: false, error: "Current password is wrong." };
    const problem = passwordProblem(next);
    if (problem) return { ok: false, error: problem };
    if (verifyPassword(next, record.passwordHash))
      return { ok: false, error: "That is the password you already use." };
    return { ok: true, record: await save({ ...record, passwordHash: hashPassword(next) }) };
  }

  async function resetPassword(next) {
    const record = await ensure();
    const problem = passwordProblem(next);
    if (problem) return { ok: false, error: problem };
    return { ok: true, record: await save({ ...record, passwordHash: hashPassword(next) }) };
  }

  async function setEmail(currentPassword, nextEmail) {
    const record = await ensure();
    if (!verifyPassword(currentPassword, record.passwordHash))
      return { ok: false, error: "Current password is wrong." };
    return { ok: true, record: await save({ ...record, email: normalizeEmail(nextEmail) }) };
  }

  async function rotateTotp() {
    const record = await ensure();
    return {
      ok: true,
      record: await save({ ...record, totpSecret: generateSecret(), totpStep: 0, totpEnrolledAt: null }),
    };
  }

  async function markTotpUsed(step) {
    const record = await ensure();
    return save({
      ...record,
      totpStep: step,
      totpEnrolledAt: record.totpEnrolledAt || new Date().toISOString(),
    });
  }

  return { load, ensure, save, setPassword, resetPassword, setEmail, rotateTotp, markTotpUsed };
}
