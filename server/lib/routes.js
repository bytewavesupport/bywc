import crypto from "node:crypto";
import { Router } from "express";
import "./async-routes.js";
import {
  issueSession,
  authenticate,
  destroySession,
  requireAuth,
  revokeMemberSessions,
  sessionCount,
  beginOtp,
  verifyOtp,
  mask,
  findMember,
  allowlistFromEnv,
  normalizeEmail,
  normalizePhone,
} from "./auth.js";
import { sendCodeEmail, notifyLead, smtpReady } from "./notify.js";
import { clientIp, rateLimit, newToken, digest, safeEqual } from "./security.js";
import { sanitize, toText, plainText } from "./sanitize.js";


const DEV_ECHO = process.env.NODE_ENV !== "production" && process.env.AUTH_DEV_ECHO === "response";
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const MEMBER_HINT = "If that address is on the allowlist, a code is on its way.";

export function register(app, store) {
  const api = Router({ mergeParams: true });

  // Express 4 does not await async handlers: without this wrapper a rejected
  // promise leaves the request hanging forever instead of returning 500.
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  api.get("/health", (req, res) => {
    res.json({
      ok: true,
      service: "bywc-api",
      build: process.env.BUILD_TAG || "dev",
      env: process.env.NODE_ENV || "development",
      auth: "email-code",
      allowlist: (process.env.ADMIN_EMAILS || "").split(",").filter(Boolean).length,
      delivery: { email: smtpReady() },
      codesInLogs: process.env.OTP_SHOW_IN_LOGS === "1",
      sessions: sessionCount(),
      devEcho: process.env.NODE_ENV !== "production" && !!process.env.AUTH_DEV_ECHO,
    });
  });

  async function team() {
    const env = allowlistFromEnv();
    let db = await store.readPrivate("team.json", null);
    if (!db) {
      db = {
        members: env.emails.map((email, i) =>
          memberFrom(email, null, env.roles[email] || (i === 0 ? "admin" : "editor"), env)
        ),
        retired: [],
      };
      await store.writePrivate("team.json", db);
    }
    const retired = new Set(db.retired || []);
    let touched = false;
    for (const email of env.emails) {
      if (retired.has(email) || findMember(db, { email })) continue;
      db.members.push(memberFrom(email, null, env.roles[email] || "admin", env));
      touched = true;
    }
    if (touched) await store.writePrivate("team.json", db);
    return db;
  }

  function memberFrom(email, phone, role, env) {
    return {
      id: `u_${crypto
        .createHash("sha1")
        .update((email || phone || "x") + (process.env.OTP_PEPPER || ""))
        .digest("hex")
        .slice(0, 12)}`,
      name: email
        ? email
            .split("@")[0]
            .replace(/[._]/g, " ")
            .replace(/\b\w/g, (c) => c.toUpperCase())
        : "Team member",
      email: email || "",
      phone: phone || env?.phones?.[0] || "",
      role: role || "editor",
      emailFactor: !!email,
      otpEmail: !!email,
      createdAt: new Date().toISOString(),
    };
  }
  const publicMember = (m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    phone: m.phone,
    role: m.role,
    otpEmail: m.otpEmail,
    otpPhone: m.otpPhone,
  });

  async function log(entry, req) {
    await store.audit({
      at: new Date().toISOString(),
      actor: entry.actor || req?.session?.email || "anonymous",
      action: entry.action,
      target: entry.target || "",
      ip: req ? clientIp(req) : undefined,
    });
  }

  const sendCode = async (req, res) => {
    const ip = clientIp(req);
    const rl = rateLimit(
      `otpstart:${ip}`,
      +process.env.RATE_MAX_OTP_START || 6,
      +process.env.RATE_WINDOW_MINUTES || 15
    );
    if (!rl.ok)
      return res
        .status(429)
        .json({ error: `Too many code requests from this network. Try again in ${rl.resetIn}s.` });

    const value = normalizeEmail(req.body?.email || req.body?.value);
    if (!EMAIL_SHAPE.test(value))
      return res.status(400).json({ error: "Enter a valid email address." });

    const db = await team();
    const member = findMember(db, { email: value });
    if (!member) {
      await log({ action: "login.unknown-identity", target: "masked" }, req);
      return res.status(401).json({ error: MEMBER_HINT });
    }
    const perDest = rateLimit(
      `otpdest:${digest(value)}`,
      +process.env.RATE_MAX_OTP_PER_DEST || 4,
      +process.env.RATE_WINDOW_MINUTES || 15
    );
    if (!perDest.ok)
      return res.status(429).json({ error: `That address already has a code in flight. Wait ${perDest.resetIn}s.` });

    const otp = beginOtp(member);
    if (process.env.OTP_SHOW_IN_LOGS === "1") {
      console.log(`[bywc-api] one-time code for ${otp.masked} = ${otp.code} (expires in ${otp.expiresIn}s)`);
    }
    let delivery = { delivered: false, reason: "not-attempted" };
    try {
      delivery = await sendCodeEmail(member.email, otp.code);
    } catch (e) {
      delivery = { delivered: false, reason: "provider-error" };
      await log({ actor: member.email, action: "otp.delivery-failed", target: e.message.slice(0, 100) }, req);
    }
    if (!delivery.delivered && delivery.reason === "smtp-not-configured") {
      console.warn("[bywc-api] SMTP is not configured, so no code was emailed. Set SMTP_* in .env, or OTP_SHOW_IN_LOGS=1 to read the code from the container logs while you set it up.");
    }
    await log({ actor: member.email, action: "otp.sent", target: otp.masked }, req);

    res.json({
      challenge: otp.id,
      masked: otp.masked,
      expiresIn: otp.expiresIn,
      delivered: delivery.delivered,
      reason: delivery.reason,
      devCode: DEV_ECHO ? otp.code : undefined,
    });
  };

  const verifyCode = async (req, res) => {
    const ip = clientIp(req);
    const rl = rateLimit(
      `otpverify:${ip}`,
      +process.env.RATE_MAX_OTP_VERIFY || 12,
      +process.env.RATE_WINDOW_MINUTES || 15
    );
    if (!rl.ok) return res.status(429).json({ error: "Too many attempts. Try again later." });

    const { challenge, code } = req.body || {};
    if (!challenge || !/^\d{6}$/.test(String(code || "")))
      return res.status(400).json({ error: "Enter the six digits exactly as sent." });

    const result = verifyOtp(challenge, String(code), ip);
    if (!result.ok) {
      await log({ action: "otp.failed", target: challenge.slice(0, 8) }, req);
      return res.status(401).json({ error: result.error });
    }
    const db = await team();
    const member = findMember(db, { id: result.userId });
    if (!member) return res.status(403).json({ error: "That account is no longer on the allowlist." });

    const { csrf } = issueSession(res, member, { ip, ua: req.headers["user-agent"] });
    await log({ actor: member.email, action: "login.success", target: "email-code" }, req);
    res.json({
      user: { ...publicMember(member), caps: caps(member.role) },
      csrf,
      idleMinutes: +process.env.SESSION_IDLE_MINUTES || 30,
      email: mask(member.email),
    });
  };

  api.post("/auth/code/send", sendCode);
  api.post("/auth/otp/start", sendCode);
  api.post("/auth/code/verify", verifyCode);
  api.post("/auth/otp/verify", verifyCode);

  api.get("/auth/me", (req, res) => {
    const s = authenticate(req);
    if (!s) return res.status(401).json({ error: "No active session." });
    res.json({
      user: { name: s.name, email: s.email, role: s.role, caps: caps(s.role) },
      csrf: s.csrf,
      since: s.created,
    });
  });

  api.post("/auth/logout", (req, res) => {
    const s = authenticate(req);
    if (s) log({ actor: s.email, action: "logout" }, req);
    destroySession(req, res);
    res.json({ ok: true });
  });

  function caps(role) {
    return (
      {
        viewer: ["read"],
        editor: ["read", "content", "leads"],
        admin: ["read", "content", "leads", "team", "settings"],
      }[role] || ["read"]
    );
  }

  const auth = requireAuth("viewer");
  const content = requireAuth("editor");
  const admin = requireAuth("admin");

  const slugify = (s = "") =>
    s
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 70);

  async function readBlog() {
    const b = await store.read("blog.json", { version: 1, posts: [] });
    if (!Array.isArray(b.posts)) b.posts = [];
    return b;
  }
  async function saveBlog(b) {
    b.version = (b.version || 0) + 1;
    b.updated = new Date().toISOString().slice(0, 10);
    await store.write("blog.json", b);
    return b;
  }
  const clean = (src = {}, base = {}) => {
    const out = { ...base };
    const str = (k, max = 400) => (typeof src[k] === "string" ? src[k].trim().slice(0, max) : undefined);
    for (const k of ["title", "topic", "date", "cover"]) {
      const v = str(k, 400);
      if (v !== undefined) out[k] = plainText(v, 400);
    }
    if (typeof src.excerpt === "string") out.excerpt = plainText(src.excerpt, 500);
    if (typeof src.body === "string") out.body = sanitize(src.body.slice(0, 120000));
    if (typeof src.read === "number") out.read = Math.max(1, Math.min(120, Math.round(src.read)));
    if (Array.isArray(src.tags)) out.tags = src.tags.slice(0, 12).map((t) => String(t).slice(0, 40));
    if (src.author)
      out.author = {
        name: toText(String(src.author.name || "")).slice(0, 80),
        role: toText(String(src.author.role || "")).slice(0, 80),
        initials: String(src.author.initials || "")
          .replace(/[^A-Za-z]/g, "")
          .slice(0, 3),
      };
    if (src.state) out.state = ["draft", "published"].includes(src.state) ? src.state : "published";
    return out;
  };

  api.post("/account/email/request", auth, async (req, res) => {
    const value = normalizeEmail(req.body?.email);
    const current = (await team()).members.find((m) => m.id === req.session.userId);
    if (!current) return res.status(403).json({ error: "Your account is no longer on the allowlist." });
    if (!EMAIL_SHAPE.test(value)) return res.status(400).json({ error: "Enter a valid email address." });
    if (value === normalizeEmail(current.email))
      return res.status(409).json({ error: "That is already the address on this account." });
    const db = await team();
    if (findMember(db, { email: value }))
      return res.status(409).json({ error: "Another allowlist member already uses that address." });
    const rl = rateLimit(`emailchange:${current.id}`, 3, 30);
    if (!rl.ok) return res.status(429).json({ error: `Too many change attempts. Wait ${rl.resetIn}s.` });

    const token = newToken(20);
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    await store.writePrivate(`email-change-${digest(token)}.json`, {
      userId: current.id,
      from: current.email,
      to: value,
      codeHash: digest(code),
      at: Date.now(),
    });
    let delivery = { delivered: false, reason: "not-attempted" };
    try {
      delivery = await sendCodeEmail(value, code);
    } catch {
      delivery = { delivered: false, reason: "provider-error" };
    }
    if (process.env.OTP_SHOW_IN_LOGS === "1")
      console.log(`[bywc-api] email-change code for ${mask(value)} = ${code}`);
    await log({ actor: current.email, action: "account.email-requested", target: mask(value) }, req);
    res.json({
      change: token,
      masked: mask(value),
      sent: delivery.delivered,
      reason: delivery.reason,
      expiresIn: 1800,
      devCode: process.env.NODE_ENV !== "production" && process.env.AUTH_DEV_ECHO === "response" ? code : undefined,
    });
  });

  api.post("/account/email/confirm", auth, async (req, res) => {
    const { change, code } = req.body || {};
    if (!change || !/^\d{6}$/.test(String(code || "")))
      return res.status(400).json({ error: "Enter the six-digit code sent to the new address." });
    const rec = await store.readPrivate(`email-change-${digest(change)}.json`, null);
    if (!rec || rec.userId !== req.session.userId)
      return res.status(400).json({ error: "That change request is not valid. Start again." });
    if (Date.now() - rec.at > 30 * 60_000) {
    await store.writePrivate(`email-change-${digest(change)}.json`, { used: true, at: Date.now() });
      return res.status(410).json({ error: "That code expired. Request a new one." });
    }
    if (!safeEqual(digest(String(code)), rec.codeHash))
      return res.status(401).json({ error: "Incorrect code." });

    const db = await team();
    const member = db.members.find((m) => m.id === rec.userId);
    member.email = rec.to;
    db.retired = [...new Set([...(db.retired || []), rec.from])];
    member.otpEmail = true;
    member.updatedBy = "self";
    member.updatedAt = new Date().toISOString();
    await store.writePrivate("team.json", db);
    await store.writePrivate(`email-change-${digest(change)}.json`, { used: true, at: Date.now() });
    if (!rec.to.includes(process.env.ADMIN_EMAILS || "")) {
      const env = (process.env.ADMIN_EMAILS || "").split(",").map((x) => x.trim()).filter(Boolean);
      env.push(rec.to);
      console.warn(`[bywc-api] ${rec.to} is not in ADMIN_EMAILS; add it to .env so an environment reload cannot lock you out.`);
    }
    revokeMemberSessions(member.id);
    const fresh = issueSession(res, member, { ip: clientIp(req), ua: req.headers["user-agent"] });
    await log({ actor: rec.from, action: "account.email-changed", target: rec.to }, req);
    res.json({ ok: true, email: mask(member.email), csrf: fresh.csrf });
  });

    api.get("/posts", auth, async (req, res) => res.json((await readBlog()).posts));

  api.post("/posts", content, async (req, res) => {
    const b = await readBlog();
    const slug = slugify(req.body?.slug || req.body?.title || "");
    if (!slug) return res.status(400).json({ error: "A title is required so we can form a URL." });
    if (b.posts.some((p) => p.slug === slug))
      return res.status(409).json({ error: "That slug already exists." });
    const post = clean(req.body, {
      slug,
      date: new Date().toISOString().slice(0, 10),
      read: 5,
      tags: [],
      topic: "method",
      state: "published",
      cover: "/assets/img/note-cover.svg",
      author: {
        name: req.session.name || "BYWC",
        role: `${req.session.role || "editor"} · BYWC`,
        initials: (req.session.name || "BY WC")
          .split(/\s+/)
          .slice(0, 2)
          .map((w) => w[0])
          .join("")
          .toUpperCase(),
      },
    });
    if (!post.title || !post.excerpt)
      return res.status(400).json({ error: "Title and excerpt are required." });
    post.updated = new Date().toISOString();
    b.posts.push(post);
    await saveBlog(b);
    await log({ action: "post.create", target: slug }, req);
    res.status(201).json(post);
  });

  api.put("/posts/:slug", content, async (req, res) => {
    const b = await readBlog();
    const i = b.posts.findIndex((p) => p.slug === req.params.slug);
    if (i < 0) return res.status(404).json({ error: "No note with that slug." });
    const next = clean(req.body, b.posts[i]);
    const want = slugify(req.body?.slug || next.slug || "");
    if (want && want !== next.slug && b.posts.some((p, k) => k !== i && p.slug === want))
      return res.status(409).json({ error: "That slug belongs to another note." });
    next.slug = want || next.slug;
    next.updated = new Date().toISOString();
    b.posts[i] = next;
    await saveBlog(b);
    await log({ action: "post.update", target: next.slug }, req);
    res.json(next);
  });

  api.delete("/posts/:slug", content, async (req, res) => {
    const b = await readBlog();
    const before = b.posts.length;
    b.posts = b.posts.filter((p) => p.slug !== req.params.slug);
    if (b.posts.length === before) return res.status(404).json({ error: "Nothing to delete." });
    await saveBlog(b);
    await log({ action: "post.delete", target: req.params.slug }, req);
    res.json({ ok: true });
  });

  api.get("/reviews", auth, async (req, res) => res.json(await store.read("testimonials.json", [])));
  api.post("/reviews", content, async (req, res) => {
    const list = await store.read("testimonials.json", []);
    const t = clean(req.body, list[0] || {});
    const item = {
      id: `r_${crypto.randomBytes(5).toString("hex")}`,
      name: plainText(req.body?.name || "", 80),
      role: plainText(String(req.body?.role || ""), 80),
      org: toText(String(req.body?.org || ""), 120),
      industry: plainText(req.body?.industry || "other", 40),
      quote: toText(String(req.body?.quote || ""), 1200),
      outcome: plainText(req.body?.outcome || "", 80),
      rating: Math.max(1, Math.min(5, +req.body?.rating || 5)),
      initials: String(req.body?.initials || "")
        .replace(/[^A-Za-z]/g, "")
        .slice(0, 3),
    };
    if (!item.name || item.quote.length < 40)
      return res.status(400).json({ error: "Name and a quote of at least 40 characters are required." });
    list.push(item);
    await store.write("testimonials.json", list);
    await log({ action: "review.create", target: item.name }, req);
    res.status(201).json(item);
  });
  api.put("/reviews/:id", content, async (req, res) => {
    const list = await store.read("testimonials.json", []);
    const i = list.findIndex((t) => t.id === req.params.id || t.name === req.params.id);
    if (i < 0) return res.status(404).json({ error: "Review not found." });
    list[i] = { ...list[i], ...req.body, id: list[i].id };
    await store.write("testimonials.json", list);
    await log({ action: "review.update", target: list[i].name }, req);
    res.json(list[i]);
  });
  api.delete("/reviews/:id", content, async (req, res) => {
    const list = await store.read("testimonials.json", []);
    const next = list.filter((t) => t.id !== req.params.id && t.name !== req.params.id);
    if (next.length === list.length) return res.status(404).json({ error: "Nothing to delete." });
    await store.write("testimonials.json", next);
    await log({ action: "review.delete", target: req.params.id }, req);
    res.json({ ok: true });
  });

  api.post("/leads", async (req, res) => {
    const ip = clientIp(req);
    const rl = rateLimit(`lead:${ip}`, 5, 10);
    if (!rl.ok) return res.status(429).json({ error: "Too many enquiries from this address right now." });
    const b = req.body || {};
    if (b._honey || b.website) return res.json({ ok: true, reference: "filtered" });
    const email = normalizeEmail(b.email);
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email))
      return res.status(400).json({ error: "A valid email address is required." });
    const message = String(b.message || "")
      .trim()
      .slice(0, 6000);
    if (message.length < 40)
      return res.status(400).json({ error: "Please describe the process in a little more detail." });
    if (String(b.name || "").trim().length < 2)
      return res.status(400).json({ error: "Please give us a name to reply to." });

    const lead = {
      id: `e_${crypto.randomBytes(6).toString("hex")}`,
      at: new Date().toISOString(),
      state: "new",
      name: String(b.name).trim().slice(0, 120),
      email,
      phone: String(b.phone || "").slice(0, 32),
      org: String(b.org || "").slice(0, 160),
      industry: String(b.industry || "").slice(0, 40),
      needs: (Array.isArray(b.needs) ? b.needs : []).slice(0, 10).map((n) => String(n).slice(0, 60)),
      budget: String(b.budget || "").slice(0, 60),
      timeline: String(b.timeline || "").slice(0, 60),
      page: String(b.page || "").slice(0, 120),
      message,
    };
    const list = await store.readPrivate("leads.json", []);
    list.unshift(lead);
    await store.writePrivate("leads.json", list.slice(0, 4000));
    await log({ actor: "public", action: "lead.create", target: lead.email }, req);
    notifyLead(lead).catch(() => {});
    res.status(201).json({ ok: true, reference: lead.id });
  });

  api.get("/leads", auth, async (req, res) => res.json(await store.readPrivate("leads.json", [])));
  api.put("/leads/:id", auth, async (req, res) => {
    const list = await store.readPrivate("leads.json", []);
    const l = list.find((x) => x.id === req.params.id);
    if (!l) return res.status(404).json({ error: "Enquiry not found." });
    l.state = ["new", "replied", "archived", "spam"].includes(req.body?.state) ? req.body.state : l.state;
    l.updatedAt = new Date().toISOString();
    l.by = req.session.email;
    await store.writePrivate("leads.json", list);
    await log({ action: "lead.state", target: `${l.id} → ${l.state}` }, req);
    res.json(l);
  });
  api.delete("/leads/:id", content, async (req, res) => {
    const list = await store.readPrivate("leads.json", []);
    const next = list.filter((x) => x.id !== req.params.id);
    if (next.length === list.length) return res.status(404).json({ error: "Nothing to delete." });
    await store.writePrivate("leads.json", next);
    await log({ action: "lead.delete", target: req.params.id }, req);
    res.json({ ok: true });
  });
  api.get("/leads/export", auth, async (req, res) => {
    await log({ action: "lead.export", target: "full" }, req);
    res.setHeader("Content-Disposition", `attachment; filename="bywc-enquiries-${Date.now()}.json"`);
    res.json(await store.readPrivate("leads.json", []));
  });

  api.get("/team", admin, async (req, res) => res.json((await team()).members.map(publicMember)));
  api.post("/team", admin, async (req, res) => {
    const db = await team();
    const email = normalizeEmail(req.body?.email);
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email))
      return res.status(400).json({ error: "Enter a valid work email." });
    if (findMember(db, { email }))
      return res.status(409).json({ error: "That person is already on the allowlist." });
    const m = {
      id: `u_${crypto.randomBytes(6).toString("hex")}`,
      email,
      name: toText(String(req.body?.name || ""), 90) || email.split("@")[0],
      phone: normalizePhone(req.body?.phone || ""),
      role: ["viewer", "editor", "admin"].includes(req.body?.role) ? req.body.role : "editor",
      otpEmail: true,
      otpPhone: !!req.body?.phone,
      createdAt: new Date().toISOString(),
      addedBy: req.session.email,
    };
    db.members.push(m);
    await store.writePrivate("team.json", db);
    await log({ action: "team.add", target: `${email} (${m.role})` }, req);
    res.status(201).json(publicMember(m));
  });
  api.delete("/team/:id", admin, async (req, res) => {
    const db = await team();
    const target = findMember(db, { id: req.params.id });
    if (!target) return res.status(404).json({ error: "No such member." });
    if (target.id === req.session.id)
      return res.status(400).json({ error: "You cannot remove your own access while signed in." });
    const env = allowlistFromEnv();
    if (env.emails.includes(normalizeEmail(target.email))) {
      return res
        .status(403)
        .json({
          error:
            "That owner is defined in the server environment. Remove them from ADMIN_EMAILS and restart instead.",
        });
    }
    db.members = db.members.filter((m) => m.id !== req.params.id);
    await store.writePrivate("team.json", db);
    const killed = revokeMemberSessions(req.params.id);
    await log({ action: "team.remove", target: `${target.email} (${killed} sessions ended)` }, req);
    res.json({ ok: true, sessionsEnded: killed });
  });

  api.get("/site", auth, async (req, res) => {
    const site = await store.read("site.json", {});

    const audit = await store.readAudit(500);
    const dayAgo = Date.now() - 864e5;
    res.json({
      ...site,
      security: {
        factors: 1,
        method: "email code",
        allowlist: (await team()).members.length,
        idleMinutes: +process.env.SESSION_IDLE_MINUTES || 30,
        absoluteHours: +process.env.SESSION_ABSOLUTE_HOURS || 8,
        failed24h: audit
          .filter(
            (a) =>
              a.action.startsWith("otp.failed") ||
              a.action.startsWith("login.denied") ||
              a.action.startsWith("login.unknown")
          )
          .filter((a) => +new Date(a.at) > dayAgo).length,
        locked: 0,
        sessions: sessionCount(),
        emailDelivery: smtpReady(),
      },
    });
  });
  api.put("/site", admin, async (req, res) => {
    const site = await store.read("site.json", {});
    const next = { ...site };
    if (req.body.contact)
      next.contact = {
        ...(site.contact || {}),
        ...pick(req.body.contact, [
          "email",
          "careers",
          "security",
          "privacy",
          "phone",
          "hours",
          "bookingUrl",
        ]),
      };
    if (req.body.locations) next.locations = req.body.locations.slice(0, 8);
    if (req.body.stats)
      next.stats = {
        ...(site.stats || {}),
        ...pick(req.body.stats, ["hours_saved", "workflows", "uptime", "payback"]),
      };
    next.updated = new Date().toISOString();
    await store.write("site.json", next);
    await log({ action: "site.update", target: Object.keys(req.body).join(",") }, req);
    res.json(next);
  });

  api.get("/stats", auth, async (req, res) => {
    const blog = await readBlog();
    const reviews = await store.read("testimonials.json", []);
    res.json({
      posts: blog.posts.length,
      drafts: blog.posts.filter((p) => p.state === "draft").length,
      reviews: reviews.length,
      sessions: sessionCount(),
      build: process.env.BUILD_TAG || "dev",
    });
  });

  api.get("/activity", admin, async (req, res) => res.json(await store.readAudit(+req.query.limit || 200)));

  app.use("/api", api);

  app.use("/api", (err, req, res, next) => {
    if (!err) return next();
    if (err.type === "entity.too.large")
      return res.status(413).json({ error: "That message is too long to send here." });
    if (err.statusCode && err.statusCode < 500)
      return res
        .status(err.statusCode)
        .json({ error: "The request could not be processed. Check the highlighted fields." });
    console.error("[bywc-api] internal error on", req.method, req.path);
    return res
      .status(500)
      .json({
        error: "Something went wrong on our side. Please retry, or email hello@bytewave.consultancy.",
      });
  });
}

const pick = (obj, keys) =>
  Object.fromEntries(keys.filter((k) => typeof obj[k] === "string").map((k) => [k, obj[k].slice(0, 240)]));
