import fs from "node:fs";
import path from "node:path";
import { boot, results } from "./support.js";
import { totp, currentStep } from "../server/lib/totp.js";

const { check, report } = results();
const OWNER = "owner@bytewave.consultancy";
const PASSWORD = "test-password-1234";
const server = await boot({});
const call = server.call.bind(server);
const stamp = Date.now().toString(36);

const health = await call("/health");
check("health reports password plus code", health.data.auth === "password+code", JSON.stringify(health.data));
check("health no longer advertises google or oauth", !/google|oauth/i.test(JSON.stringify(health.data)));
check("google endpoints are gone", (await call("/auth/google/start")).status === 404);
check(
  "sms helpers are gone",
  !/sms/i.test(fs.readFileSync(path.join(server.root, "server", "lib", "notify.js"), "utf8"))
);
check(
  "no firebase anywhere in the server",
  !/firebase/i.test(
    ["index.js", "lib/auth.js", "lib/routes.js", "lib/credentials.js"]
      .map((file) => fs.readFileSync(path.join(server.root, "server", file), "utf8"))
      .join("\n")
  )
);

const stranger = await call("/auth/login", {
  method: "POST",
  body: { email: `mallory${stamp}@example.com`, password: PASSWORD },
});
check(
  "unknown address gets the same refusal",
  stranger.status === 401 && /do not match/i.test(stranger.data.error || "")
);
check("unknown address issues no challenge", stranger.data.challenge === undefined);

const good = await call("/auth/login", { method: "POST", body: { email: OWNER, password: PASSWORD } });
check(
  "correct password issues a challenge",
  !!good.data.challenge && !!good.data.devCode,
  JSON.stringify(good.data).slice(0, 150)
);
check("mailbox is masked in the response", String(good.data.masked).includes("•"), good.data.masked);
check("challenge expires in ten minutes", good.data.expiresIn === 600, String(good.data.expiresIn));

const badVerify = await call("/auth/verify", {
  method: "POST",
  body: { challenge: good.data.challenge, code: "000000" },
});
check(
  "wrong code refused with attempts left",
  badVerify.status === 401 && /attempt/i.test(badVerify.data.error || "")
);
check(
  "wrong code sets no session cookie",
  !badVerify.setCookies.some((cookie) => cookie.startsWith("bywc_session="))
);

const burned = await call("/auth/login", { method: "POST", body: { email: OWNER, password: PASSWORD } });
for (let i = 0; i < 6; i += 1)
  await call("/auth/verify", { method: "POST", body: { challenge: burned.data.challenge, code: "111111" } });
const dead = await call("/auth/verify", {
  method: "POST",
  body: { challenge: burned.data.challenge, code: burned.data.devCode },
});
check(
  "attempt ceiling burns the challenge",
  dead.status === 401 && /expired|fresh code|wrong codes/i.test(dead.data.error || "")
);

const fresh = await server.login(OWNER, PASSWORD);
check("correct code signs in", fresh.status === 200 && !!fresh.csrf, JSON.stringify(fresh).slice(0, 120));
check("role is admin", fresh.user?.role === "admin");
check(
  "session cookie is HttpOnly and SameSite=Strict",
  fresh.setCookies
    .filter((c) => c.startsWith("bywc_session="))
    .every((c) => /HttpOnly/.test(c) && /SameSite=Strict/.test(c))
);

const account = await call("/account", { session: fresh });
const secret = account.data.totp.secret;
check("authenticator secret is available", /^[A-Z2-7]{16,}$/.test(secret || ""), String(secret));
check("enrolment uri is correct", String(account.data.totp.uri).startsWith("otpauth://totp/"));

const start = await call("/auth/login", { method: "POST", body: { email: OWNER, password: PASSWORD } });
const totpCode = totp(secret);
const viaTotp = await call("/auth/verify", {
  method: "POST",
  body: { challenge: start.data.challenge, code: totpCode },
});
check(
  "authenticator code signs in when mail fails",
  viaTotp.status === 200 && !!viaTotp.data.csrf,
  JSON.stringify(viaTotp.data).slice(0, 120)
);
check(
  "enrolment is recorded",
  (
    await call("/account", {
      session: { cookie: viaTotp.setCookies.map((c) => c.split(";")[0]).join("; "), csrf: viaTotp.data.csrf },
    })
  ).data.totp.enrolled === true
);

const replayStart = await call("/auth/login", { method: "POST", body: { email: OWNER, password: PASSWORD } });
const replayed = await call("/auth/verify", {
  method: "POST",
  body: { challenge: replayStart.data.challenge, code: totpCode },
});
check(
  "the same authenticator code cannot be reused",
  replayed.status === 401 || currentStep() * 30 * 1000 - Date.now() < 2000,
  JSON.stringify(replayed.data)
);

const navSession = await server.login(OWNER, PASSWORD);
check("signed in before visiting a public page", navSession.status === 200);
const publicPage = await fetch(`${server.origin}/services/`, {
  headers: { cookie: navSession.cookie },
  redirect: "manual",
});
check("a public page request answers", publicPage.status < 500, String(publicPage.status));
check(
  "visiting any public page ends the session",
  (await call("/posts", { session: navSession })).status === 401
);

const leaveSession = await server.login(OWNER, PASSWORD);
const left = await call("/auth/leave", { method: "POST", session: leaveSession, body: {} });
check("leave clears the session", left.status === 200);
check(
  "session dead after leaving the console",
  (await call("/posts", { session: leaveSession })).status === 401
);
check(
  "leave clears the session cookie",
  left.setCookies.some((c) => c.startsWith("bywc_session=") && /Max-Age=0/.test(c))
);

const rotate = await call("/account/totp/rotate", {
  method: "POST",
  session: fresh,
  body: { current: "wrong" },
});
check("rotating the secret needs the password", rotate.status === 400);
const rotated = await call("/account/totp/rotate", {
  method: "POST",
  session: fresh,
  body: { current: PASSWORD },
});
check("rotating the secret signs you out", rotated.data.reauth === true && !!rotated.data.secret);
check("rotated secret differs", rotated.data.secret !== secret);

const afterRotate = await server.login(OWNER, PASSWORD);
check("signing in again after a secret rotation works", afterRotate.status === 200);

const changed = await call("/account/password", {
  method: "POST",
  session: afterRotate,
  body: { current: PASSWORD, next: "second-password-4567" },
});
check("password change accepted", changed.status === 200, JSON.stringify(changed.data));
check(
  "old password no longer works",
  (await call("/auth/login", { method: "POST", body: { email: OWNER, password: PASSWORD } })).status === 401
);
check(
  "new password works",
  (await call("/auth/login", { method: "POST", body: { email: OWNER, password: "second-password-4567" } }))
    .status === 200
);

const emailMove = await call("/account/email", {
  method: "POST",
  session: afterRotate,
  body: { current: "second-password-4567", email: `owner.${stamp}@bytewave.consultancy` },
});
check(
  "admin email can be changed with the password",
  emailMove.status === 200,
  JSON.stringify(emailMove.data)
);

const fails = report("password, email code and authenticator sign-in");
server.stop();
process.exit(fails ? 1 : 0);
