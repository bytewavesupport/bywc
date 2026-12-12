import { PAGES } from "./pages.js";

const clean = (value = "") => String(value).replace(/\s+/g, " ").trim();

const stripTags = (html = "") =>
  clean(
    String(html)
      .replace(/<[^>]+>/g, " ")
      .replace(/&[a-z#0-9]+;/gi, " ")
  );

export function buildLlms({ origin, site, posts, faqs }) {
  const base = String(origin || "").replace(/\/$/, "");
  const contact = site?.contact || {};
  const published = (posts || []).filter((post) => post.state !== "draft");
  const lines = [];

  lines.push("# ByteWave Consultancy");
  lines.push("");
  lines.push(
    "> ByteWave Consultancy (BYWC) designs, builds and runs production automation for operations-critical work: AI agents, system integration, workflow engineering and platform development for healthcare, real estate, logistics and fintech teams."
  );
  lines.push("");

  if (contact.email) {
    lines.push(`Contact: ${contact.email}${contact.phone ? ` · ${contact.phone}` : ""}`);
    lines.push("");
  }

  lines.push("## Pages");
  lines.push("");
  for (const page of PAGES) {
    if (page.robots === "noindex" || page.page === "post") continue;
    const url = `${base}${page.path === "/" ? "" : page.path}/`;
    lines.push(`- [${page.title.split(" — ")[0].split(" | ")[0]}](${url}): ${clean(page.desc)}`);
  }
  lines.push("");

  if (published.length) {
    lines.push("## Field notes");
    lines.push("");
    for (const post of published) {
      lines.push(`- [${clean(post.title)}](${base}/blog/${post.slug}/): ${clean(post.excerpt)}`);
    }
    lines.push("");
  }

  if (faqs?.length) {
    lines.push("## Questions we get asked");
    lines.push("");
    for (const item of faqs) {
      lines.push(`- **${clean(item.q)}** ${clean(item.a)}`);
    }
    lines.push("");
  }

  lines.push("## Optional");
  lines.push("");
  lines.push(`- [Full site as markdown](${base}/markdown.md)`);
  lines.push(`- [Privacy and browser data policy](${base}/privacy/)`);
  lines.push(`- [Security posture](${base}/security/)`);
  lines.push("");

  return lines.join("\n");
}

export function buildMarkdown({ origin, site, posts, faqs }) {
  const base = String(origin || "").replace(/\/$/, "");
  const contact = site?.contact || {};
  const published = (posts || []).filter((post) => post.state !== "draft");
  const out = [];

  out.push("# ByteWave Consultancy");
  out.push("");
  out.push(
    "Automation engineering for operations-critical work — AI agents, integrations, workflow systems and platform builds."
  );
  out.push("");

  out.push("## Site map");
  out.push("");
  for (const page of PAGES) {
    if (page.robots === "noindex" || page.page === "post") continue;
    out.push(
      `- [${page.title.split(" — ")[0].split(" | ")[0]}](${base}${page.path === "/" ? "" : page.path}/) — ${clean(page.desc)}`
    );
  }
  out.push("");

  if (contact.email) {
    out.push("## Contact");
    out.push("");
    out.push(`- General: ${contact.email}`);
    if (contact.phone) out.push(`- Phone: ${contact.phone}`);
    if (contact.hours) out.push(`- Hours: ${contact.hours}`);
    for (const location of contact.locations || []) out.push(`- Office: ${clean(location)}`);
    out.push("");
  }

  if (published.length) {
    out.push("## Field notes");
    out.push("");
    for (const post of published) {
      out.push(`### ${clean(post.title)}`);
      out.push("");
      out.push(`${clean(post.excerpt)}`);
      out.push("");
      out.push(
        `Topic: ${clean(post.topic)} · ${clean(post.date)} · ${post.read || 5} min read · [Read the note](${base}/blog/${post.slug}/)`
      );
      out.push("");
      const body = stripTags(post.body || "");
      if (body) {
        out.push(body);
        out.push("");
      }
    }
  }

  if (faqs?.length) {
    out.push("## Frequently asked questions");
    out.push("");
    for (const item of faqs) {
      out.push(`**${clean(item.q)}**`);
      out.push("");
      out.push(clean(item.a));
      out.push("");
    }
  }

  out.push("---");
  out.push("");
  out.push(`Generated ${new Date().toISOString().slice(0, 10)} from live site content.`);
  out.push("");

  return out.join("\n");
}
