import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUITES = [
  "sanitize.js",
  "config.js",
  "api.js",
  "email-auth.js",
  "layout.js",
  "starvation.js",
  "render.js",
  "interact.js",
].filter((f) => readdirSync(HERE).includes(f));
const LIMIT_MS = 150_000;

const failed = [];
for (const suite of SUITES) {
  const started = Date.now();
  const status = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(HERE, suite)], { stdio: "inherit" });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve("timeout");
    }, LIMIT_MS);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? "pass" : `exit ${code}`);
    });
  });
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  if (status !== "pass") failed.push(`${suite} (${status})`);
  if (status === "timeout")
    console.log(`  ✗ ${suite} exceeded ${LIMIT_MS / 1000}s and was killed — usually a starved main thread`);
  console.log(`  ${status === "pass" ? "✓" : "✗"} ${suite.padEnd(16)} ${status}  ${secs}s`);
}

console.log(failed.length ? `\nfailing: ${failed.join(", ")}\n` : "\nall suites passed\n");
process.exit(failed.length ? 1 : 0);
