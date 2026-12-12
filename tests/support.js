import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const JSON_HDR = { "content-type": "application/json", accept: "application/json" };

export function results() {
  let pass = 0;
  let fail = 0;
  const lines = [];
  const check = (name, condition, extra = "") => {
    let ok = false;
    try {
      ok = Boolean(condition);
    } catch (e) {
      extra = `threw ${e.message}`;
    }
    ok ? pass++ : fail++;
    lines.push(
      `  ${ok ? "ok  " : "FAIL"} ${name}${ok || !extra ? "" : `\n        got: ${String(extra).slice(0, 160)}`}`
    );
  };
  const report = (title) => {
    console.log(`\n${title}\n`);
    console.log(lines.join("\n"));
    console.log(`\n  ${pass} passed, ${fail} failed\n`);
    return fail;
  };
  return { check, report };
}

async function freePort() {
  const net = await import("node:net");
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

export async function boot({ port, env = {} } = {}) {
  port = Number(port) || (await freePort());
  port = port || (await freePort());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bywc-test-"));
  const content = path.join(dir, "content");
  fs.cpSync(path.join(ROOT, "public", "content"), content, { recursive: true });
  for (const entry of fs.readdirSync(content)) {
    if (entry.startsWith("bywc.db")) fs.rmSync(path.join(content, entry), { force: true });
  }
  const file = path.join(dir, "out.log");
  const fd = fs.openSync(file, "w");
  const child = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], {
    cwd: ROOT,
    env: {
      ...process.env,
      BYWC_NO_DOTENV: "1",
      NODE_ENV: "development",
      PORT: String(port),
      SITE_ORIGIN: `http://127.0.0.1:${port}`,
      SESSION_SECRET: "x".repeat(64),
      OTP_PEPPER: "test-pepper",
      ADMIN_EMAIL: "owner@bytewave.consultancy",
      ADMIN_PASSWORD: "test-password-1234",
      CONTENT_DIR: content,
      AUDIT_DIR: path.join(dir, "data"),
      STATIC_DIR: path.join(dir, "void"),
      AUTH_DEV_ECHO: "response",
      RATE_MAX_LOGIN: "200",
      RATE_MAX_OTP_VERIFY: "400",
      BUILD_TAG: "tests",
      ...env,
    },
    stdio: ["ignore", fd, fd],
  });

  const log = () => fs.readFileSync(file, "utf8");
  const stop = () => {
    child.kill("SIGTERM");
    fs.closeSync(fd);
    fs.rmSync(dir, { recursive: true, force: true });
  };

  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(500) });
      if (r.ok) break;
    } catch {}
    if (i === 79) {
      const err = new Error("test server did not start:\n" + log().slice(-900));
      stop();
      throw err;
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  const auditDir = path.join(dir, "data", "private");
  return {
    base: `http://127.0.0.1:${port}/api`,
    origin: `http://127.0.0.1:${port}`,
    root: ROOT,
    content,
    audit: async (session) => {
      if (!session) return [];
      const res = await fetch(`http://127.0.0.1:${port}/api/activity?limit=500`, {
        headers: { cookie: session.cookie, accept: "application/json" },
      });
      return res.ok ? res.json() : [];
    },
    log,
    stop,
    async call(p, { method = "GET", headers = {}, body, session } = {}) {
      const res = await fetch(this.base + p, {
        method,
        headers: {
          ...JSON_HDR,
          ...(session ? { cookie: session.cookie, "x-csrf-token": session.csrf } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
      return {
        status: res.status,
        data,
        headers: res.headers,
        setCookies: res.headers.getSetCookie?.() || [],
      };
    },
    async login(email = "owner@bytewave.consultancy", password = "test-password-1234") {
      const start = await this.call("/auth/login", { method: "POST", body: { email, password } });
      if (!start.data?.challenge)
        return {
          status: start.status,
          error: start.data?.error,
          setCookies: start.setCookies || [],
          cookie: "",
        };
      const verify = await this.call("/auth/verify", {
        method: "POST",
        body: { challenge: start.data.challenge, code: start.data.devCode },
        headers: { referer: `http://127.0.0.1:${port}/admin/` },
      });
      return {
        status: verify.status,
        csrf: verify.data?.csrf,
        user: verify.data?.user,
        error: verify.data?.error,
        cookie: verify.setCookies.map((c) => c.split(";")[0]).join("; "),
        setCookies: verify.setCookies,
        challenge: start.data.challenge,
        code: start.data.devCode,
      };
    },
  };
}
