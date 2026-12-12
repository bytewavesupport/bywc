import fs from "node:fs";
import { spawn } from "node:child_process";

const CHROME = "/opt/playwright-browsers/chromium-1209/chrome-linux64/chrome";
const URL = process.argv[2] || "http://localhost:3000/";
const PORT = 9511;
const PROFILE = "/tmp/navx-" + process.pid;
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    "--window-size=1300,950",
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
        res({ timedOut: method });
      }
    }, 9000);
  });
const val = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true });
  const v = r.result?.result?.value ?? r.result?.value;
  try {
    return typeof v === "string" ? JSON.parse(v) : v;
  } catch {
    return v;
  }
};

await send("Page.enable");
await send("Runtime.enable");

const TEST = `(JSON.stringify((() => {
  const menu = document.querySelector('.menu[data-menu="solutions"]');
  const panel = menu.querySelector('.menu__panel');
  menu.open = true;
  const links = [...panel.querySelectorAll('a[href]')].map((a) => {
    const b = a.getBoundingClientRect();
    const cs = getComputedStyle(a);
    if (!b.height) return { t: a.textContent.slice(0, 16), ok: false, why: 'zero size' };
    const x = Math.round(b.left + Math.min(b.width / 2, 60)), y = Math.round(b.top + b.height / 2);
    const hit = document.elementFromPoint(x, y);
    const inside = hit === a || a.contains(hit);
    return { t: a.textContent.trim().slice(0, 16), x, y, inside, why: inside ? '' : (hit ? hit.tagName.toLowerCase() + '.' + String(hit.className).split(' ')[0] : 'null'), inView: y > 0 && y < innerHeight };
  });
  const pb = panel.getBoundingClientRect();
  return { vw: innerWidth, panel: [Math.round(pb.left), Math.round(pb.right), Math.round(pb.top), Math.round(pb.bottom)], links, okCount: links.filter((l) => l.inside && l.inView).length };
})()))`;

console.log("\ndropdown behaviour (scripts running)\n");
let fails = 0;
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
  await wait(1700);
  if (w <= 1080) await val(`document.querySelector("#burger").click()`);
  await wait(350);
  const d = await val(TEST);
  if (!d) {
    console.log(`  ${name}: probe failed`);
    fails++;
    continue;
  }
  const bad = d.links.filter((l) => !l.inside || !l.inView);
  console.log(
    `  ${name.padEnd(7)} ${String(d.vw).padStart(4)}px | panel ${d.panel.join(",")} | links ${d.links.length} | reachable ${d.okCount} | ${
      bad.length
        ? "⚠ " +
          bad
            .map((b) => `${b.t}:${b.why || "offscreen"}`)
            .slice(0, 3)
            .join(" ")
        : "all reachable ✓"
    }`
  );
  if (bad.length) fails++;
  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (shot.result) fs.writeFileSync(`shots/audit/drop-${name}.png`, Buffer.from(shot.result.data, "base64"));
}
console.log(
  fails
    ? `\n  ${fails} viewport(s) with unreachable dropdown links\n`
    : "\n  dropdown links reachable at every breakpoint\n"
);
ws.close();
chrome.kill();
setTimeout(() => fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 }), 600);
process.exit(fails ? 1 : 0);
