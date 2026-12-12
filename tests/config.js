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
  configured ? !!process.env.ADMIN_EMAIL : !!read(".env.example").match(/^ADMIN_EMAIL=\S+/m),
  "set ADMIN_EMAIL or nobody can sign in"
);
check(
  "allowlist addresses valid",
  !configured || /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(process.env.ADMIN_EMAIL || "")
);

for (const f of ["blog.json", "testimonials.json", "site.json", "faqs.json"]) {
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

const indexHtml = read("public", "index.html");
const blogHtml = read("public", "blog", "index.html");
const revHtml = read("public", "testimonials", "index.html");
const cssAll = fs
  .readdirSync(path.join(PUB, "assets", "css"))
  .map((f) => read("public", "assets", "css", f))
  .join("");
const jsAll = fs
  .readdirSync(path.join(PUB, "assets", "js"))
  .map((f) => read("public", "assets", "js", f))
  .join("");

const colourRamps = (
  cssAll
    .replace(/mask-image:[^;]+;/g, "")
    .match(/(?:background|background-image|border-image|color):[^;]*(?:linear|radial)-gradient[^;]*/g) || []
).filter((g) => !/1px,\s*transparent/.test(g) && !/45deg/.test(g) && !/transparent 50%/.test(g));
check("no colour gradients remain", colourRamps.length === 0, colourRamps[0]);

const markupClasses = new Set();
for (const f of [
  ...fs.readdirSync(path.join(ROOT, "src", "pages")).map((x) => path.join(ROOT, "src", "pages", x)),
  path.join(ROOT, "src", "partials", "header.html"),
  path.join(ROOT, "src", "partials", "footer.html"),
  path.join(ROOT, "src", "admin.html"),
]) {
  for (const m of fs.readFileSync(f, "utf8").matchAll(/class="([^"$]+)"/g))
    m[1].split(/\s+/).forEach((c) => c && markupClasses.add(c));
}
const undefinedClasses = [...markupClasses].filter(
  (c) => !new RegExp("\\." + c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b").test(cssAll)
);
check("every markup class is styled", undefinedClasses.length === 0, undefinedClasses.join(","));
check(
  "layout primitives survived",
  [".wrap", ".section", ".grid-3", ".split", ".stack-lg", ".sec-head"].every((c) => cssAll.includes(c + " {"))
);
check(
  "footer is styled",
  cssAll.includes(".site-footer") && cssAll.includes(".footer-lead") && cssAll.includes(".footer-top")
);
check(
  "content has inner gutters",
  /--gutter: clamp\(1\.35rem/.test(cssAll) && cssAll.includes("padding-inline: var(--gutter)")
);
check("sections breathe", /padding-block: clamp\(4\.5rem/.test(cssAll));
check(
  "line length is capped",
  cssAll.includes("--measure:") &&
    cssAll.includes("--lead-measure:") &&
    cssAll.includes("max-width: var(--measure)")
);
check("touch targets grow on phones", cssAll.includes("min-height: 44px"));

const staticPosts = fs
  .readdirSync(path.join(PUB, "blog"))
  .filter((d) => exists("public", "blog", d, "index.html") && d !== "post" && d !== "index.html");
check(
  "home ships server-rendered notes and reviews",
  /id="homePosts"[\s\S]*?post-card/.test(indexHtml) && /id="homeTestimonials"[\s\S]*?t-card/.test(indexHtml)
);
check(
  "blog list ships server-rendered cards",
  (blogHtml.match(/card card--hover post-card/g) || []).length >= 6,
  (blogHtml.match(/post-card/g) || []).length
);
check("reviews ship server-rendered", (revHtml.match(/card card--hover t-card/g) || []).length >= 8);
check("every published note has a static page", staticPosts.length >= 8, staticPosts.join(","));
check(
  "static note pages carry real prose",
  /class="prose"/.test(read("public", "blog", "build-buy-or-glue", "index.html"))
);
check(
  "nav uses native details",
  (indexHtml.match(/<details class="menu"/g) || []).length === 3,
  (indexHtml.match(/<details[^>]*>/g) || []).join(" ")
);
check(
  "page frame inset on all four sides",
  /\.page\s*\{[\s\S]*?margin:\s*var\(--sheet-gap\)/.test(cssAll) && cssAll.includes("--sheet-gap:")
);
check("sheet tokens defined inside :root", /:root\s*\{[\s\S]*--sheet-gap:/.test(cssAll));
check(
  "smooth scroll is opt-in, not global",
  !/html\s*\{[\s\S]{0,200}scroll-behavior:\s*smooth/.test(cssAll) && cssAll.includes("scroll-padding")
);
check(
  "reveals only hide under .js",
  !new RegExp("\n\\.reveal \\{").test(cssAll) && cssAll.includes(".js .reveal")
);
check(
  "probe script flips the html class",
  exists("public", "assets", "js", "probe.js") &&
    /classList\.remove\("no-js"\)/.test(read("public", "assets", "js", "probe.js"))
);
check(
  "fonts use relative urls so any base works",
  !/url\(['"]?\//.test(read("public", "assets", "fonts", "fonts.css"))
);
const allViews = pages.map((f) => read("public", f)).join("");
check(
  "dark palette fully replaced everywhere",
  !/#080a10|#4dd8ff|#7a5cff|#ff7a50|#08101a|#070911/i.test(allViews + cssAll + jsAll),
  (allViews + cssAll + jsAll).match(/#080a10|#4dd8ff|#7a5cff|#ff7a50|#08101a|#070911/i)?.[0]
);
check(
  "brand palette present",
  ["#244b62", "#1c7f55", "#1f2434", "#dee6ed", "#e4e2de"].every(
    (c) =>
      cssAll.toLowerCase().includes(c) ||
      read("public", "assets", "css", "00-tokens.css").toLowerCase().includes(c)
  )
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
const strip = (src) =>
  src
    .replace(/`(?:\\.|[^`\\])*`/gs, " ")
    .replace(/"(?:\\.|[^"\\])*"/gs, " ")
    .replace(/'(?:\\.|[^'\\])*'/gs, " ");
const code = sources
  .map(strip)
  .join("\n")
  .replace(/https?:\/\/[^\s"'`)]+/g, "");
const commentHit = code.match(/<!--|\/\*|(?:^|[^:"'`\\])\/\/\s*[A-Za-z]/);
check(
  "machine-readable files are built",
  exists("public", "llms.txt") && exists("public", "markdown.md"),
  "run: npm run build"
);
const markdownFiles = [];
for (const dir of [ROOT]) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath ?? entry.path, entry.name);
    if (full.split(path.sep).some((part) => part === "node_modules" || part === ".git")) continue;
    if (entry.isFile() && entry.name.endsWith(".md")) markdownFiles.push(path.relative(ROOT, full));
  }
}
check(
  "the only markdown file is the generated one",
  markdownFiles.length === 1 && markdownFiles[0] === path.join("public", "markdown.md"),
  markdownFiles.join(", ")
);
const servedFiles = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(html|js|css|json|txt|md|xml)$/i.test(entry.name)) servedFiles.push(full);
  }
};
walk(PUB);
const servedText = servedFiles.map((file) => fs.readFileSync(file, "utf8")).join("\n");
const secretPatterns = [
  /SESSION_SECRET\s*=/,
  /OTP_PEPPER\s*=/,
  /ADMIN_PASSWORD\s*=/,
  /TURSO_AUTH_TOKEN/,
  /scrypt\$/,
  /libsql:\/\//,
  /otpauth:\/\/totp/,
  /BEGIN [A-Z ]*PRIVATE KEY/,
];
const leaked = secretPatterns.filter((pattern) => pattern.test(servedText));
check("no secret material in anything the site serves", leaked.length === 0, leaked.map(String).join(" "));
check(
  "llms.txt follows the spec shape",
  read("public", "llms.txt").startsWith("# ") && read("public", "llms.txt").includes("## Pages")
);
check(
  "env template lists every secret",
  [
    "SITE_ORIGIN",
    "SESSION_SECRET",
    "OTP_PEPPER",
    "ADMIN_EMAIL",
    "ADMIN_PASSWORD",
    "TURSO_DATABASE_URL",
    "SMTP_HOST",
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
  ["build", "start", "dev", "test", "secret", "backup"].every((s) => read("package.json").includes(`"${s}"`))
);

process.exit(report("configuration & build output"));
