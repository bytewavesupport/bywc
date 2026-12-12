import "../server/env.js";
import readline from "node:readline/promises";
import path from "node:path";
import { ROOT } from "../server/env.js";
import { makeStore } from "../server/lib/store.js";
import { makeCredentials, hashPassword, passwordProblem, normalizeEmail } from "../server/lib/credentials.js";
import { otpauthUrl } from "../server/lib/totp.js";

const CONTENT_DIR = path.resolve(ROOT, process.env.CONTENT_DIR || path.join(ROOT, "public", "content"));
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || path.join(ROOT, "server", "data"));
const command = (process.argv[2] || "show").toLowerCase();

const ask = async (question) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return answer.trim();
};

const show = (record) => {
  console.log("");
  console.log("  email        ", record.email);
  console.log("  password     ", "stored as a scrypt hash — not recoverable, use `password` to replace it");
  console.log("  authenticator", record.totpEnrolledAt ? "enrolled" : "not enrolled yet");
  console.log("  secret       ", record.totpSecret);
  console.log("  otpauth      ", otpauthUrl({ secret: record.totpSecret, account: record.email }));
  console.log("");
};

const store = await makeStore(CONTENT_DIR, DATA_DIR);
const credentials = makeCredentials(store);

if (command === "reset") {
  await store.writePrivate("credentials.json", null);
  console.log(
    "Credentials cleared. The next server start will re-seed them from ADMIN_EMAIL and ADMIN_PASSWORD."
  );
  process.exit(0);
}

if (command === "password") {
  const next = await ask("New admin password (12+ characters): ");
  const problem = passwordProblem(next);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  const record = await credentials.ensure();
  await credentials.save({ ...record, passwordHash: hashPassword(next) });
  console.log(
    "Password replaced. All open sessions stay valid until they idle out — restart the server to end them now."
  );
  process.exit(0);
}

if (command === "email") {
  const next = normalizeEmail(await ask("New admin email: "));
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(next)) {
    console.error("That is not a valid email address.");
    process.exit(1);
  }
  const record = await credentials.ensure();
  await credentials.save({ ...record, email: next });
  console.log("Admin email updated to", next);
  process.exit(0);
}

if (command === "totp") {
  const result = await credentials.rotateTotp();
  console.log("New authenticator secret generated. Add this to Google Authenticator:");
  show(result.record);
  process.exit(0);
}

const record = await credentials.ensure();
show(record);
