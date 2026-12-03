import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const CHROME = "/opt/playwright-browsers/chromium-1209/chrome-linux64/chrome";
const URL = process.argv[2] || "http://localhost:3000/";
const WIDTHS = [320, 360, 390, 414, 768, 1024, 1440, 1920];
const PROFILE = "/tmp/cdp-" + process.pid;

fs.mkdirSync("shots/devices", { recursive: true });
const chrome = spawn(CHROME, ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=9377`, `--user-data-dir=${PROFILE}`, "--window-size=1200,900", "about:blank"], { stdio: "ignore" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let wsUrl;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch("http://127.0.0.1:9377/json/list")).json();
    wsUrl = (list.find((t) => t.type === "page") || {}).webSocketDebuggerUrl;
    if (wsUrl) break;
  } catch {}
  await wait(250);
}
if (!wsUrl) { console.log("debugger unavailable at 9377"); chrome.kill(); fs.rmSync(PROFILE, { recursive: true, force: true }); process.exit(1); }

console.log("ws:", String(wsUrl).slice(0, 46));
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let n = 0;
const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((res) => { const id = ++n; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });

const probe = `(() => {
  const de = document.documentElement;
  const flow = document.querySelector('#heroFlow');
  const fr = flow ? flow.getBoundingClientRect() : null;
  const nodesOut = fr ? [...document.querySelectorAll('.node')].filter((n) => { const b = n.getBoundingClientRect(); return b.left < fr.left - 1 || b.right > fr.right + 1 || b.top < fr.top - 1 || b.bottom > fr.bottom + 1; }).length : -1;
  const offenders = [];
  document.querySelectorAll('body *').forEach((el) => { const b = el.getBoundingClientRect(); if (b.width > 0 && b.right > de.clientWidth + 1) offenders.push(el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0]); });
  const btn = document.querySelector('.hero__actions .btn');
  const cols = (s) => { const e = document.querySelector(s); return e ? getComputedStyle(e).gridTemplateColumns.split(' ').length : null; };
  const fit = btn ? Math.round(btn.getBoundingClientRect().width - btn.scrollWidth) : null;
  return {
    vw: innerWidth, overflowX: de.scrollWidth - de.clientWidth, offenders: offenders.slice(0, 3),
    hamburger: getComputedStyle(document.querySelector('#navToggle')).display,
    menu: getComputedStyle(document.querySelector('#navLinks')).display,
    nodesOutsideFlow: nodesOut, btnSpareWidth: fit,
    capGrid: cols('.grid-3'), stats: cols('.stats-row'), footer: cols('.footer-top'),
    tapMin: Math.min(...[...document.querySelectorAll('a.btn,button.btn,.nav__link,.tagfilter button')].filter((e) => e.getBoundingClientRect().height).map((e) => Math.round(e.getBoundingClientRect().height))),
    font: document.fonts.check('700 32px "Space Grotesk"'),
  };
})()`;

const rows = [];
for (const w of WIDTHS) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: Math.round(w * 1.9), deviceScaleFactor: 1, mobile: w <= 414 });
  await send("Page.navigate", { url: `${URL}?dev=${w}` });
  await wait(300);
  await wait(2000);
  for (let i = 0; i < 6; i++) {
    const r = await send("Runtime.evaluate", { expression: probe, returnByValue: true });
    if (r.result && r.result.value) { rows.push({ name: `${w}px`, ...r.result.value }); break; }
    await wait(400);
  }
  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (shot.result) fs.writeFileSync(path.join("shots/devices", `w${w}.png`), Buffer.from(shot.result.data, "base64"));
}

const F = (v, w = 10) => String(v === undefined || v === null ? "-" : v).padEnd(w);
console.log("\n" + F("viewport", 12) + F("ovfX", 6) + F("nav", 8) + F("nodesOut", 10) + F("btnPad", 8) + F("caps", 6) + F("stats", 7) + F("footer", 8) + F("tap≥44", 9) + "font");
for (const r of rows)
  console.log(F(r.name + ` (${r.vw})`, 12) + F(r.overflowX, 6) + F(r.hamburger === "none" ? "links" : "burger", 8) + F(r.nodesOutsideFlow, 10) + F(r.btnSpareWidth, 8) + F(r.capGrid, 6) + F(r.stats, 7) + F(r.footer, 8) + F(r.tapMin >= 44 ? "yes" : r.tapMin + "px", 9) + (r.font ? "loaded" : "FALLBACK") + (r.overflowX > 0 ? "  ⚠ " + r.offenders.join(",") : ""));
console.log();
ws.close();
chrome.kill();
fs.rmSync(PROFILE, { recursive: true, force: true });
