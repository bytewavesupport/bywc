import { spawn } from "node:child_process";

const PORT = 8791;
const ORIGIN = "http://localhost:8787";
const BASE = `http://127.0.0.1:${PORT}`;

const server = spawn(process.execPath, ["server/index.js"], {
  env: { ...process.env, PORT: String(PORT), NODE_ENV: "development", AUTH_DEV_ECHO: "response" },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const jar = new Map();

async function call(path, { method = "GET", body, headers = {}, cookies = true } = {}) {
  const h = { accept: "application/json", origin: ORIGIN, ...headers };
  if (body !== undefined) h["content-type"] = "application/json";
  if (cookies && jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  const res = await fetch(BASE + path, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const raw of res.headers.getSetCookie?.() || []) {
    const [pair] = raw.split(";");
    const [k, v] = pair.split("=");
    if (v === "" || /Max-Age=0/.test(raw)) jar.delete(k);
    else jar.set(k, v);
  }
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text.slice(0, 120);
  }
  return { status: res.status, data };
}

const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "  ok  " : " FAIL "} ${name}${extra ? `  ${extra}` : ""}`);
};

try {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(BASE + "/api/health");
      if (res.ok) break;
    } catch {}
    await wait(250);
  }

  const health = await call("/api/health");
  check("health responds", health.status === 200 && health.data.ok);
  check("health reports password+code auth", health.data.auth === "password+code");

  const wrong = await call("/api/auth/login", {
    method: "POST",
    body: { email: "bytewavesupport@gmail.com", password: "nope" },
  });
  check("wrong password rejected", wrong.status === 401);

  const unknown = await call("/api/auth/login", {
    method: "POST",
    body: { email: "someone@else.com", password: "correct-horse-battery" },
  });
  check("unknown email rejected", unknown.status === 401);

  const login = await call("/api/auth/login", {
    method: "POST",
    body: { email: "bytewavesupport@gmail.com", password: "correct-horse-battery" },
  });
  check("password step accepted", login.status === 200 && !!login.data.challenge);
  check("dev code returned in dev", typeof login.data.devCode === "string");

  const badCode = await call("/api/auth/verify", {
    method: "POST",
    body: { challenge: login.data.challenge, code: "000000" },
  });
  check("wrong code rejected", badCode.status === 401);

  const verified = await call("/api/auth/verify", {
    method: "POST",
    headers: { referer: `${ORIGIN}/admin/` },
    body: { challenge: login.data.challenge, code: login.data.devCode },
  });
  check("code accepted", verified.status === 200 && !!verified.data.csrf, `status ${verified.status}`);
  const csrf = verified.data.csrf;

  const me = await call("/api/auth/me", { headers: { referer: `${ORIGIN}/admin/` } });
  check("session survives", me.status === 200 && me.data.user?.role === "admin");

  const account = await call("/api/account", { headers: { referer: `${ORIGIN}/admin/` } });
  check(
    "account shows totp secret",
    account.status === 200 && /^[A-Z2-7]{16,}$/.test(account.data.totp.secret)
  );
  check("account returns otpauth uri", String(account.data.totp.uri).startsWith("otpauth://totp/"));

  const fromPublic = await call("/api/site", {
    method: "PUT",
    headers: { referer: `${ORIGIN}/services/`, "x-csrf-token": csrf },
    body: { contact: { email: "x@y.com" } },
  });
  check("write from a public page blocked", fromPublic.status === 403);

  const noCsrf = await call("/api/faqs", {
    method: "PUT",
    headers: { referer: `${ORIGIN}/admin/` },
    body: { faqs: [] },
  });
  check("write without csrf blocked", noCsrf.status === 403);

  const faqs = await call("/api/faqs", {
    method: "PUT",
    headers: { referer: `${ORIGIN}/admin/`, "x-csrf-token": csrf },
    body: { faqs: [{ q: "How long does an audit take?", a: "Two weeks, fixed scope." }] },
  });
  check("faqs saved", faqs.status === 200 && faqs.data.length === 1);

  const llms = await call("/api/llms");
  check("llms.txt generated", llms.status === 200 && llms.data.llmsTxt.includes("# ByteWave Consultancy"));
  check("markdown.md generated", llms.data.markdown.includes("## Field notes"));
  check("faq appears in llms.txt", llms.data.llmsTxt.includes("How long does an audit take?"));

  const stats = await call("/api/stats", { headers: { referer: `${ORIGIN}/admin/` } });
  check("stats readable", stats.status === 200 && typeof stats.data.posts === "number");

  const leave = await call("/api/auth/leave", { method: "POST", body: {} });
  check("leave clears session", leave.status === 200);
  const afterLeave = await call("/api/auth/me", { headers: { referer: `${ORIGIN}/admin/` } });
  check("session gone after leave", afterLeave.status === 401);

  const pwd = await call("/api/account/password", {
    method: "POST",
    headers: { referer: `${ORIGIN}/admin/` },
    body: { current: "correct-horse-battery", next: "short" },
  });
  check("weak password rejected when unauthenticated", pwd.status === 401);
} catch (error) {
  console.error(error);
} finally {
  server.kill("SIGKILL");
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log("server log:\n" + log.split("\n").slice(-25).join("\n"));
    process.exitCode = 1;
  }
}
