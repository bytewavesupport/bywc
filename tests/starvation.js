import { startSite, require } from "./dom-server.js";

const { JSDOM } = require("jsdom");

const { base: URL, stop } = await startSite({});
let pass = 0;
let fail = 0;
const t = (n, ok, x = "") => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${n}${ok ? "" : "\n         → " + String(x).slice(0, 160)}`);
  ok ? pass++ : fail++;
};

console.log("\nanimation loop cannot starve the main thread\n");

const watchdog = setTimeout(() => {
  console.log("  FAIL main thread starved — the canvas loop never yields (no timers ran in 8s)");
  console.log("\n  0 passed, 1 failed\n");
  process.exit(1);
}, 8000);

const dom = await JSDOM.fromURL(URL, {
  runScripts: "dangerously",
  resources: "usable",
  pretendToBeVisual: true,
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
        win.__observer = this;
      }
      observe() {
        this.cb([{ isIntersecting: false, target: dom.window.document.createElement("div") }], this);
      }
      unobserve() {}
      disconnect() {}
    };
    win.requestAnimationFrame = (cb) => win.setTimeout(() => cb(win.performance.now()), 16);
    win.cancelAnimationFrame = (id) => win.clearTimeout(id);
    win.scrollTo = () => {};
    win.fetch = (input, init) =>
      fetch(new URL2(input, win.location.href), { ...init, headers: { ...(init?.headers || {}) } });
    const URL2 = (a, b) => new (require("node:url").URL)(a, b);
  },
});

await new Promise((r) => setTimeout(r, 1500));

clearTimeout(watchdog);
const doc = dom.window.document;
t("hero animation is running against an off-screen canvas", !!dom.window.__observer, "observer not created");

let beats = 0;
const ticker = dom.window.setInterval(() => beats++, 20);
await new Promise((r) => setTimeout(r, 400));
dom.window.clearInterval(ticker);
t(
  "timers keep firing while the canvas is off-screen",
  beats >= 8,
  `${beats} ticks in 400ms (need ≥8; a tight await loop starves them)`
);

let raf = 0;
const rafTick = () => {
  raf++;
  if (raf < 40) dom.window.requestAnimationFrame(rafTick);
};
dom.window.requestAnimationFrame(rafTick);
await new Promise((r) => setTimeout(r, 400));
t("animation frames keep flowing", raf >= 8, `${raf} frames in 400ms`);

const canClick = await new Promise((res) => {
  dom.window.setTimeout(
    () => res(typeof dom.window.document.querySelector(".hero__actions a")?.click === "function"),
    50
  );
});
t("event handlers remain dispatchable", canClick);

console.log(`\n  ${pass} passed, ${fail} failed\n`);
dom.window.close();
stop();
process.exit(fail ? 1 : 0);
