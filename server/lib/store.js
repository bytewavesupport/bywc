import fs from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS kv (ns TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (ns, k))",
  "CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT, action TEXT NOT NULL, target TEXT, ip TEXT)",
  "CREATE INDEX IF NOT EXISTS audit_at ON audit (at DESC)",
];

const AUDIT_KEEP = 5000;
const AUDIT_PRUNE_EVERY = 200;

function resolveUrl(dataDir) {
  const remote = (process.env.TURSO_DATABASE_URL || "").trim();
  if (remote) return { url: remote, authToken: (process.env.TURSO_AUTH_TOKEN || "").trim() || undefined };
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  return { url: `file:${path.join(dataDir, "bywc.db")}` };
}

export async function makeStore(contentDir, dataDir) {
  const client = createClient(resolveUrl(dataDir));
  for (const statement of SCHEMA) await client.execute(statement);

  const get = async (ns, k) => {
    const result = await client.execute({ sql: "SELECT v FROM kv WHERE ns = ? AND k = ?", args: [ns, k] });
    const row = result.rows[0];
    return row ? JSON.parse(row.v) : undefined;
  };

  const put = async (ns, k, value) => {
    await client.execute({
      sql: "INSERT INTO kv (ns, k, v, updated) VALUES (?, ?, ?, ?) ON CONFLICT (ns, k) DO UPDATE SET v = excluded.v, updated = excluded.updated",
      args: [ns, k, JSON.stringify(value), Date.now()],
    });
    return value;
  };

  const read = async (name, fallback) => {
    const value = await get("content", name);
    return value === undefined ? fallback : value;
  };
  const write = (name, data) => put("content", name, data);
  const readPrivate = async (name, fallback) => {
    const value = await get("private", name);
    return value === undefined ? fallback : value;
  };
  const writePrivate = (name, data) => put("private", name, data);

  let writes = 0;
  const audit = async (entry) => {
    await client.execute({
      sql: "INSERT INTO audit (at, actor, action, target, ip) VALUES (?, ?, ?, ?, ?)",
      args: [entry.at, entry.actor ?? null, entry.action, entry.target ?? null, entry.ip ?? null],
    });
    writes += 1;
    if (writes % AUDIT_PRUNE_EVERY === 0) {
      await client.execute({
        sql: "DELETE FROM audit WHERE id NOT IN (SELECT id FROM audit ORDER BY id DESC LIMIT ?)",
        args: [AUDIT_KEEP],
      });
    }
  };

  const readAudit = async (limit = 200) => {
    const result = await client.execute({
      sql: "SELECT at, actor, action, target, ip FROM audit ORDER BY id DESC LIMIT ?",
      args: [Math.max(1, Math.min(AUDIT_KEEP, Number(limit) || 200))],
    });
    return result.rows.map((row) => ({
      at: row.at,
      actor: row.actor ?? undefined,
      action: row.action,
      target: row.target ?? undefined,
      ip: row.ip ?? undefined,
    }));
  };

  async function importLegacyFiles() {
    if (!fs.existsSync(contentDir)) return 0;
    let imported = 0;
    for (const entry of fs.readdirSync(contentDir)) {
      if (!entry.endsWith(".json")) continue;
      if (await get("content", entry)) continue;
      try {
        await put("content", entry, JSON.parse(fs.readFileSync(path.join(contentDir, entry), "utf8")));
        imported += 1;
      } catch {
        continue;
      }
    }
    return imported;
  }

  return { read, write, audit, readAudit, readPrivate, writePrivate, importLegacyFiles, client };
}
