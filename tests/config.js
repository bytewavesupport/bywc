import fs from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { results } from "./support.js";

const ROOTDIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const configured = fs.existsSync(path.join(ROOTDIR, ".env"));
loadEnv({ path: path.join(ROOTDIR, ".env"), quiet: true });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUB = path.join(ROOT, "public");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const exists = (...p) => fs.existsSync(path.join(ROOT, ...p));
const { check, report } = results();

check(
  "SESSION_SECRET long enough",
  configured ? (process.env.SESSION_SECRET || "").length >= 32 : true,
  "run: npm run secret"
);
check("OTP_PEPPER set", configured ? !!process.env.OTP_PEPPER : true, "run: npm run secret");
check(
  "no placeholder secrets",
  !/changeme|your-|placeholder/i.test((process.env.SESSION_SECRET || "") + (process.env.OTP_PEPPER || ""))
);
check(
  "production SITE_ORIGIN is https",
  process.env.NODE_ENV !== "production" || /^https:\/\//.test(process.env.SITE_ORIGIN || ""),
  "cookie needs Secure, https needs SITE_ORIGIN"
);
check(
  "allowlist has members",
  configured ? !!process.env.ADMIN_EMAILS : !!read(".env.example").match(/^ADMIN_EMAILS=\S+/m),
  "set ADMIN_EMAILS or nobody can sign in"
);
check(
  "allowlist addresses valid",
  (process.env.ADMIN_EMAILS || "")
    .split(",")
    .every((e) => !e.trim() || /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e.trim()))
);

for (const f of ["blog.json", "testimonials.json", "site.json"]) {
  let ok = false;
  try {
    JSON.parse(read("public", "content", f));
    ok = true;
  } catch {}
  check(`content/${f} parses`, ok);
}

const blog = JSON.parse(read("public", "content", "blog.json"));
check("blog has posts", blog.posts.length > 0, `${blog.posts.length}`);
check("slugs unique", new Set(blog.posts.map((p) => p.slug)).size === blog.posts.length);
check(
  "posts complete",
  blog.posts.every(
    (p) =>
      p.slug &&
      p.title &&
      p.excerpt &&
      p.topic &&
      /^\d{4}-\d{2}-\d{2}$/.test(p.date) &&
      p.read > 0 &&
      p.body &&
      p.author?.name
  )
);
const reviews = JSON.parse(read("public", "content", "testimonials.json"));
check(
  "reviews complete",
  reviews.every((r) => r.name && r.org && r.quote && r.industry && r.quote.length > 60)
);

const pages = [
  "index.html",
  "404.html",
  "services/index.html",
  "solutions/index.html",
  "work/index.html",
  "pricing/index.html",
  "testimonials/index.html",
  "about/index.html",
  "blog/index.html",
  "blog/post/index.html",
  "contact/index.html",
  "security/index.html",
  "privacy/index.html",
  "admin/index.html",
];
for (const p of pages) check(`built ${p}`, exists("public", p));

const docs = pages.map((p) => read("public", p));
check(
  "csp restricts script and connections",
  docs.every((d) => /script-src 'self'/.test(d) && /connect-src 'self'/.test(d))
);
check("no inline event handlers", !/\son(click|load|error|mouse\w+|key\w+)\s*=/i.test(docs.join("")));
check("no inline script blocks", !/<script(?![^>]*\ssrc=)[^>]*>[\s\S]*?<\/script>/i.test(docs.join("")));
const attrs = docs.join("").match(/(?:src|href)="[^"]*"/g) || [];
const loaded = attrs.filter(
  (a) => /^src="/i.test(a) || /<link[^>]+stylesheet[^>]+$/i.test(a) || a.includes("preload")
);
const remote = loaded.filter((a) => /https?:\/\//i.test(a) && !/bytewave\.consultancy|www\.w3\.org/i.test(a));
const links = [
  ...new Set(attrs.filter((a) => /^href="https?:\/\//i.test(a) && !/bytewave\.consultancy/.test(a))),
];
const styles = fs
  .readdirSync(path.join(PUB, "assets", "css"))
  .map((f) => read("public", "assets", "css", f))
  .join("");
const client = fs
  .readdirSync(path.join(PUB, "assets", "js"))
  .map((f) => read("public", "assets", "js", f))
  .join("");
check("no tag loads a resource from another origin", remote.length === 0, remote.slice(0, 3).join(" "));
const social = docs.join("").match(/<a href="https?:\/\/[^"]+"[^>]*>/g) || [];
check(
  "outbound links carry rel and target",
  social.every((a) => /rel="[^"]*(noopener|me)/.test(a) && /target="_blank"/.test(a)),
  social.find((a) => !/rel=/.test(a) || "") || "none"
);
check("outbound set is small and expected", links.length <= 4, links.join(" "));
check(
  "client code stores nothing in the browser",
  !/localStorage|sessionStorage|indexedDB|document\.cookie|caches\.open|navigator\.serviceWorker/.test(client)
);
check("stylesheets reference no remote url", !/url\(["']?https?:\/\//i.test(styles));
check(
  "assets content-versioned",
  /assets\/js\/core\.js\?v=[0-9a-f]{8}/.test(read("public", "services", "index.html"))
);

const sources = [
  ...fs.readdirSync(path.join(PUB, "assets", "js")).map((f) => read("public", "assets", "js", f)),
  ...fs.readdirSync(path.join(PUB, "assets", "css")).map((f) => read("public", "assets", "css", f)),
  ...fs.readdirSync(path.join(ROOT, "server", "lib")).map((f) => read("server", "lib", f)),
  read("server", "index.js"),
  ...fs.readdirSync(path.join(ROOT, "tools")).map((f) => read("tools", f)),
  ...fs.readdirSync(path.join(ROOT, "src", "partials")).map((f) => read("src", "partials", f)),
  ...fs.readdirSync(path.join(ROOT, "src", "pages")).map((f) => read("src", "pages", f)),
  read("src", "admin.html"),
];
const code = sources.join("\n").replace(/https?:\/\/[^\s"'`)]+/g, "");
check(
  "no comments anywhere in code",
  !/(<!--|\/\*|(?:^|[^:"'`\\])\/\/\s*[A-Za-z])/.test(code),
  (code.match(/(<!--|\/\*|(?:^|[^:])\/\/[ \t]*[A-Za-z][^\n]{0,40})/) || [""])[0].trim()
);
check(
  "no docs files in the repo",
  !fs.readdirSync(ROOT).some((f) => f.endsWith(".md")) &&
    !exists("docs") &&
    !fs.readdirSync(PUB).some((f) => f.endsWith(".md"))
);
check(
  "env template lists every secret",
  [
    "SITE_ORIGIN",
    "SESSION_SECRET",
    "OTP_PEPPER",
    "ADMIN_EMAILS",
    "GOOGLE_CLIENT_ID",
    "SMTP_HOST",
    "SMS_ACCOUNT_SID",
    "AUTH_REQUIRE_SECOND_FACTOR",
  ].every((k) => read(".env.example").includes(k + "="))
);
check(
  "gitignore hides env and private data",
  /\.env\b/.test(read(".gitignore")) && /server\/data/.test(read(".gitignore"))
);
check(
  "private store empty at HEAD",
  !exists("server", "data", "private", "leads.json") ||
    JSON.parse(read("server", "data", "private", "leads.json")).length === 0
);
check(
  "package scripts wired",
  ["build", "start", "dev", "test", "secret"].every((s) => read("package.json").includes(`"${s}"`))
);

process.exit(report("configuration & build output"));
