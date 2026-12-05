import "./env.js";
import express from "express";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { ROOT } from "./env.js";
import { securityHeaders, CSP } from "./lib/security.js";
import { makeStore } from "./lib/store.js";
import { register } from "./lib/routes.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENV_DISABLED = process.env.BYWC_NO_DOTENV === "1";
const SITE_ORIGIN = process.env.SITE_ORIGIN || "http://localhost:8787";
const CONTENT_DIR = path.resolve(HERE, process.env.CONTENT_DIR || path.join(ROOT, "public", "content"));
const AUDIT_DIR = path.resolve(HERE, process.env.AUDIT_DIR || path.join(HERE, "data"));
const STATIC_DIR = path.resolve(HERE, process.env.STATIC_DIR || path.join(ROOT, "public"));
const PORT = +process.env.PORT || 8787;

const problems = [];
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)
  problems.push(
    "SESSION_SECRET must be at least 32 characters (generate: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\")"
  );
if (!process.env.OTP_PEPPER) problems.push("OTP_PEPPER must be set — one-time codes are hashed with it");
if (!process.env.ADMIN_EMAILS)
  problems.push("ADMIN_EMAILS must list at least one allowlisted address, or nobody can sign in");
if (!/^https:\/\//.test(SITE_ORIGIN) && process.env.NODE_ENV === "production")
  problems.push("SITE_ORIGIN must be https:// in production or the session cookie will be rejected");
if (problems.length && process.env.NODE_ENV === "production") {
  console.error("[bywc-api] refusing to start:\n  - " + problems.join("\n  - "));
  process.exit(1);
}
if (problems.length) console.warn("[bywc-api] not production-ready:\n  - " + problems.join("\n  - "));
if (process.env.NODE_ENV !== "production" && process.env.AUTH_DEV_ECHO === "response") {
  console.warn(
    "[bywc-api] ⚠ AUTH_DEV_ECHO=response is ON: one-time codes are returned to the browser for local demoing. Do not ship this."
  );
}

process.on("unhandledRejection", (e) => console.error("[bywc-api] unhandled rejection:", e?.message || e));
process.on("uncaughtException", (e) => console.error("[bywc-api] uncaught exception:", e?.message || e));

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(express.json({ limit: "64kb" }));
app.use(securityHeaders);

for (const dangerous of [".env", path.join("data", "private"), path.join("server", "data")]) {
  if (fs.existsSync(path.join(STATIC_DIR, dangerous))) {
    problems.push(`STATIC_DIR (${STATIC_DIR}) would publish ${dangerous} to the internet — point STATIC_DIR at the built site folder, e.g. ../public`);
  }
}
if (problems.length) {
  console.error("[bywc-api] refusing to start:\n  - " + problems.join("\n  - "));
  process.exit(1);
}

if (!fs.existsSync(CONTENT_DIR)) fs.mkdirSync(CONTENT_DIR, { recursive: true });
const store = makeStore(CONTENT_DIR, AUDIT_DIR);
register(app, store);

if (fs.existsSync(STATIC_DIR)) {
  app.use(
    "/assets",
    express.static(path.join(STATIC_DIR, "assets"), {
      maxAge: "365d",
      immutable: true,
    })
  );

  app.use(
    "/content",
    express.static(path.join(STATIC_DIR, "content"), {
      maxAge: 0,
      etag: true,
      setHeaders: (res) => res.setHeader("Cache-Control", "public, max-age=0, must-revalidate"),
    })
  );

  app.use(
    express.static(STATIC_DIR, {
      extensions: ["html"],
      setHeaders: (res, fp) => {
        if (fp.endsWith(".html")) res.setHeader("Cache-Control", "public, max-age=60, must-revalidate");
        if (fp.includes(`${path.sep}admin${path.sep}`))
          res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
      },
    })
  );

  app.get("/healthz", (req, res) =>
    res.json({ ok: true, service: "bywc-api", content: fs.existsSync(path.join(CONTENT_DIR, "blog.json")) })
  );
  app.use((req, res) => {
    const notFound = path.join(STATIC_DIR, "404.html");
    if (req.method === "GET" && fs.existsSync(notFound)) return res.status(404).sendFile(notFound);
    res.status(404).json({ error: "Not found." });
  });
}

app.listen(PORT, () => {
  console.log(`[bywc-api] listening on :${PORT}`);
  console.log(`[bywc-api] site origin  ${SITE_ORIGIN}`);
  console.log(`[bywc-api] content      ${CONTENT_DIR}`);
  console.log(
    `[bywc-api] auth         one-time email code | allowlist ${(process.env.ADMIN_EMAILS || "").split(",").filter(Boolean).length}`
  );
  console.log(
    `[bywc-api] mail         ${process.env.SMTP_HOST ? "configured" : "NOT configured"}${process.env.OTP_SHOW_IN_LOGS === "1" ? "  (codes also printed to this log)" : ""}`
  );
});
