import "../server/env.js";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../server/env.js";
import { createClient } from "@libsql/client";

const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || path.join(ROOT, "server", "data"));
const BACKUP_DIR = path.resolve(ROOT, process.env.BACKUP_DIR || path.join(ROOT, "backups"));
const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 14);
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);

if (process.env.TURSO_DATABASE_URL) {
  console.error("This database is hosted on Turso. Back it up with: turso db dump bywc > bywc.sql");
  process.exit(1);
}

const source = path.join(DATA_DIR, "bywc.db");
if (!fs.existsSync(source)) {
  console.error(`No database at ${source}. Nothing to back up.`);
  process.exit(1);
}

fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
const target = path.join(BACKUP_DIR, `bywc-${stamp}.db`);
fs.rmSync(target, { force: true });

const client = createClient({ url: `file:${source}` });
try {
  await client.execute(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
} finally {
  client.close();
}

const header = fs.readFileSync(target).subarray(0, 15).toString();
if (header !== "SQLite format 3") {
  console.error(`Backup at ${target} is not a readable database. Removing it.`);
  fs.rmSync(target, { force: true });
  process.exit(1);
}

const files = fs
  .readdirSync(BACKUP_DIR)
  .filter((name) => /^bywc-.*\.db$/.test(name))
  .sort();

for (const stale of files.slice(0, Math.max(0, files.length - KEEP))) {
  fs.rmSync(path.join(BACKUP_DIR, stale), { force: true });
}

const size = (fs.statSync(target).size / 1024).toFixed(1);
console.log(`${target}  ${size} KB  (${Math.min(files.length, KEEP)} kept)`);
