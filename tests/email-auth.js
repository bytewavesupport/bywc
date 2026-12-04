import fs from "node:fs";
import path from "node:path";
import { boot, results } from "./support.js";

const { check, report } = results();
const OWNER = "owner@bytewave.consultancy";
const server = await boot({});
const call = server.call.bind(server);
const stamp = Date.now().toString(36);

check("health reports email-code auth", (await call("/health")).data.auth === "email-code", JSON.stringify((await call("/health")).data));
check("health no longer advertises two-factor or google", !("twoFactor" in (await call("/health")).data) && !JSON.stringify(await call("/health")).toLowerCase().includes("google"));
check("google endpoints are gone", (await call("/auth/google/start")).status === 404 && (await call("/auth/google/callback")).status === 404);
check("sms helpers are gone", !fs.readFileSync(path.join(server.root, "server", "lib", "notify.js"), "utf8").toLowerCase().includes("sms"));

const stranger = await call("/auth/code/send", { method: "POST", body: { email: `mallory${stamp}@example.com` } });
check("unknown address gets a neutral reply", /allowlist/.test(stranger.data?.error || ""), JSON.stringify(stranger.data));
check("unknown address issues no challenge", stranger.data?.challenge === undefined);
check("bad address rejected", (await call("/auth/code/send", { method: "POST", body: { email: "not-an-email" } })).status === 400);

const good = await call("/auth/code/send", { method: "POST", body: { email: OWNER } });
check("allowlisted address gets a challenge", !!good.data.challenge && !!good.data.devCode, JSON.stringify(good.data).slice(0, 140));
check("mailbox is masked in the response", String(good.data.masked).includes("•"), good.data.masked);

const badVerify = await call("/auth/code/verify", { method: "POST", body: { challenge: good.data.challenge, code: "000000" } });
check("wrong code refused", badVerify.status === 401 && /attempt/i.test(badVerify.data.error || ""), JSON.stringify(badVerify.data));
check("wrong code sets no session cookie", !badVerify.setCookies.some((c) => c.startsWith("bywc_session=")));

const good2 = await call("/auth/code/send", { method: "POST", body: { email: OWNER } });
for (let i = 0; i < 6; i++) await call("/auth/code/verify", { method: "POST", body: { challenge: good2.data.challenge, code: "111111" } });
const dead = await call("/auth/code/verify", { method: "POST", body: { challenge: good2.data.challenge, code: good2.data.devCode } });
check("attempt ceiling burns the challenge", dead.status === 401 && /fresh code|expired/i.test(dead.data.error || ""), JSON.stringify(dead.data));

const fresh = await server.login(OWNER);
check("correct code signs in", fresh.status === 200 && !!fresh.csrf, JSON.stringify(fresh));
check("session cookie is HttpOnly, SameSite=Strict, bounded", fresh.setCookies.every((c) => /HttpOnly/.test(c) && /SameSite=Strict/.test(c) && /Max-Age=/.test(c)));
check("role comes from the allowlist", fresh.user?.role === "admin", JSON.stringify(fresh.user));
const me = await call("/auth/me", { session: fresh });
check("session is resumable", me.data.user?.email === OWNER);

const newEmailFirst = `new.owner.${stamp}@bytewavecurated.test`;
const reqMail = await call("/account/email/request", { session: fresh, method: "POST", body: { email: newEmailFirst } });
check("email change requires a session", (await call("/account/email/request", { method: "POST", body: { email: "x@y.io" } })).status === 401);
check("email change issues a confirmation code", !!reqMail.data.change && /^\d{6}$/.test(reqMail.data.devCode || ""), JSON.stringify({ ...reqMail.data, devCode: reqMail.data.devCode ? "***" : undefined }).slice(0, 140));
check("email change refuses the same address", (await call("/account/email/request", { session: fresh, method: "POST", body: { email: OWNER } })).status === 409);

const newEmail = newEmailFirst;
const reqFresh = await call("/account/email/request", { session: fresh, method: "POST", body: { email: newEmail } });
const code2 = reqMail.data.devCode || reqFresh.data?.devCode;
const wrongConfirm = await call("/account/email/confirm", { session: fresh, method: "POST", body: { change: reqMail.data.change, code: "999999" } });
check("wrong confirmation code does not move the address", wrongConfirm.status === 401 && (await call("/auth/me", { session: fresh })).data.user.email === OWNER);
const confirm = await call("/account/email/confirm", { session: fresh, method: "POST", body: { change: reqMail.data.change, code: code2 } });
check("correct code updates the email", confirm.status === 200 && /•/.test(confirm.data.email), JSON.stringify(confirm.data));
const newSession = { cookie: (confirm.setCookies || []).map((c) => c.split(";")[0]).join("; "), csrf: confirm.data.csrf };
const teamAfter = (await call("/team", { session: newSession })).data;
check("allowlist now holds the new address", Array.isArray(teamAfter) && teamAfter.some((m) => m.email === newEmail), JSON.stringify(teamAfter).slice(0, 120));
const oldTry = await call("/auth/code/send", { method: "POST", body: { email: OWNER } });
check("old address is retired, not silently re-bootstrapped", oldTry.status === 401 && !oldTry.data?.challenge, JSON.stringify(oldTry.data).slice(0, 90));
check("new address can request a code", (await call("/auth/code/send", { method: "POST", body: { email: newEmail } })).status === 200);

const revoked = await call("/team", { method: "POST", session: newSession, body: { name: "Ghost", email: `ghost.${stamp}@bytewavecurated.test`, role: "editor" } });
const ghostLogin = await server.login(revoked.data.email);
check("invited editor can sign in", ghostLogin.status === 200 && ghostLogin.user.role === "editor");
const killRes = await call(`/team/${revoked.data.id}`, { method: "DELETE", session: newSession });
check("revoking kills the session", killRes.data?.sessionsEnded >= 1, JSON.stringify(killRes.data).slice(0, 120));
check("revoked user cannot read content", (await call("/posts", { session: ghostLogin })).status === 401);

const fails = report("email-only authentication");
server.stop();
process.exit(fails ? 1 : 0);
