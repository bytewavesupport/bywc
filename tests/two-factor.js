import { boot, results } from "./support.js";

const { check, report } = results();
const OWNER = "owner@bytewave.consultancy";
const server = await boot({});
const call = server.call.bind(server);

check("booted with two-factor required", (await call("/health")).data.twoFactor === true);

const start = await call("/auth/otp/start", { method: "POST", body: { channel: "email", value: OWNER } });
check("code issued to the allowlisted owner", !!start.data.challenge, JSON.stringify(start.data));
check(
  "no session cookie before the second factor",
  !start.setCookies.some((c) => c.startsWith("bywc_session="))
);

const codeOnly = await call("/auth/otp/verify", {
  method: "POST",
  body: { challenge: start.data.challenge, code: start.data.devCode },
});
check(
  "a valid code alone cannot sign in",
  codeOnly.status === 403 && /Google/i.test(codeOnly.data.error || ""),
  JSON.stringify(codeOnly.data)
);
check(
  "refused attempt sets no session cookie",
  !codeOnly.setCookies.some((c) => c.startsWith("bywc_session="))
);

const forged = await call("/auth/otp/verify", {
  method: "POST",
  headers: { cookie: "bywc_pending=" + "z".repeat(32) },
  body: { challenge: start.data.challenge, code: start.data.devCode },
});
check("a forged pending ticket is rejected", [401, 403].includes(forged.status), `status ${forged.status}`);

const real = await boot({ env: { AUTH_DEV_ECHO: "" } });
const quiet = await real.call("/auth/otp/start", {
  method: "POST",
  body: { channel: "email", value: OWNER },
});
check(
  "with delivery unconfigured no code leaks to the client",
  quiet.data.devCode === undefined,
  JSON.stringify(quiet.data)
);
check(
  "the response says delivery failed",
  quiet.data.delivered === false && /not-configured/.test(quiet.data.reason || ""),
  JSON.stringify(quiet.data)
);
real.stop();

const actions = server.audit().map((a) => a.action);
check("refused attempts audited", actions.includes("login.blocked"), actions.join(","));
check("audit holds no code material", !/\b\d{6}\b/.test(JSON.stringify(server.audit())));

server.stop();
process.exit(report("two-factor boundary"));
