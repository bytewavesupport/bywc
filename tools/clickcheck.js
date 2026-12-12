import { spawn } from "node:child_process";
import fs from "node:fs";

const CHROME = "/opt/playwright-browsers/chromium-1209/chrome-linux64/chrome";
const URL = process.argv[2] || "http://localhost:3000/";
const PORT = 9479;
const PROFILE = "/tmp/click-" + process.pid;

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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let wsUrl;
for (let i = 0; i < 60; i++) {
  try {
    const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    wsUrl = (l.find((t) => t.type === "page") || {}).webSocketDebuggerUrl;
    if (wsUrl) break;
  } catch {}
  await wait(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const inflight = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && inflight.has(m.id)) {
    inflight.get(m.id)(m);
    inflight.delete(m.id);
  }
};
const send = (method, params = {}) =>
  new Promise((res) => {
    const id = ++seq;
    inflight.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (inflight.has(id)) {
        inflight.delete(id);
        res({ timedOut: method });
      }
    }, 12000);
  });
const val = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true });
  if (process.env.TRACE) console.log("  RAW:", JSON.stringify(r).slice(0, 260));
  if (r.exceptionDetails)
    console.log(
      "  EVAL EXC:",
      (r.exceptionDetails.exception?.description || r.exceptionDetails.text || "")
        .slice(0, 200)
        .replace(/\n/g, " | ")
    );
  const v = r.result?.result?.value ?? r.result?.value;
  try {
    return typeof v === "string" ? JSON.parse(v) : v;
  } catch {
    return v;
  }
};

await send("Page.enable");
await send("Runtime.enable");
await send("Page.navigate", { url: URL });
await wait(2300);

const PROBE = `(JSON.stringify((() => {
  const vh = innerHeight, vw = innerWidth;
  const els = [...document.querySelectorAll('a[href], button, summary, input, select, textarea, [role="tab"]')]
    .filter((el) => {
      const b = el.getBoundingClientRect();
      if (!(b.height > 6 && b.width > 6 && b.top > 4 && b.bottom < vh - 4 && b.left > -1 && b.right < vw + 1)) return false;
      return el.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true });
    });
  let clickable = 0;
  const blocked = [];
  for (const el of els) {
    const b = el.getBoundingClientRect();
    const x = Math.round(b.left + Math.min(b.width / 2, 40));
    const y = Math.round(b.top + b.height / 2);
    const hit = document.elementFromPoint(x, y);
    if (hit === el || el.contains(hit) || (hit && hit.contains(el))) clickable++;
    else blocked.push((hit ? hit.tagName.toLowerCase() + '.' + String(hit.className).split(' ').filter(Boolean).slice(0, 2).join('.') : 'null') + ' over "' + el.textContent.trim().slice(0, 18) + '"');
  }
  return {
    y: Math.round(scrollY), visible: els.length, clickable,
    blockers: [...new Set(blocked)].slice(0, 5),
    overflowY: getComputedStyle(document.body).overflowY,
    htmlOverflow: getComputedStyle(document.documentElement).overflowX,
  };
})()))`;

const rows = [];
for (const y of [0, 300, 700, 1200, 2000, 3200, 5000, 8000]) {
  await send("Runtime.evaluate", { expression: `window.scrollTo(0, ${y})` });
  await wait(700);
  const d = await val(PROBE);
  if (!d && process.env.TRACE) {
    const t = await val("1+1");
    console.log("  sanity:", JSON.stringify(t));
  }
  if (!d) {
    console.log(`  y=${y}: probe failed`);
    continue;
  }
  rows.push(d);
  console.log(
    `  y=${String(d.y).padStart(5)}  visible=${String(d.visible).padStart(3)}  clickable=${String(d.clickable).padStart(3)}  ${d.clickable === d.visible ? "OK" : "BLOCKED: " + JSON.stringify(d.blockers)}`
  );
}

const bad = rows.filter((r) => r.clickable < r.visible);
console.log(
  bad.length
    ? `\n  INTERACTION BROKEN at ${bad.length} scroll depth(s)\n`
    : "\n  every visible control is hit-testable at all depths\n"
);

const clickTargets = [
  ["nav Work", 'a[href$="/work/"]'],
  ["nav Field notes", 'a[href$="/blog/"]'],
  ["hero primary CTA", ".hero__actions a.btn"],
  ["capability card", ".grid-3 .card--link"],
  ["footer link", '.footer-col a[href$="/pricing/"]'],
];
console.log("");
for (const [label, sel] of clickTargets) {
  await send("Page.navigate", { url: URL });
  await wait(1700);
  await send("Runtime.evaluate", { expression: "window.scrollTo({ top: 400, behavior: 'instant' })" });
  await wait(350);
  const box = await val(`(JSON.stringify((() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null;
    el.scrollIntoView({ block: "center", behavior: "instant" });
    void document.offsetHeight;
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), href: el.getAttribute("href") };
  })()))`);
  if (!box) {
    console.log(`  ${label.padEnd(18)} selector not found`);
    continue;
  }
  const t = typeof box === "string" ? JSON.parse(box) : box;
  const hit = await val(
    `(() => { const h = document.elementFromPoint(${t.x}, ${t.y}); return h ? h.tagName.toLowerCase() : "null"; })()`
  );
  for (const type of ["mousePressed", "mouseReleased"])
    await send("Input.dispatchMouseEvent", {
      type,
      x: t.x,
      y: t.y,
      button: "left",
      clickCount: 1,
      buttons: type === "mousePressed" ? 1 : 0,
    });
  await wait(1600);
  const path = await val("location.pathname");
  console.log(
    `  ${label.padEnd(18)} → ${t.href} | top element: ${hit} | landed: ${path} ${path !== "/" ? "✓" : "✗"}`
  );
}
ws.close();
chrome.kill();
setTimeout(() => fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 }), 600);
