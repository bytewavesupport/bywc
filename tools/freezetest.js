import { spawn } from "node:child_process";
import fs from "node:fs";

const CHROME = "/opt/playwright-browsers/chromium-1209/chrome-linux64/chrome";
const URL = process.argv[2] || "http://localhost:3000/";
const PORT = 9481;
const PROFILE = "/tmp/iso-" + process.pid;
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
        res({ timedOut: true });
      }
    }, 6000);
  });
const alive = async () =>
  (await send("Runtime.evaluate", { expression: "1+1", returnByValue: true }))?.result?.result?.value === 2;

await send("Page.enable");
await send("Runtime.enable");

async function trial(name, css) {
  await send("Page.navigate", { url: URL });
  await wait(1900);
  const pre = await alive();
  if (css)
    await send("Runtime.evaluate", {
      expression: `(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.append(s); return 1; })()`,
    });
  await send("Runtime.evaluate", { expression: "window.scrollTo(0, 1400)" });
  await wait(900);
  for (const y of [2600, 4200, 6100]) {
    await send("Runtime.evaluate", { expression: `window.scrollTo(0, ${y})` });
    await wait(500);
  }
  const post = await alive();
  console.log(
    `  ${name.padEnd(34)} responsive before=${pre} after-scroll=${post} ${post ? "✓" : "✗ main thread wedged"}`
  );
  return post;
}

console.log("\nisolating the scroll freeze\n");
await trial("baseline (current build)", "");
await trial(
  "no header backdrop-filter",
  ".bar{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}"
);
await trial("no body grid overlay", ".page::before{display:none!important}");
await trial(
  "no marquee animation/mask",
  ".marquee{mask-image:none!important;-webkit-mask-image:none!important}.marquee__track{animation:none!important}"
);
await trial("no canvas glow/packets", "#heroCanvas{display:none!important}");
await trial(
  "no reveal transitions",
  ".js .reveal{opacity:1!important;transform:none!important;transition:none!important}"
);
await trial(
  "all of the above",
  ".bar{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}.page::before{display:none!important}.marquee{mask-image:none!important;-webkit-mask-image:none!important}.marquee__track{animation:none!important}#heroCanvas{display:none!important}.js .reveal{opacity:1!important;transform:none!important;transition:none!important}"
);

ws.close();
chrome.kill();
setTimeout(() => fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 }), 600);
