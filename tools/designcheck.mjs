import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CHROME = "/opt/playwright-browsers/chromium-1209/chrome-linux64/chrome";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const URL = process.argv[2] || "http://localhost:3000/";
const PORT = 9557;
const PROFILE = "/tmp/dc-" + process.pid;
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    "--window-size=1440,900",
    "about:blank",
  ],
  { stdio: "ignore" }
);
const wait = (m) => new Promise((r) => setTimeout(r, m));
let u;
for (let i = 0; i < 60; i++) {
  try {
    const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    u = (l.find((t) => t.type === "page") || {}).webSocketDebuggerUrl;
    if (u) break;
  } catch {}
  await wait(250);
}
const ws = new WebSocket(u);
await new Promise((r) => (ws.onopen = r));
let n = 0;
const q = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && q.has(m.id)) {
    q.get(m.id)(m);
    q.delete(m.id);
  }
};
const send = (method, params = {}) =>
  new Promise((res) => {
    const id = ++n;
    q.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (q.has(id)) {
        q.delete(id);
        res({ timedOut: 1 });
      }
    }, 10000);
  });
const val = async (e) => {
  const r = await send("Runtime.evaluate", { expression: e, returnByValue: true });
  if (r.exceptionDetails)
    console.log(
      "   exc:",
      String(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
        .replace(/\\s+/g, " ")
        .slice(0, 130)
    );
  if (r.timedOut) console.log("   evaluate timed out");
  if (process.env.DBG) console.log("   RAW:", JSON.stringify(r).slice(0, 260));
  const v = r.result?.result?.value ?? r.result?.value;
  try {
    return typeof v === "string" ? JSON.parse(v) : v;
  } catch {
    return v;
  }
};
const lum = (c) => {
  const [r, g, b] = c.match(/[\d.]+/g).map(Number);
  const f = (x) => (x <= 129.2 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((m, k) => k - m);
  return ((x + 0.05) / (y + 0.05)).toFixed(2);
};

await send("Page.enable");
await send("Runtime.enable");

const PROBE = `(() => {
  const de = document.documentElement;
  const sheet = document.querySelector(".page").getBoundingClientRect();
  let minLeft = 1e4, minRight = 1e4, tightL = "", tightR = "";
  document.querySelectorAll("main h1, main h2, main h3, main p, main a, main li, main .card").forEach((el) => {
    if (!el.textContent.trim()) return;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || +cs.opacity === 0) return;
    const b = el.getBoundingClientRect();
    if (b.width < 4) return;
    const l = b.left - sheet.left, r = sheet.right - b.right;
    if (l < minLeft) { minLeft = l; tightL = el.tagName.toLowerCase() + "." + String(el.className).split(" ")[0]; }
    if (r < minRight) { minRight = r; tightR = el.tagName.toLowerCase() + "." + String(el.className).split(" ")[0]; }
  });
  if (!sheet) return JSON.stringify({ error: "no .page sheet" });
  const nav = document.querySelector(".bar__nav");
  const navItems = nav ? [...nav.querySelectorAll(".bar__link, .menu__btn")].map((e) => Math.round(e.getBoundingClientRect().height)) : [];
  const secs = [...document.querySelectorAll("main > section, main > .section, main > article")].map((s) => Math.round(s.getBoundingClientRect().height));
  const foot = document.querySelector(".site-footer");
  const fl = foot ? [...foot.querySelectorAll("a, h5, p")] : [];
  const taps = [...document.querySelectorAll("main a.btn, main .tab, .footer-col a")].map((e) => Math.round(e.getBoundingClientRect().height));
  const lead = document.querySelector(".lede") || document.querySelector("main p");
  return JSON.stringify({
    vw: innerWidth,
    gutter: [Math.round(Math.max(minLeft, 0)), Math.round(Math.max(minRight, 0))],
    tight: [tightL, tightR],
    navVisible: nav ? getComputedStyle(nav).display !== "none" : false,
    navH: navItems.slice(0, 3),
    barTop: Math.round(document.querySelector(".bar__inner").getBoundingClientRect().top),
    sections: secs.slice(0, 8),
    footer: foot ? { cols: getComputedStyle(foot.querySelector(".footer-top")).gridTemplateColumns.split(" ").length, bg: getComputedStyle(foot).backgroundColor, links: foot.querySelectorAll("a").length, h2: !!foot.querySelector("h2") } : null,
    minTap: taps.length ? Math.min(...taps) : null,
    measure: lead ? Math.round(parseFloat(getComputedStyle(lead).maxWidth)) : null,
    bodyLH: document.querySelector("main p") ? getComputedStyle(document.querySelector("main p")).lineHeight : null,
    overflowX: de.scrollWidth - de.clientWidth
  });
})()`;

const rows = [];
for (const [name, w, h] of [
  ["phone", 390, 844],
  ["tablet", 768, 1024],
  ["laptop", 1024, 800],
  ["desktop", 1440, 900],
]) {
  await send("Emulation.setDeviceMetricsOverride", {
    width: w,
    height: h,
    deviceScaleFactor: 1,
    mobile: w < 700,
  });
  await send("Page.navigate", { url: URL });
  await wait(1800);
  const d = await val(PROBE);
  rows.push([name, d]);
  if (!d) {
    console.log(`${name}: probe failed`);
    continue;
  }
  console.log(
    `${name.padEnd(8)} gutter L/R ${String(d.gutter[0]).padStart(3)}/${String(d.gutter[1]).padStart(3)}px  overflow=${d.overflowX} barTop=${d.barTop} nav=${d.navVisible ? "inline" : "burger"} navH=${d.navH} measure=${d.measure} lineH=${d.bodyLH} minTap=${d.minTap}px sections=${(d.sections || []).slice(0, 5).join(",")}`
  );
  console.log(
    `         tightest: ${d.tight.join(" / ")} | footer ${d.footer?.cols}col links=${d.footer?.links} statement=${d.footer?.h2}`
  );
}

console.log("\nfooter contrast on #1f2434:");
for (const [label, fg] of [
  ["links", "rgb(221,233,236)"],
  ["muted", "rgb(179,198,205)"],
  ["headings white", "rgb(255,255,255)"],
]) {
  console.log(`  ${label.padEnd(16)} ${ratio(fg, "rgb(31,36,52)")}:1`);
}
ws.close();
chrome.kill();
fs.rmSync(PROFILE, { recursive: true, force: true });
