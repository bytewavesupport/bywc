import fs from "node:fs";
import { spawn } from "node:child_process";

const CHROME = "/opt/playwright-browsers/chromium-1209/chrome-linux64/chrome";
const URL = process.argv[2] || "http://localhost:3000/";
const ROUTES = (process.argv[3] || "/,/solutions/").split(",");
const DEVICES = [
  { name: "phone390", w: 390, h: 844 },
  { name: "tablet768", w: 768, h: 1024 },
  { name: "desktop1440", w: 1440, h: 900 },
];
const PORT = 9433;
const PROFILE = "/tmp/shots-" + process.pid;

fs.mkdirSync("shots/audit", { recursive: true });
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    "--window-size=1500,1000",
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
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});
let n = 0;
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
    const id = ++n;
    inflight.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
const val = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true });
  const v = r.result && (r.result.value ?? (r.result.result && r.result.result.value));
  return typeof v === "string" ? JSON.parse(v) : v;
};

await send("Page.enable");
await send("Runtime.enable");
const metrics = `(el) => {};`;
const probe = `(JSON.stringify((() => {
  const de = document.documentElement;
  const bad = [];
  document.querySelectorAll('body *').forEach((el) => {
    const b = el.getBoundingClientRect();
    if (b.width > 0 && b.right > de.clientWidth + 2) bad.push(el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0].slice(0,22) + '@' + Math.round(b.right));
  });
  const flow = document.querySelector('#heroFlow');
  let nodesOut = null;
  if (flow) { const fr = flow.getBoundingClientRect(); nodesOut = [...flow.querySelectorAll('.node')].filter((n) => { const b = n.getBoundingClientRect(); return b.left < fr.left - 1 || b.right > fr.right + 1 || b.bottom > fr.bottom + 1; }).length; }
  return {
    vw: innerWidth, overflow: de.scrollWidth - de.clientWidth, offenders: bad.slice(0, 4), nodesOut,
    hiddenReveals: [...document.querySelectorAll('.reveal')].filter((e) => parseFloat(getComputedStyle(e).opacity) < 0.2).length,
    h1: document.querySelector('h1') ? Math.round(document.querySelector('h1').getBoundingClientRect().height) : null,
    navDisplay: getComputedStyle(document.querySelector('.nav__links')).display,
    panelBox: (() => { const e = document.querySelector("#barNav"); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right), e.scrollWidth, e.clientWidth]; })(),
    widestChild: (() => { const e = document.querySelector("#barNav"); if (!e) return null; let m = null, w = 0; e.querySelectorAll("*").forEach((c) => { const b = c.getBoundingClientRect(); if (b.right > w) { w = b.right; m = c.tagName + "." + String(c.className).split(" ")[0]; } }); return m + "@" + Math.round(w); })(),
    burger: getComputedStyle(document.querySelector('#burger')).display,
    bg: getComputedStyle(document.body).backgroundColor,
    cards: document.querySelectorAll('.card').length,
    pill: (() => { const e = document.querySelector('.marquee__item'); return e ? getComputedStyle(e).color + " | " + getComputedStyle(e).borderColor + " | bg " + getComputedStyle(e).backgroundColor : "none"; })(),
    chip: (() => { const e = document.querySelector('.chip'); return e ? getComputedStyle(e).color : "none"; })(),
    aboveFoldHidden: [...document.querySelectorAll('.reveal')].filter((e) => e.getBoundingClientRect().top < innerHeight * 1.5 && parseFloat(getComputedStyle(e).opacity) < 0.2).length,
  };
})()))`;

const rows = [];
for (const dev of DEVICES) {
  for (const route of ROUTES) {
    await send("Emulation.setDeviceMetricsOverride", {
      width: dev.w,
      height: dev.h,
      deviceScaleFactor: 2,
      mobile: dev.w < 700,
    });
    await send("Page.navigate", {
      url: URL.replace(/\/$/, "") + route + (route.includes("?") ? "&" : "?") + "s=" + dev.name,
    });
    await wait(dev.w === 390 ? 1700 : 1400);
    if (dev.w === 390 && route === "/") {
      await val(
        `(() => { const t = document.querySelector("#burger"); if (t) t.click(); const d = document.querySelector("details.menu"); if (d) d.open = true; return 1; })()`
      );
      await wait(500);
      const st = await val(`(JSON.stringify((() => {
        const de = document.documentElement;
        const panel = document.querySelector("#barNav");
        const mega = document.querySelector("details.menu .menu__panel");
        const bad = [];
        panel.querySelectorAll("*").forEach((el) => { const b = el.getBoundingClientRect(); if (b.width > 0 && b.right > de.clientWidth + 2) bad.push(el.tagName.toLowerCase() + "." + String(el.className).split(" ")[0] + "@" + Math.round(b.right)); });
        return { panelW: Math.round(panel.getBoundingClientRect().width), panelVisible: getComputedStyle(panel).display, megaVisible: getComputedStyle(mega).visibility, megaW: Math.round(mega.getBoundingClientRect().width), offenders: bad.slice(0,5), pageOvf: de.scrollWidth - de.clientWidth, linksVisible: [...panel.querySelectorAll("a")].filter(a => a.getBoundingClientRect().height > 0).length };
      })()))`);
      console.log("  [phone menu opened]", st);
      const shot = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync("shots/audit/phone390-menu.png", Buffer.from(shot.result.data, "base64"));
      const layout = await val(`(JSON.stringify((() => {
        const panel = document.querySelector("#barNav");
        const links = [...panel.querySelectorAll("a[href]")].map((a) => { const b = a.getBoundingClientRect(); return { t: a.textContent.trim().slice(0, 18), x: Math.round(b.left), r: Math.round(b.right), y: Math.round(b.top), h: Math.round(b.height) }; }).filter((l) => l.h > 0 && l.h < 400);
        const ov = [];
        for (let i = 0; i < links.length; i++) for (let j = i + 1; j < links.length; j++) { const A = links[i], B = links[j]; if (A.x < B.r && B.x < A.r && A.y < B.y + B.h && B.y < A.y + A.h) ov.push(A.t + "x" + B.t); }
        return { total: links.length, minH: Math.min(...links.map((l) => l.h)), pastEdge: links.filter((l) => l.r > innerWidth || l.x < 0).map((l) => l.t), overlaps: ov.slice(0, 6) };
      })()))`);
      console.log("  [phone panel layout]", layout);
    }
    const d = await val(probe);
    rows.push({ dev: dev.name, route, ...d });
    if (route === "/" || route === "/blog/") {
      const s = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      if (s.result)
        fs.writeFileSync(
          `shots/audit/${dev.name}${route.replace(/[^a-z]/gi, "") || "-home"}.png`,
          Buffer.from(s.result.data, "base64")
        );
    }
  }
}
console.log("\nbody bg:", rows[0].bg, "| renders captured:", fs.readdirSync("shots/audit").join(" "));
for (const r of rows)
  console.log(
    `  ${r.dev.padEnd(13)} ${(r.route || "/").padEnd(16)} ovf=${String(r.overflow).padStart(3)} hidden=${String(r.hiddenReveals).padStart(2)} nodes_out=${String(r.nodesOut).padEnd(4)} nav=${String(r.navDisplay).padEnd(6)} burger=${String(r.burger).padEnd(6)} panel=${JSON.stringify(r.panelBox)} wide=${r.widestChild} cards=${r.cards} pill="${r.pill}" chip=${r.chip} foldHidden=${r.aboveFoldHidden}${r.offenders.length ? "  ⚠ " + r.offenders.join(",") : ""}`
  );
ws.close();
chrome.kill();
setTimeout(() => fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }), 400);
