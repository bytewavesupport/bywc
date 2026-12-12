import crypto from "node:crypto";
import { safeEqual } from "./security.js";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const PERIOD = 30;
const DIGITS = 6;

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input = "") {
  const clean = String(input)
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of clean) {
    value = (value << 5) | ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export const generateSecret = () => base32Encode(crypto.randomBytes(20));

export function hotp(secret, counter, digits = DIGITS) {
  const message = Buffer.alloc(8);
  message.writeUInt32BE(Math.floor(counter / 4294967296), 0);
  message.writeUInt32BE(counter % 4294967296, 4);
  const mac = crypto.createHmac("sha1", base32Decode(secret)).update(message).digest();
  const offset = mac[mac.length - 1] & 15;
  const binary =
    ((mac[offset] & 127) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

export const codeAt = (secret, step, digits = DIGITS) => hotp(secret, step, digits);

export function currentStep(at = Date.now()) {
  return Math.floor(at / 1000 / PERIOD);
}

export function totp(secret, at = Date.now()) {
  return codeAt(secret, currentStep(at));
}

export function verifyTotp(secret, code, { at = Date.now(), window = 1, after = 0 } = {}) {
  const entered = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(entered)) return 0;
  const step = currentStep(at);
  for (let drift = -window; drift <= window; drift += 1) {
    const candidate = step + drift;
    if (candidate <= after) continue;
    if (safeEqual(codeAt(secret, candidate), entered)) return candidate;
  }
  return 0;
}

export function otpauthUrl({ secret, account, issuer = "ByteWave Admin" }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const query = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(PERIOD),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}
