import "./env.js";
import express from "express";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { ROOT } from "./env.js";
import { securityHeaders, readCookie } from "./lib/security.js";
import { makeStore } from "./lib/store.js";
import { createAuth } from "./lib/auth.js";
import { register } from "./lib/routes.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE_ORIGIN = process.env.SITE_ORIGIN || "http://localhost:8787";
const CONTENT_DIR = path.resolve(HERE, process.env.CONTENT_DIR || path.join(ROOT, "public", "content"));
const STATIC_DIR = path.resolve(HERE, process.env.STATIC_DIR || path.join(ROOT, "public"));
const DATA_DIR = path.resolve(HERE, process.env.DATA_DIR || path.join(ROOT, "server", "data"));
const PORT = +process.env.PORT || 8787;

const problems = [];
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)
  problems.push("SESSION_SECRET must be at least 32 characters (run: npm run secret)");
if (!process.env.OTP_PEPPER) problems.push("OTP_PEPPER must be set");
if (!process.env.ADMIN_EMAIL) problems.push("ADMIN_EMAIL must name the bootstrap admin address");
if (!process.env.ADMIN_PASSWORD)
  problems.push("ADMIN_PASSWORD must set the bootstrap admin password (12+ characters)");
if (!/^https:\/\//.test(SITE_ORIGIN) && process.env.NODE_ENV === "production")
  problems.push("SITE_ORIGIN must be https:// in production or the session cookie will be rejected");
if (problems.length) {
  console.error("[bywc-api] refusing to start:\n  - " + problems.join("\n  - "));
  process.exit(1);
}

for (const dangerous of [".env", "server/data", "bywc.db", path.join("content", "bywc.db")]) {
  if (fs.existsSync(path.join(STATIC_DIR, dangerous))) {
    console.error(`[bywc-api] refusing to start: STATIC_DIR would publish ${dangerous}`);
    process.exit(1);
  }
}

const inside = (child, parent) => child === parent || child.startsWith(parent + path.sep);
if (inside(DATA_DIR, STATIC_DIR)) {
  console.error(
    `[bywc-api] refusing to start: DATA_DIR (${DATA_DIR}) sits inside STATIC_DIR (${STATIC_DIR}), so the database would be downloadable`
  );
  process.exit(1);
}

process.on("unhandledRejection", (e) => console.error("[bywc-api] unhandled rejection:", e?.message || e));
process.on("uncaughtException", (e) => console.error("[bywc-api] uncaught exception:", e?.message || e));

const store = await makeStore(CONTENT_DIR, DATA_DIR);
const imported = await store.importLegacyFiles();
if (imported) console.log(`[bywc-api] imported ${imported} legacy content file(s) into the database`);

const auth = createAuth(store);
await auth.credentials.ensure();

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "96kb" }));
app.use(securityHeaders);
register(app, store, auth);

const OPEN_PREFIXES = ["/api", "/admin", "/assets", "/content"];
app.use((req, res, next) => {
  if (req.method !== "GET") return next();
  if (OPEN_PREFIXES.some((prefix) => req.path.startsWith(prefix))) return next();
  if (!readCookie(req, "bywc_session")) return next();
  auth.destroySession(req, res);
  next();
});

if (fs.existsSync(STATIC_DIR)) {
  app.use("/assets", express.static(path.join(STATIC_DIR, "assets"), { maxAge: "365d", immutable: true }));
  const blockDatabaseFiles = (req, res, next) => {
    if (/\.(db|sqlite|sqlite3)(-wal|-shm)?$/i.test(req.path)) return res.status(404).end();
    next();
  };

  app.use(
    "/content",
    blockDatabaseFiles,
    express.static(path.join(STATIC_DIR, "content"), {
      maxAge: 0,
      etag: true,
      setHeaders: (res) => res.setHeader("Cache-Control", "public, max-age=0, must-revalidate"),
    })
  );
  app.use(
    blockDatabaseFiles,
    express.static(STATIC_DIR, {
      extensions: ["html"],
      setHeaders: (res, filePath) => {
        if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "public, max-age=60, must-revalidate");
        if (filePath.includes(`${path.sep}admin${path.sep}`))
          res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive, noimageindex");
      },
    })
  );
  app.get("/healthz", (req, res) => res.json({ ok: true, service: "bywc-api" }));
  app.use((req, res) => {
    const notFound = path.join(STATIC_DIR, "404.html");
    if (req.method === "GET" && fs.existsSync(notFound)) return res.status(404).sendFile(notFound);
    res.status(404).json({ error: "Not found." });
  });
}

app.listen(PORT, () => {
  console.log(`[bywc-api] listening on :${PORT}`);
  console.log(`[bywc-api] origin     ${SITE_ORIGIN}`);
  console.log(
    `[bywc-api] database   ${process.env.TURSO_DATABASE_URL ? "turso" : `local file ${CONTENT_DIR}`}`
  );
  console.log(`[bywc-api] session    single admin · ${+process.env.SESSION_IDLE_MINUTES || 60}m idle`);
});
