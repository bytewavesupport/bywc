import { startSite, require } from "./dom-server.js";

const { JSDOM, VirtualConsole } = require("jsdom");
const LIVE = process.env.LIVE_URL;

const hosted = LIVE
  ? await (async () => ({ base: LIVE, stop: () => {}, logs: () => "" }))()
  : await startSite({});
const BASE_URL = hosted.base;
const stop = hosted.stop;
console.log(LIVE ? `\nchecking deployed site ${LIVE}` : "checking local build");

let pass = 0,
  fail = 0;
const t = (name, ok, extra = "") => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "\n         → " + String(extra).slice(0, 170)}`);
  ok ? pass++ : fail++;
};

async function render(path) {
  const vc = new VirtualConsole();
  const errors = [];
  vc.on("jsdomError", (e) => {
    const m = String(e.message || e);
    if (!/Could not parse CSS/.test(m)) errors.push(m);
  });
  vc.on("error", (m) => errors.push(String(m)));
  const dom = await JSDOM.fromURL(BASE_URL.slice(0, -1) + path, {
    runScripts: "dangerously",
    resources: "usable",
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(win) {
      win.matchMedia = (q) => ({
        matches: false,
        media: q,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
      });
      win.IntersectionObserver = class {
        constructor(cb) {
          this.cb = cb;
        }
        observe(el) {
          this.cb([{ isIntersecting: true, target: el }], this);
        }
        unobserve() {}
        disconnect() {}
      };
      win.requestAnimationFrame = (cb) => win.setTimeout(() => cb(Date.now()), 16);
      win.cancelAnimationFrame = (id) => win.clearTimeout(id);
      win.scrollTo = () => {};
      win.fetch = (input, init) =>
        fetch(new URL(typeof input === "string" ? input : input.url, win.location.href), {
          ...init,
          headers: { ...(init?.headers || {}) },
        });
    },
  });
  await new Promise((r) => setTimeout(r, 2600));
  return { dom, doc: dom.window.document, errors };
}

console.log("\nrendered content\n");

for (const path of ["/", "/nope-does-not-exist", "/api/health"]) {
  const r = await fetch(BASE_URL.slice(0, -1) + path, { redirect: "manual" });
  t(
    `${path} sends CSP header`,
    (r.headers.get("content-security-policy") || "").includes("frame-ancestors 'none'"),
    r.headers.get("content-security-policy") || "none"
  );
  t(
    `${path} sends nosniff`,
    r.headers.get("x-content-type-options") === "nosniff",
    r.headers.get("x-content-type-options")
  );
  t(`${path} refuses framing`, r.headers.get("x-frame-options") === "DENY", r.headers.get("x-frame-options"));
}
const apiRes = await fetch(BASE_URL + "api/health");
t(
  "api responses are no-store",
  (apiRes.headers.get("cache-control") || "").includes("no-store"),
  apiRes.headers.get("cache-control")
);
const pageRes = await fetch(BASE_URL.slice(0, -1) + "/blog/");
const cc = pageRes.headers.get("cache-control") || "";
t("html revalidates within a minute", /max-age=0|max-age=60/.test(cc) && cc.includes("must-revalidate"), cc);
const assetRes = await fetch(BASE_URL.slice(0, -1) + "/assets/css/00-tokens.css", { headers: {} });
t(
  "hashed asset caches for a year",
  /max-age=31536000/.test(assetRes.headers.get("cache-control") || ""),
  assetRes.headers.get("cache-control")
);

const home = await render("/");
t("deployed: no script errors", home.errors.length === 0, home.errors[0]);
t(
  "home: client reviews rendered",
  home.doc.querySelectorAll("#homeTestimonials .t-card").length === 3,
  home.doc.querySelectorAll("#homeTestimonials *").length + " nodes"
);
t(
  "home: latest notes rendered",
  home.doc.querySelectorAll("#homePosts .post-card").length === 3,
  home.doc.querySelectorAll("#homePosts .post-card").length
);
t(
  "home: note links are single-prefixed",
  ![...home.doc.querySelectorAll("#homePosts a[href]")].some((a) =>
    /\/bywc\/bywc/.test(a.getAttribute("href"))
  ),
  home.doc.querySelector("#homePosts a[href]")?.getAttribute("href")
);
t("home: skeleton placeholders replaced", home.doc.querySelectorAll("#homePosts .skel").length === 0);
t("home: base meta present", home.doc.querySelector('meta[name="bywc-base"]') !== null);
t(
  "home: footer year stamped",
  new Date().getFullYear() === +home.doc.querySelector("[data-year]").textContent
);

const blog = await render("/blog/");
t("blog: no script errors", blog.errors.length === 0, blog.errors[0]);
t(
  "blog: six cards, not skeletons",
  blog.doc.querySelectorAll("#bGrid .post-card").length === 6 &&
    blog.doc.querySelectorAll("#bGrid .skel").length === 0,
  blog.doc.querySelectorAll("#bGrid .post-card").length
);
t(
  "blog: topic chips built",
  blog.doc.querySelectorAll("#bTopics button").length >= 5,
  blog.doc.querySelectorAll("#bTopics button").length
);
t(
  "blog: result summary computed",
  blog.doc.querySelector("#bResultsInfo").textContent.includes("notes"),
  blog.doc.querySelector("#bResultsInfo").textContent
);
t("blog: empty state hidden with results", blog.doc.querySelector("#bEmpty").hidden === true);
const href = blog.doc.querySelector("#bGrid .post-card h3 a")?.getAttribute("href");
t(
  "blog: post link resolves to a note",
  /^(\/bywc)?\/blog\/[a-z0-9-]+(\/|\/\?slug=[a-z0-9-]+)$/.test(href || ""),
  href
);
t("blog: load-more shown for larger index", blog.doc.querySelector("#bMore").hidden === false);

const post = await render("/blog/post/?slug=build-buy-or-glue");
t("article: no script errors", post.errors.length === 0, post.errors[0]);
t(
  "article: title from the store",
  post.doc.querySelector("#aTitle").textContent.includes("Build, buy, or glue"),
  post.doc.querySelector("#aTitle").textContent
);
t(
  "article: sections rendered",
  post.doc.querySelectorAll("#aBody h2").length >= 3,
  post.doc.querySelectorAll("#aBody h2").length
);
t(
  "article: toc matches headings",
  post.doc.querySelectorAll("#aToc a").length === post.doc.querySelectorAll("#aBody h2").length
);
t(
  "article: tags as chips",
  post.doc.querySelectorAll("#aTags .chip").length >= 2,
  post.doc.querySelectorAll("#aTags .chip").length
);
t("article: related notes filled", post.doc.querySelectorAll("#aRelated .post-card").length > 0);
t("article: no script injected by content", post.doc.querySelector("#aBody script") === null);
const missing = await render("/blog/post/?slug=not-a-real-note");
t(
  "article: unknown slug degrades clearly",
  /could not find/i.test(missing.doc.querySelector("#aTitle").textContent),
  missing.doc.querySelector("#aTitle").textContent
);

const reviews = await render("/testimonials/");
t("reviews: no script errors", reviews.errors.length === 0, reviews.errors[0]);
t(
  "reviews: all cards rendered",
  reviews.doc.querySelectorAll("#tGrid .t-card").length === 8,
  reviews.doc.querySelectorAll("#tGrid .t-card").length
);
t(
  "reviews: industry filters built",
  reviews.doc.querySelectorAll("#tIndustries button").length >= 4,
  reviews.doc.querySelectorAll("#tIndustries button").length
);
t(
  "reviews: counter rendered",
  /of 8/.test(reviews.doc.querySelector("#tCount").textContent),
  reviews.doc.querySelector("#tCount").textContent
);

console.log(`\n  ${pass} passed, ${fail} failed\n`);
stop();
process.exit(fail ? 1 : 0);
