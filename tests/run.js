import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const suites = ["sanitize.js", "config.js", "api.js", "two-factor.js", "layout.js", "render.js", "interact.js"].filter(
  (f) => readdirSync(HERE).includes(f)
);
let failed = [];

for (const suite of suites) {
  const r = spawnSync(process.execPath, [path.join(HERE, suite)], { stdio: "inherit" });
  if (r.status !== 0) failed.push(suite);
}

console.log(failed.length ? `failing: ${failed.join(", ")}\n` : "all suites passed\n");
process.exit(failed.length ? 1 : 0);
