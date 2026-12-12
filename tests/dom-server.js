import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const require = createRequire(path.join(ROOT, "package.json"));

export async function freePort() {
  const net = await import("node:net");
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

export async function startSite({ port }) {
  port = port || (await freePort());
  const base = `http://127.0.0.1:${port}/`;
  const child = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], {
    cwd: ROOT,
    env: {
      ...process.env,
      BYWC_NO_DOTENV: "1",
      NODE_ENV: "development",
      PORT: String(port),
      SITE_ORIGIN: base,
      SESSION_SECRET: "z".repeat(64),
      OTP_PEPPER: "dom-test",
      ADMIN_EMAIL: "owner@bytewave.consultancy",
      ADMIN_PASSWORD: "test-password-1234",
      AUTH_DEV_ECHO: "",
      STATIC_DIR: path.join(ROOT, "public"),
      CONTENT_DIR: path.join(ROOT, "public", "content"),
      AUDIT_DIR: path.join(ROOT, "server", "data"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));

  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(base + "api/health", { signal: AbortSignal.timeout(500) });
      if (r.ok) break;
    } catch {}
    if (i === 79) throw new Error("site server did not start\n" + out.slice(-600));
    await new Promise((r) => setTimeout(r, 120));
  }

  return { base, stop: () => child.kill("SIGTERM"), logs: () => out };
}
