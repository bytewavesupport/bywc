import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { readFileSync } = fs;

const src = readFileSync(path.join(ROOT, "public", "assets", "js", "home.js"), "utf8");
const start = src.indexOf("function contain()");
let depth = 0,
  end = -1;
for (let i = src.indexOf("{", start); i < src.length; i++) {
  if (src[i] === "{") depth++;
  else if (src[i] === "}") {
    depth--;
    if (depth === 0) {
      end = i + 1;
      break;
    }
  }
}
if (end < 0) throw new Error("could not extract contain() from home.js");
const fnBody = src.slice(start, end).replace("function contain()", "function contain(container, nodes)");
const run = new Function(`${fnBody}; return contain;`)();

const cases = [
  { name: "phone 360", w: 322, h: 372, node: [128, 46] },
  { name: "tablet 768", w: 737, h: 372, node: [150, 46] },
  { name: "desktop", w: 577, h: 425, node: [150, 46] },
  { name: "narrow + large text", w: 280, h: 430, node: [170, 60] },
];
const authored = [
  [20, 14],
  [51, 10],
  [80, 27],
  [52, 45],
  [19, 57],
  [79, 71],
  [28, 84],
];

let fail = 0,
  total = 0;
console.log("\nlayout geometry\n");
for (const c of cases) {
  total++;
  const nodes = authored.map(([x, y], i) => ({
    ax: x / 100,
    ay: y / 100,
    x: x / 100,
    y: y / 100,
    el: { offsetWidth: c.node[0], offsetHeight: c.node[1], style: { setProperty() {} } },
  }));
  const containerBox = { clientWidth: c.w, clientHeight: c.h };
  run(containerBox, nodes);
  const pass1 = nodes.map((n) => [n.x * c.w, n.y * c.h]);

  nodes.forEach((n, i) => {
    n.ax = authored[i][0] / 100;
    n.ay = authored[i][1] / 100;
  });
  const box2 = containerBox;
  run(containerBox, nodes);
  const pass2 = nodes.map((n) => [n.x * c.w, n.y * c.h]);

  const inside = pass2.every(([cx, cy]) => {
    const hx = c.node[0] / 2 + 4,
      hy = c.node[1] / 2 + 4;
    return cx - hx >= -0.5 && cx + hx <= c.w + 0.5 && cy - hy >= -0.5 && cy + hy <= c.h + 0.5;
  });
  const stable = pass1.every(
    ([x, y], i) => Math.abs(x - pass2[i][0]) < 0.01 && Math.abs(y - pass2[i][1]) < 0.01
  );
  const clippedRight = pass2.filter(([cx]) => cx + c.node[0] / 2 > c.w).length;
  console.log(
    `  ${inside && stable ? "ok  " : "FAIL"} ${c.name.padEnd(20)} box ${c.w}x${c.h} inside=${inside} idempotent=${stable} rightOverflow=${clippedRight}`
  );
  if (!inside || !stable) fail++;
}
console.log(`\n  ${total - fail} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
