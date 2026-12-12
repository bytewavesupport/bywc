import fs from "node:fs";
import { spawn } from "node:child_process";

const CHROME = "/opt/playwright-browsers/chromium-1209/chrome-linux64/chrome";
const URL = process.argv[2] || "http://localhost:3000/";
const PORT = 9411;
const PROFILE = "/tmp/njs-" + process.pid;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync("shots/nojs", { recursive: true });
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    "--window-size=1280,900",
    "about:blank",
  ],
  { stdio: "ignore" }
);

let wsUrl;
for (let i = 0; i < 60; i++) {
  try {
    const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    wsUrl = (l.find((t) => t.type === "page") || {}).webSocketDebuggerUrl;
    if (wsUrl) break;
  } catch {}
  await wait(250);
}
if (!wsUrl) {
  console.log("FAIL no debugger target");
  chrome.kill();
  process.exit(1);
}

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});
let seq = 0;
const open = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && open.has(m.id)) {
    open.get(m.id)(m);
    open.delete(m.id);
  }
};
const send = (method, params = {}) =>
  new Promise((res) => {
    const id = ++seq;
    open.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });

await send("Page.enable");
await send("Runtime.enable");
await send("Network.enable");
await send("Network.setBlockedURLs", { urls: ["*assets/js/*"] });
await send("Emulation.setDeviceMetricsOverride", {
  width: 1280,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
});

const expr = `(() => {
  const q = (s) => document.querySelector(s);
  const v = (s) => { const e = q(s); if (!e) return "missing"; const cs = getComputedStyle(e); const b = e.getBoundingClientRect(); return (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) < 0.05 || b.height === 0) ? ("hidden:" + cs.opacity + "/" + Math.round(b.height)) : "visible"; };
  return JSON.stringify({
    cls: document.documentElement.className,
    jsLoaded: !!(window.BYWC),
    posts: document.querySelectorAll(".post-card").length,
    reviews: document.querySelectorAll(".t-card").length,
    hero: v(".hero h1"), canvas: v("#heroCanvas"), features: v(".grid-3 .card"), proof: v(".stats-row"),
    voices: v("#homeTestimonials"), notes: v("#homePosts"), cta: v(".cta-band"), footer: v(".site-footer"),
    hiddenReveals: [...document.querySelectorAll(".reveal")].filter((e) => parseFloat(getComputedStyle(e).opacity) < 0.2).length,
    reveals: document.querySelectorAll(".reveal").length,
    details: document.querySelectorAll("details.menu").length,
    firstDetailsOpenable: (() => { const d = document.querySelector("details.menu"); if (!d) return "none"; d.open = true; return getComputedStyle(d.querySelector(".menu__panel")).visibility; })(),
    links: document.querySelectorAll("a[href]").length,
  });
})()`;

const results = [];
let failCount = 0;
const check = (name, ok, extra) => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  → " + extra}`);
  if (!ok) failCount++;
};

for (const [route, want] of [
  ["", "home"],
  ["blog/", "blog"],
  ["testimonials/", "reviews"],
  ["blog/fhir-without-a-600k-project/", "article"],
  ["contact/", "contact"],
  ["solutions/", "solutions"],
]) {
  await send("Page.navigate", { url: URL.replace(/\/$/, "") + "/" + route });
  await wait(1600);
  const res = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
  const val = res.result && (res.result.value ?? (res.result.result && res.result.result.value));
  if (!val) {
    console.log(`  ${route || "/"}: eval returned`, JSON.stringify(res).slice(0, 200));
    failCount++;
    continue;
  }
  const d = JSON.parse(val);
  results.push([want, d]);
  console.log(
    `\n[${want}] jsLoaded=${d.jsLoaded} html.class=${d.cls} reveals-hidden=${d.hiddenReveals}/${d.reveals}`
  );
  console.log(
    "   hero=" + d.hero,
    "features=" + d.features,
    "proof=" + d.proof,
    "cta=" + d.cta,
    "footer=" + d.footer
  );
  check(
    `${want}: site JS blocked`,
    d.jsLoaded === false && d.cls === "no-js",
    `jsLoaded=${d.jsLoaded} cls=${d.cls}`
  );
  check(`${want}: nothing hidden by reveal animation`, d.hiddenReveals === 0, d.hiddenReveals + " hidden");
  if (want === "home") {
    check("home: notes server-rendered", d.posts >= 3, d.posts);
    check("home: reviews server-rendered", d.reviews >= 3, d.reviews);
    check("home: hero canvas present", d.canvas === "visible", d.canvas);
    check(
      "home: dropdown opens without JS (native details)",
      d.firstDetailsOpenable === "visible",
      d.firstDetailsOpenable
    );
  }
  if (want === "blog") check("blog: cards server-rendered", d.posts >= 6, d.posts);
  if (want === "reviews") check("reviews: cards server-rendered", d.reviews >= 8, d.reviews);
  check(`${want}: page has real links`, d.links >= 20, d.links);
  await send("Page.captureScreenshot", { format: "png" }).then((s) =>
    fs.writeFileSync(`shots/nojs/${want}.png`, Buffer.from(s.result.data, "base64"))
  );
}

console.log(`\n  ${failCount ? failCount + " failure(s)" : "site fully usable with JavaScript blocked"}\n`);
ws.close();
chrome.kill();
setTimeout(() => fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }), 400);
const code = failCount ? 1 : 0;
setTimeout(() => process.exit(code), 700);
