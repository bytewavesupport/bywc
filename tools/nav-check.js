import fs from "node:fs";
import { spawn } from "node:child_process";

const CHROME = "/opt/playwright-browsers/chromium-1209/chrome-linux64/chrome";
const URL = process.argv[2] || "http://localhost:3000/";
const W = +(process.argv[3] || 390);
const PORT = 9455;
const PROFILE = "/tmp/nav-" + process.pid;

const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    "--window-size=1000,900",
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
if (!wsUrl) {
  console.log("no debugger");
  chrome.kill();
  process.exit(1);
}

const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));

const inflight = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && inflight.has(m.id)) {
    inflight.get(m.id)(m);
    inflight.delete(m.id);
  }
};
let seq = 0;
function send(method, params = {}) {
  const id = ++seq;
  return new Promise((res) => {
    inflight.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (inflight.has(id)) {
        inflight.delete(id);
        res({ timedOut: method });
      }
    }, 10000);
  });
}

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: W,
  height: 844,
  deviceScaleFactor: 1,
  mobile: W < 700,
});
await send("Page.navigate", { url: URL });
await wait(2000);
await send("Runtime.evaluate", {
  expression: `document.querySelector('#burger')?.click(); document.querySelectorAll('details.menu').forEach(d => d.open = true); 1`,
});
await wait(800);

const EXPR = `(() => {
  const panel = document.querySelector('#barNav');
  if (!panel) return { error: 'no panel' };
  const pb = panel.getBoundingClientRect();
  const links = Array.from(panel.querySelectorAll('a[href]')).map((a) => {
    const b = a.getBoundingClientRect();
    const cs = getComputedStyle(a);
    return { t: a.textContent.trim().slice(0, 20), x: Math.round(b.left), r: Math.round(b.right), y: Math.round(b.top), h: Math.round(b.height), vis: cs.visibility, op: cs.opacity };
  });
  const inFlow = links.filter((l) => l.h > 0 && l.h < 400);
  const overlaps = [];
  for (let i = 0; i < inFlow.length; i++)
    for (let j = i + 1; j < inFlow.length; j++) {
      const A = inFlow[i], B = inFlow[j];
      if (A.x < B.r && B.x < A.r && A.y < B.y + B.h && B.y < A.y + A.h) overlaps.push(A.t + ' x ' + B.t);
    }
  return {
    vw: window.innerWidth,
    panel: [Math.round(pb.left), Math.round(pb.right), Math.round(pb.width), Math.round(pb.top)],
    links: inFlow.length,
    beyond: inFlow.filter((l) => l.r > window.innerWidth || l.x < 0).map((l) => l.t + '@' + l.r),
    short: inFlow.filter((l) => l.h < 40).map((l) => l.t + ':' + l.h),
    overlaps: overlaps.slice(0, 8),
    minH: inFlow.length ? Math.min(...inFlow.map((l) => l.h)) : null,
  };
})()`;

const out = await send("Runtime.evaluate", { expression: EXPR, returnByValue: true });
if (out.timedOut) console.log("evaluate timed out");
const d = out.result?.result?.value ?? out.result?.value;
if (!d) {
  console.log("raw:", JSON.stringify(out).slice(0, 300));
} else {
  console.log(`viewport ${d.vw}px | panel ${d.panel.join("..")} | links measured ${d.links}`);
  console.log("  past screen edge :", d.beyond.length ? d.beyond : "none");
  console.log("  tap targets <40px:", d.short.length ? d.short : "none", "| min height", d.minH);
  console.log("  overlapping links:", d.overlaps.length ? d.overlaps : "none");
  fs.mkdirSync("shots/audit", { recursive: true });
  fs.writeFileSync(`shots/audit/nav-${d.vw}.json`, JSON.stringify(d, null, 2));
}
ws.close();
chrome.kill();
setTimeout(() => fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 }), 600);
