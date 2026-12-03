import { Router } from "express";
import {
  issueSession,
  authenticate,
  destroySession,
  requireAuth,
  revokeMemberSessions,
  sessionCount,
  beginOtp,
  verifyOtp,
  findMember,
  allowlistFromEnv,
  normalizeEmail,
  normalizePhone,
  googleAuthorizeUrl,
  googleTokenExchange,
  verifyIdToken,
  googleStates,
  TWO_FACTOR,
} from "./auth.js";
import { sendCodeEmail, sendCodeSms, notifyLead, smtpReady, smsReady } from "./notify.js";
import { clientIp, rateLimit, newToken, setCookie, readCookie, delCookie, digest } from "./security.js";
import { sanitize, toText, plainText } from "./sanitize.js";
import crypto from "node:crypto";

const PENDING_COOKIE = "bywc_pending";

export function register(app, store) {
  const api = Router({ mergeParams: true });

  api.get("/health", (req, res) => {
    res.json({
      ok: true,
      service: "bywc-api",
      build: process.env.BUILD_TAG || "dev",
      twoFactor: TWO_FACTOR,
      delivery: { email: smtpReady(), sms: smsReady() },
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
      };
      await store.writePrivate("team.json", db);
    }

    for (const email of env.emails) {
      if (!findMember(db, { email })) {
        db.members.push(memberFrom(email, null, env.roles[email] || "admin", env));
        await store.writePrivate("team.json", db);
      }
    }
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
      google: !!email,
      otpEmail: !!email,
      otpPhone: !!(phone || env?.phones?.length),
      createdAt: new Date().toISOString(),
    };
  }
  const publicMember = (m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    phone: m.phone,
    role: m.role,
    google: m.google,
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

  api.get("/auth/google/start", async (req, res) => {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      return res.status(503).json({ error: "Google sign-in is not configured on this server yet." });
    }
    const { url } = googleAuthorizeUrl();
    res.redirect(url);
  });

  api.get("/auth/google/callback", async (req, res) => {
    const { code, state, error } = req.query;
    const back = (e) => res.redirect(`/admin/?auth=${e}`);
    if (error) return back("provider-error");
    if (!code || !state) return back("bad-request");
    const pending = googleStates.get(state);
    if (!pending) return back("expired-state");
    googleStates.delete(state);
    try {
      const tokens = await googleTokenExchange(code, pending.verifier);
      const claims = await verifyIdToken(tokens.id_token, pending.nonce);
      const email = normalizeEmail(claims.email);
      if (claims.email_verified !== true) {
        await log({ action: "login.rejected", target: "unverified email" }, req);
        return back("email-unverified");
      }
      const db = await team();
      const member = findMember(db, { email });
      if (!member) {
        await log({ action: "login.denied", target: email }, req);
        return res.status(403).redirect(`/admin/?auth=not-allowed`);
      }
      if (TWO_FACTOR) {
        const ticket = newToken(24);
        await store.writePrivate(`pending-${digest(ticket)}.json`, {
          userId: member.id,
          email,
          at: Date.now(),
        });
        setCookie(res, PENDING_COOKIE, ticket, { maxAge: 10 * 60 });
        await log({ actor: email, action: "login.identity-ok", target: "awaiting second factor" }, req);
        return res.redirect("/admin/?auth=second-factor");
      }
      const { csrf } = issueSession(res, member, { ip: clientIp(req), ua: req.headers["user-agent"] });
      await log({ actor: email, action: "login.success", target: "google" }, req);
      return res.redirect("/admin/");
    } catch (e) {
      await log({ action: "login.error", target: e.message.slice(0, 120) }, req);
      return back("failed");
    }
  });

  api.post("/auth/otp/start", async (req, res) => {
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

    const channel = req.body?.channel === "phone" ? "phone" : "email";
    const value = channel === "email" ? normalizeEmail(req.body?.value) : normalizePhone(req.body?.value);
    if (!value) return res.status(400).json({ error: "Enter the email or phone number on the allowlist." });

    const db = await team();
    const member = channel === "email" ? findMember(db, { email: value }) : findMember(db, { phone: value });
    if (!member) {
      await log({ action: "login.unknown-identity", target: `${channel}:masked` }, req);
      return res.status(401).json({ error: "If that address is on the allowlist, a code is on its way." });
    }
    const perDest = rateLimit(
      `otpdest:${channel}:${digest(value)}`,
      +process.env.RATE_MAX_OTP_PER_DEST || 4,
      +process.env.RATE_WINDOW_MINUTES || 15
    );
    if (!perDest.ok)
      return res
        .status(429)
        .json({ error: `That ${channel} already has codes in flight. Wait ${perDest.resetIn}s.` });

    const otp = beginOtp(member, channel);

    if (process.env.NODE_ENV !== "production" && process.env.AUTH_DEV_ECHO) {
      console.log(
        `[bywc-api][dev] one-time code for ${otp.masked} = ${otp.code} (expires in ${otp.expiresIn}s)`
      );
    }
    let delivery = { delivered: false, reason: "not-attempted" };
    try {
      delivery =
        channel === "email"
          ? await sendCodeEmail(member.email, otp.code)
          : await sendCodeSms(member.phone, otp.code);
    } catch (e) {
      delivery = { delivered: false, reason: "provider-error" };
      await log({ actor: member.email, action: "otp.delivery-failed", target: e.message.slice(0, 100) }, req);
    }
    await log({ actor: member.email, action: "otp.sent", target: `${channel} ${otp.masked}` }, req);

    const devCode =
      process.env.NODE_ENV !== "production" && process.env.AUTH_DEV_ECHO === "response"
        ? otp.code
        : undefined;
    res.json({
      challenge: otp.id,
      masked: otp.masked,
      expiresIn: otp.expiresIn,
      delivered: delivery.delivered,
      reason: delivery.reason,
      devCode,
    });
  });

  api.post("/auth/otp/verify", async (req, res) => {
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

    let identityOk = !TWO_FACTOR;
    const ticket = readCookie(req, PENDING_COOKIE);
    if (TWO_FACTOR && ticket) {
      const rec = await store.readPrivate(`pending-${digest(ticket)}.json`, null);
      identityOk = !!rec && rec.userId === member.id && Date.now() - rec.at < 10 * 60_000;
      if (identityOk) delCookie(res, PENDING_COOKIE);
    }
    if (!identityOk) {
      await log(
        { actor: member.email, action: "login.blocked", target: "second factor without verified identity" },
        req
      );
      return res.status(403).json({ error: "Complete Google sign-in first, then enter the code." });
    }

    const { csrf } = issueSession(res, member, { ip, ua: req.headers["user-agent"] });
    await log({ actor: member.email, action: "login.success", target: `otp/${result.channel}` }, req);
    res.json({
      user: { ...publicMember(member), caps: caps(member.role) },
      csrf,
      idleMinutes: +process.env.SESSION_IDLE_MINUTES || 30,
    });
  });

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
      google: true,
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
        factors: TWO_FACTOR ? 2 : 1,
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
        smsDelivery: smsReady(),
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
