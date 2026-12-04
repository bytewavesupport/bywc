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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(path) {
  const vc = new VirtualConsole();
  const errors = [];
  vc.on("jsdomError", (e) => {
    const m = String(e.message || e);
    if (!/Could not parse CSS/.test(m)) errors.push(m);
  });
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
  await wait(2600);
  const doc = dom.window.document;
  const fire = (el, type = "input") => el.dispatchEvent(new dom.window.Event(type, { bubbles: true }));
  return { dom, doc, win: dom.window, fire, errors };
}

console.log("\ninteraction\n");

const blog = await open("/blog/");
const { doc, fire, win } = blog;
const search = doc.querySelector("#bSearch");

search.value = "fhir";
fire(search);
await wait(700);
const hits = [...doc.querySelectorAll("#bGrid h3")].map((h) => h.textContent);
t("search narrows to matches", hits.length === 1 && /FHIR/i.test(hits[0]), hits.join(" | "));
t("search highlights the term", doc.querySelector("#bGrid mark") !== null);
t("search is shareable in the URL", /q=fhir/.test(win.location.search), win.location.search);

search.value = "zzzznotfound";
fire(search);
await wait(700);
t("no-match panel appears", doc.querySelector("#bEmpty").hidden === false);
t("grid emptied when nothing matches", doc.querySelectorAll("#bGrid .post-card").length === 0);
t("no-match state offers a way out", /Clear filters/.test(doc.querySelector("#bEmpty").textContent));

search.value = "";
fire(search);
await wait(700);
doc.querySelector('#bTopics button[data-topic="healthcare"]').click();
await wait(400);
const topics = [...doc.querySelectorAll("#bGrid em")].map((e) => e.textContent);
t(
  "topic chip isolates one topic",
  topics.length > 0 && topics.every((x) => x === "healthcare"),
  topics.join(",")
);
t(
  "chip reports pressed state",
  doc.querySelector('[data-topic="healthcare"]').getAttribute("aria-pressed") === "true"
);
t("topic is in the URL", /topic=healthcare/.test(win.location.search), win.location.search);

doc.querySelector("#bClear").click();
await wait(400);
t(
  "clear restores the full list",
  doc.querySelectorAll("#bGrid .post-card").length === 6,
  doc.querySelectorAll("#bGrid .post-card").length
);

doc.querySelector("#viewList").click();
await wait(400);
t(
  "list layout switches",
  doc.querySelectorAll("#bList .post-row").length > 0 && doc.querySelector("#bGrid").hidden === true
);
const beforeFirst = doc.querySelector("#bList h3")?.textContent;
doc.querySelector("#viewGrid").click();
await wait(300);
t(
  "card layout switches back",
  !doc.querySelector("#bGrid").hidden && doc.querySelectorAll("#bGrid .post-card").length === 6
);

doc.querySelector("#bSort").value = "oldest";
fire(doc.querySelector("#bSort"), "change");
await wait(400);
t(
  "sort changes the order",
  doc.querySelector("#bGrid h3").textContent !== beforeFirst,
  doc.querySelector("#bGrid h3").textContent
);
t("blog ran without errors", blog.errors.length === 0, blog.errors[0]);

const rev = await open("/testimonials/");
const chip = rev.doc.querySelector('#tIndustries button[data-ind="real-estate"]');
chip.click();
await wait(500);
const shown = rev.doc.querySelectorAll("#tGrid .t-card").length;
t("industry filter narrows results", shown > 0 && shown < 8, `${shown} of 8`);
t(
  "filtered counter reflects state",
  rev.doc.querySelector("#tCount").textContent.startsWith(`${shown} of 8`),
  rev.doc.querySelector("#tCount").textContent
);
chip.click();
await wait(400);
const box = rev.doc.querySelector("#tSearch");
box.value = "dashboard";
rev.fire(box);
await wait(600);
t(
  "review keyword search works",
  rev.doc.querySelectorAll("#tGrid .t-card").length === 1,
  rev.doc.querySelector("#tCount").textContent
);
box.value = "nothing matches this";
rev.fire(box);
await wait(600);
t(
  "review empty state appears",
  /0 of 8/.test(rev.doc.querySelector("#tCount").textContent) &&
    rev.doc.querySelector("#tGrid .empty") !== null,
  rev.doc.querySelector("#tCount").textContent
);

const form = await open("/contact/");
form.doc
  .querySelector("#leadForm")
  .dispatchEvent(new form.win.Event("submit", { bubbles: true, cancelable: true }));
await wait(700);
const flagged = [...form.doc.querySelectorAll("[data-err]")]
  .filter((e) => e.textContent.trim())
  .map((e) => e.dataset.err);
t("empty submit flags required fields", flagged.length >= 4, flagged.join(","));
t(
  "each message is actionable",
  flagged.every((f) => form.doc.querySelector(`[data-err="${f}"]`).textContent.length > 15),
  "message too terse"
);
const msg = form.doc.querySelector("#f-msg");
msg.value = "twelve chars";
form.fire(msg);
await wait(400);
t(
  "character counter reflects typing",
  form.doc.querySelector("#charCount").textContent === "12",
  form.doc.querySelector("#charCount").textContent
);
const email = form.doc.querySelector("#f-email");
email.value = "not-an-email";
form.fire(email);
form.doc
  .querySelector("#leadForm")
  .dispatchEvent(new form.win.Event("submit", { bubbles: true, cancelable: true }));
await wait(500);
t(
  "invalid email named specifically",
  /valid email/i.test(form.doc.querySelector('[data-err="email"]').textContent),
  form.doc.querySelector('[data-err="email"]').textContent
);

console.log(`\n  ${pass} passed, ${fail} failed\n`);
stop();
process.exit(fail ? 1 : 0);
