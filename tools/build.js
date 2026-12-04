import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
const OUT = join(ROOT, "public");
const SITE = (process.env.SITE_ORIGIN || "https://bytewave.consultancy").replace(/\/$/, "");
const BASE = (process.env.SITE_BASE || "").replace(/\/$/, "");

const PAGES = [
  {
    page: "index",
    path: "/",
    title: "ByteWave Consultancy — AI & automation engineering for operations-critical workflows",
    desc: "BYWC designs, builds and supports production automation: AI agents, system integrations and workflow engineering for healthcare, real estate, logistics and fintech teams.",
    scripts: ["home.js"],
  },
  {
    page: "services",
    path: "/services",
    title: "Automation & development services — BYWC",
    desc: "Discovery through run-state support: workflow automation, AI agents, system integration, platform development, data pipelines and security reviews.",
  },
  {
    page: "solutions",
    path: "/solutions",
    title: "Industry solutions — healthcare, real estate, logistics, fintech | BYWC",
    desc: "Reference automations and compliance-aware architecture for six operating environments, from patient intake to listing syndication.",
  },
  {
    page: "work",
    path: "/work",
    title: "Selected work — automation case studies | BYWC",
    desc: "Case studies with measured outcomes: hours returned, error rates, cycle times and payback periods from live BYWC deployments.",
  },
  {
    page: "pricing",
    path: "/pricing",
    title: "Engagement models & pricing — BYWC",
    desc: "Three ways to work with BYWC: Automation Audit, Platform Build and Fractional Automation Partner. Fixed scope, named deliverables, transparent ownership.",
  },
  {
    page: "testimonials",
    path: "/testimonials",
    title: "What clients say — BYWC results & reviews",
    desc: "Feedback from operations, clinical, property and engineering leaders running BYWC automations in production.",
    scripts: ["testimonials.js"],
  },
  {
    page: "about",
    path: "/about",
    title: "About BYWC — the automation partner behind the workflows",
    desc: "ByteWave Consultancy: engineers and automation specialists who ship into production and stay for run-state.",
  },
  {
    page: "blog",
    path: "/blog",
    title: "Field notes — automation, AI agents & integration patterns | BYWC",
    desc: "Practical write-ups on workflow automation, AI agent design, healthcare and real estate integrations and build-versus-buy calls. Searchable and filterable.",
    scripts: ["blog.js"],
  },
  {
    page: "post",
    path: "/blog/post",
    title: "Field note | BYWC",
    desc: "A BYWC field note on automation architecture, AI agents and integration engineering.",
    scripts: ["article.js"],
  },
  {
    page: "contact",
    path: "/contact",
    title: "Reach out — book an automation audit | BYWC",
    desc: "Tell us what is repetitive, error-prone or manual. We map it, price it and tell you honestly whether automation pays.",
    scripts: ["contact.js"],
  },
  {
    page: "security",
    path: "/security",
    title: "Security & data handling — BYWC",
    desc: "How BYWC handles credentials, protected health information, admin access and client infrastructure: controls, posture and disclosure policy.",
  },
  {
    page: "privacy",
    path: "/privacy",
    title: "Privacy — no local storage, no trackers | BYWC",
    desc: "BYWC's browser data policy: no cookies, no local storage, no third-party trackers on this website, and what the admin portal stores.",
  },
  {
    page: "notfound",
    path: "/404",
    file: "404.html",
    title: "Page not found — BYWC",
    desc: "That route does not exist on bytewave.consultancy.",
    robots: "noindex",
  },
];

const ROUTES = PAGES.map((p) => p.path).filter((p) => p !== "/");

const CSP_PUBLIC = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

const CSP_ADMIN = CSP_PUBLIC.replace("; ", "; frame-ancestors 'none'; ");

const read = (p) => readFileSync(p, "utf8");
const readJSON = (p) => JSON.parse(readFileSync(p, "utf8"));
const { cardHtml, rowHtml, reviewHtml, articleHtml, topicChips, industryChips } = await import("./render.js");

const CONTENT = join(OUT, "content");
const blogStore = readJSON(join(CONTENT, "blog.json"));
blogStore.posts.forEach((p) => (p.static = true));
writeFileSync(join(CONTENT, "blog.json"), JSON.stringify(blogStore, null, 2) + "\n");
const REVIEW_STORE = readJSON(join(CONTENT, "testimonials.json"));
const published = blogStore.posts.filter((p) => p.state !== "draft");
const fill = (tpl, vars) => Object.entries(vars).reduce((s, [k, v]) => s.split(`{{${k}}}`).join(v), tpl);
const hash = (rel) =>
  createHash("sha256")
    .update(readFileSync(join(OUT, rel)))
    .digest("hex")
    .slice(8, 16);
const asset = (rel) => `/${rel}?v=${hash(rel)}`;

function replaceInner(html, id, inner) {
  const at = html.indexOf(`id="${id}"`);
  if (at < 0) return html;
  const open = html.indexOf(">", at);
  const tag = /<([a-z0-9]+)/i.exec(html.slice(html.lastIndexOf("<", at), at));
  const name = tag ? tag[1].toLowerCase() : "div";
  const re = new RegExp(`<${name}\\b|</${name}>`, "gi");
  let depth = 1, end = -1, m;
  re.lastIndex = open + 1;
  while ((m = re.exec(html))) {
    if (m[0][1] === "/") {
      depth--;
      if (!depth) { end = m.index; break; }
    } else depth++;
  }
  if (end < 0) return html;
  return html.slice(0, open + 1) + inner + html.slice(end);
}

function hydrate(page, doc) {
  const B = BASE;
  if (page.page === "index") {
    doc = replaceInner(doc, "homeTestimonials", REVIEW_STORE.slice(0, 3).map((t) => reviewHtml(t)).join(""));
    doc = replaceInner(doc, "homePosts", published.slice(0, 3).map((p) => cardHtml(p, B)).join(""));
  }
  if (page.page === "blog") {
    doc = replaceInner(doc, "bGrid", published.slice(0, 6).map((p) => cardHtml(p, B)).join(""));
    doc = replaceInner(doc, "bList", "");
    doc = replaceInner(doc, "bTopics", topicChips(published, B));
    doc = replaceInner(doc, "bPopular", topicChips(published, B).split("</button>").slice(0, 6).join("</button>") + "</button>");
    doc = doc.replace(/<span class="chip" id="bTotal">[^<]*<\/span>/, `<span class="chip" id="bTotal">${published.length} notes</span>`);
    doc = doc.replace(/<span id="bResultsInfo">[^<]*<\/span>/, `<span id="bResultsInfo">${published.length} notes · showing ${Math.min(6, published.length)}</span>`);
  }
  if (page.page === "testimonials") {
    doc = replaceInner(doc, "tGrid", REVIEW_STORE.map((t) => reviewHtml(t)).join(""));
    doc = replaceInner(doc, "tIndustries", industryChips(REVIEW_STORE));
    doc = doc.replace(/<span id="tCount">[^<]*<\/span>/, `<span id="tCount">${REVIEW_STORE.length} of ${REVIEW_STORE.length} published reviews</span>`);
  }
  return doc;
}

function headHtml(page) {
  const scripts = (page.scripts || [])
    .map((n) => `    <script defer src="${asset(`assets/js/${n}`)}"></script>`)
    .join("\n");
  return fill(read(join(SRC, "partials", "head.html")), {
      TITLE: page.title,
      DESC: page.desc,
      CANONICAL: SITE + page.path + (page.path === "/" ? "" : "/"),
      ROBOTS: page.robots || "index,follow",
      CSP: CSP_PUBLIC,
      MARK: asset("assets/img/mark.svg"),
      FONTS: asset("assets/fonts/fonts.css"),
      TOKENS: asset("assets/css/00-tokens.css"),
      BASE_CSS: asset("assets/css/10-base.css"),
      LAYOUT: asset("assets/css/20-layout.css"),
      COMPONENTS: asset("assets/css/30-components.css"),
      PAGES: asset("assets/css/40-pages.css"),
      SCRIPTS: scripts,
      PREFIX: BASE,
      CORE: asset("assets/js/core.js"),
      PROBE: asset("assets/js/probe.js"),
  });
}

function shell(page, body) {
  return [headHtml(page), fill(read(join(SRC, "partials", "header.html")), {}), body.trim(), read(join(SRC, "partials", "footer.html")).trim()].join("\n");
}

function layout(page) {
  return shell(page, read(join(SRC, "pages", `${page.page}.page.html`)));
}

function resolveHrefs(doc) {
  const slashed = ROUTES.reduce(
    (d, route) =>
      d
        .split(`href="${route}"`)
        .join(`href="${route}/"`)
        .split(`href="${route}?`)
        .join(`href="${route}/?`)
        .split(`href="${route}#`)
        .join(`href="${route}/#`),
    doc
  );
  return BASE ? slashed.replace(/\b(href|src)="\/(?!\/)/g, `$1="${BASE}/`) : slashed;
}

const targets = [];
const only = process.argv.slice(2);

for (const page of PAGES) {
  if (only.length && !only.includes(page.page)) continue;
  const file =
    page.file ?? join(OUT, page.path === "/" ? "index.html" : join(page.path.slice(1), "index.html"));
  const out = page.file ? join(OUT, page.file) : file;
  mkdirSync(dirname(out), { recursive: true });
  const html = resolveHrefs(hydrate(page, layout(page)));
  writeFileSync(out, html + "\n");
  targets.push(out.replace(OUT + "/", ""));
  if (page.page === "blog") {
    for (const post of published) {
      const pageDoc = resolveHrefs(
        shell(
          { ...page, title: `${post.title} — BYWC`, desc: post.excerpt.slice(0, 155), path: `/blog/${post.slug}`, scripts: [] },
          articleHtml(post, published, BASE)
        )
      );
      const dir = join(OUT, "blog", post.slug);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "index.html"), pageDoc + "\n");
    }
    console.log(`  static notes: ${published.length}`);
  }
}

const adminOut = join(OUT, "admin", "index.html");
mkdirSync(dirname(adminOut), { recursive: true });
writeFileSync(
  adminOut,
  resolveHrefs(fill(read(join(SRC, "admin.html")), {
    CSP: CSP_ADMIN,
    TOKENS: asset("assets/css/00-tokens.css"),
    ADMIN_CSS: asset("assets/css/50-admin.css"),
    ADMIN_JS: asset("assets/js/admin.js"),
    PREFIX: BASE,
  })) + "\n"
);
targets.push("admin/index.html");

console.log(`built ${targets.length} files`);
