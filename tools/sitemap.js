import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public");
const SITE = (process.env.SITE_ORIGIN || "https://bytewave.consultancy").replace(/\/$/, "");

const STATIC = [
  "/",
  "/services",
  "/solutions",
  "/work",
  "/pricing",
  "/testimonials",
  "/about",
  "/contact",
  "/security",
  "/privacy",
];
const blog = JSON.parse(readFileSync(join(OUT, "content", "blog.json"), "utf8"));
const posts = blog.posts.filter((p) => p.state !== "draft");

const xml = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...STATIC.map(
    (p) =>
      `  <url><loc>${SITE}${p === "/" ? "/" : p + "/"}</loc><changefreq>${p === "/" ? "weekly" : "monthly"}</changefreq></url>`
  ),
  `  <url><loc>${SITE}/blog/</loc><changefreq>daily</changefreq></url>`,
  ...posts.map(
    (p) =>
      `  <url><loc>${SITE}${p.static ? "/blog/" + p.slug + "/" : "/blog/post/?slug=" + p.slug}</loc><lastmod>${p.date}</lastmod><changefreq>yearly</changefreq></url>`
  ),
  "</urlset>",
].join("\n");

writeFileSync(join(OUT, "sitemap.xml"), xml + "\n");
writeFileSync(
  join(OUT, "robots.txt"),
  [
    "User-agent: *",
    "Allow: /",
    "Disallow: /admin/",
    "Disallow: /api/",
    "",
    `Sitemap: ${SITE}/sitemap.xml`,
    "",
  ].join("\n")
);

console.log(`sitemap.xml: ${STATIC.length + 1} pages + ${posts.length} notes · robots.txt written`);
if (!existsSync(join(OUT, "index.html")))
  console.warn("note: public/index.html missing — run tools/build.js first");
