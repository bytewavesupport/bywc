import crypto from "node:crypto";
import { Router } from "express";
import "./async-routes.js";
import { mask } from "./auth.js";
import { clientIp, rateLimit } from "./security.js";
import { sanitize, toText, plainText } from "./sanitize.js";
import { sendCodeEmail, notifyLead, smtpReady } from "./notify.js";
import { verifyPassword, normalizeEmail } from "./credentials.js";
import { otpauthUrl, verifyTotp } from "./totp.js";
import { buildLlms, buildMarkdown } from "../../shared/llms.js";

const DEV_ECHO = process.env.NODE_ENV !== "production" && process.env.AUTH_DEV_ECHO === "response";
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

export function register(app, store, auth) {
  const api = Router({ mergeParams: true });
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const siteOrigin = () => (process.env.SITE_ORIGIN || "http://localhost:8787").replace(/\/$/, "");

  const log = (entry, req) =>
    store.audit({
      at: new Date().toISOString(),
      actor: entry.actor || req?.session?.email || "anonymous",
      action: entry.action,
      target: entry.target || "",
      ip: req ? clientIp(req) : undefined,
    });

  const slugify = (value = "") =>
    String(value)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 70);

  api.get(
    "/health",
    wrap(async (req, res) => {
      const record = await auth.credentials.ensure();
      res.json({
        ok: true,
        service: "bywc-api",
        env: process.env.NODE_ENV || "development",
        auth: "password+code",
        totp: !!record.totpEnrolledAt,
        delivery: { email: smtpReady() },
        idleMinutes: +process.env.SESSION_IDLE_MINUTES || 60,
        devEcho: DEV_ECHO,
      });
    })
  );

  api.post(
    "/auth/login",
    wrap(async (req, res) => {
      const ip = clientIp(req);
      const limit = rateLimit(
        `login:${ip}`,
        +process.env.RATE_MAX_LOGIN || 8,
        +process.env.RATE_WINDOW_MINUTES || 15
      );
      if (!limit.ok)
        return res.status(429).json({ error: `Too many attempts. Try again in ${limit.resetIn}s.` });

      const { email, password } = req.body || {};
      if (!EMAIL_SHAPE.test(normalizeEmail(email)) || !String(password || ""))
        return res.status(400).json({ error: "Enter your admin email and password." });

      const started = await auth.startLogin({ email, password, ip });
      if (!started.ok) {
        await log({ action: "login.failed", target: mask(email) }, req);
        return res.status(401).json({ error: started.error });
      }

      let delivery = { delivered: false, reason: "not-attempted" };
      try {
        delivery = await sendCodeEmail(started.email, started.code);
      } catch (error) {
        delivery = { delivered: false, reason: "provider-error" };
        await log({ action: "otp.delivery-failed", target: error.message.slice(0, 100) }, req);
      }
      if (process.env.OTP_SHOW_IN_LOGS === "1")
        console.log(`[bywc-api] sign-in code for ${started.masked} = ${started.code}`);
      await log({ action: "login.password-ok", target: started.masked }, req);

      res.json({
        challenge: started.challenge,
        masked: started.masked,
        expiresIn: started.expiresIn,
        delivered: delivery.delivered,
        reason: delivery.reason,
        totp: (await auth.totpState()).enrolled,
        devCode: DEV_ECHO ? started.code : undefined,
      });
    })
  );

  api.post(
    "/auth/verify",
    wrap(async (req, res) => {
      const ip = clientIp(req);
      const limit = rateLimit(
        `verify:${ip}`,
        +process.env.RATE_MAX_OTP_VERIFY || 12,
        +process.env.RATE_WINDOW_MINUTES || 15
      );
      if (!limit.ok) return res.status(429).json({ error: "Too many attempts. Try again later." });

      const { challenge, code } = req.body || {};
      if (!challenge || !/^\d{6}$/.test(String(code || "")))
        return res.status(400).json({ error: "Enter the six digits exactly as shown." });

      const result = await auth.completeLogin({ challenge, code, ip });
      if (!result.ok) {
        await log({ action: "login.code-failed", target: String(challenge).slice(0, 8) }, req);
        return res.status(401).json({ error: result.error });
      }

      const session = auth.issueSession(res, result.record, { ip, ua: req.headers["user-agent"] });
      await log({ actor: result.record.email, action: "login.success" }, req);
      res.json({
        user: { email: result.record.email, name: result.record.email.split("@")[0], role: "admin" },
        csrf: session.csrf,
        idleMinutes: session.idleMinutes,
        email: mask(result.record.email),
      });
    })
  );

  api.get("/auth/me", (req, res) => {
    const session = auth.authenticate(req);
    if (!session) return res.status(401).json({ error: "No active session." });
    res.json({
      user: { email: session.email, name: session.name, role: session.role },
      csrf: session.csrf,
      since: session.created,
      idleMinutes: Math.round(+process.env.SESSION_IDLE_MINUTES || 60),
    });
  });

  api.post("/auth/logout", (req, res) => {
    const session = auth.authenticate(req);
    if (session) log({ actor: session.email, action: "logout" }, req).catch(() => {});
    auth.destroySession(req, res);
    res.json({ ok: true });
  });

  api.post("/auth/leave", (req, res) => {
    auth.destroySession(req, res);
    res.json({ ok: true });
  });

  const guard = auth.requireAuth();

  api.get(
    "/account",
    guard,
    wrap(async (req, res) => {
      const record = await auth.credentials.ensure();
      res.json({
        email: record.email,
        totp: {
          enrolled: !!record.totpEnrolledAt,
          secret: record.totpSecret,
          uri: otpauthUrl({ secret: record.totpSecret, account: record.email }),
        },
        updatedAt: record.updatedAt,
        delivery: smtpReady(),
        idleMinutes: +process.env.SESSION_IDLE_MINUTES || 60,
      });
    })
  );

  api.post(
    "/account/password",
    guard,
    wrap(async (req, res) => {
      const { current, next } = req.body || {};
      const result = await auth.credentials.setPassword(String(current || ""), String(next || ""));
      if (!result.ok) return res.status(400).json({ error: result.error });
      await log({ action: "account.password-changed" }, req);
      res.json({ ok: true });
    })
  );

  api.post(
    "/account/email",
    guard,
    wrap(async (req, res) => {
      const { current, email } = req.body || {};
      const next = normalizeEmail(email);
      if (!EMAIL_SHAPE.test(next)) return res.status(400).json({ error: "Enter a valid email address." });
      const result = await auth.credentials.setEmail(String(current || ""), next);
      if (!result.ok) return res.status(400).json({ error: result.error });
      await log({ action: "account.email-changed", target: mask(next) }, req);
      res.json({ ok: true, email: mask(next) });
    })
  );

  api.post(
    "/account/totp/rotate",
    guard,
    wrap(async (req, res) => {
      const { current } = req.body || {};
      const record = await auth.credentials.ensure();
      if (!verifyPassword(String(current || ""), record.passwordHash))
        return res.status(400).json({ error: "Current password is wrong." });
      const result = await auth.credentials.rotateTotp();
      auth.revokeAll();
      auth.destroySession(req, res);
      await log({ action: "account.totp-rotated" }, req);
      res.json({
        ok: true,
        secret: result.record.totpSecret,
        uri: otpauthUrl({ secret: result.record.totpSecret, account: result.record.email }),
        reauth: true,
      });
    })
  );

  api.post(
    "/account/totp/confirm",
    guard,
    wrap(async (req, res) => {
      const record = await auth.credentials.ensure();
      const step = verifyTotp(record.totpSecret, req.body?.code, { after: record.totpStep });
      if (!step)
        return res
          .status(400)
          .json({ error: "That authenticator code is not right. Check the clock on your phone." });
      await auth.credentials.markTotpUsed(step);
      await log({ action: "account.totp-confirmed" }, req);
      res.json({ ok: true });
    })
  );

  const readBlog = async () => {
    const blog = await store.read("blog.json", { version: 1, posts: [] });
    if (!Array.isArray(blog.posts)) blog.posts = [];
    return blog;
  };

  const saveBlog = async (blog) => {
    blog.version = (blog.version || 0) + 1;
    blog.updated = new Date().toISOString().slice(0, 10);
    await store.write("blog.json", blog);
    return blog;
  };

  const cleanPost = (source = {}, base = {}) => {
    const out = { ...base };
    const text = (key, max = 400) =>
      typeof source[key] === "string" ? plainText(source[key], max) : undefined;
    for (const key of ["title", "topic", "date", "cover"]) {
      const value = text(key, 400);
      if (value !== undefined) out[key] = value;
    }
    if (typeof source.excerpt === "string") out.excerpt = plainText(source.excerpt, 500);
    if (typeof source.body === "string") out.body = sanitize(source.body.slice(0, 160000));
    if (typeof source.read === "number") out.read = Math.max(1, Math.min(120, Math.round(source.read)));
    if (Array.isArray(source.tags))
      out.tags = source.tags.slice(0, 12).map((tag) => String(tag).slice(0, 40));
    if (source.author)
      out.author = {
        name: toText(String(source.author.name || "")).slice(0, 80),
        role: toText(String(source.author.role || "")).slice(0, 80),
        initials: String(source.author.initials || "")
          .replace(/[^A-Za-z]/g, "")
          .slice(0, 3),
      };
    if (source.state) out.state = ["draft", "published"].includes(source.state) ? source.state : "published";
    return out;
  };

  api.get(
    "/posts",
    guard,
    wrap(async (req, res) => res.json((await readBlog()).posts))
  );

  api.post(
    "/posts",
    guard,
    wrap(async (req, res) => {
      const blog = await readBlog();
      const slug = slugify(req.body?.slug || req.body?.title || "");
      if (!slug) return res.status(400).json({ error: "A title is required so we can form a URL." });
      if (blog.posts.some((post) => post.slug === slug))
        return res.status(409).json({ error: "That slug already exists." });
      const post = cleanPost(req.body, {
        slug,
        date: new Date().toISOString().slice(0, 10),
        read: 5,
        tags: [],
        topic: "method",
        state: "published",
        cover: "/assets/img/note-cover.svg",
        author: { name: "BYWC", role: "admin · BYWC", initials: "BW" },
      });
      if (!post.title || !post.excerpt)
        return res.status(400).json({ error: "Title and excerpt are required." });
      post.updated = new Date().toISOString();
      blog.posts.push(post);
      await saveBlog(blog);
      await log({ action: "post.create", target: slug }, req);
      res.status(201).json(post);
    })
  );

  api.put(
    "/posts/:slug",
    guard,
    wrap(async (req, res) => {
      const blog = await readBlog();
      const index = blog.posts.findIndex((post) => post.slug === req.params.slug);
      if (index < 0) return res.status(404).json({ error: "No note with that slug." });
      const next = cleanPost(req.body, blog.posts[index]);
      const wanted = slugify(req.body?.slug || next.slug || "");
      if (wanted && wanted !== next.slug && blog.posts.some((post, i) => i !== index && post.slug === wanted))
        return res.status(409).json({ error: "That slug belongs to another note." });
      next.slug = wanted || next.slug;
      next.updated = new Date().toISOString();
      blog.posts[index] = next;
      await saveBlog(blog);
      await log({ action: "post.update", target: next.slug }, req);
      res.json(next);
    })
  );

  api.delete(
    "/posts/:slug",
    guard,
    wrap(async (req, res) => {
      const blog = await readBlog();
      const before = blog.posts.length;
      blog.posts = blog.posts.filter((post) => post.slug !== req.params.slug);
      if (blog.posts.length === before) return res.status(404).json({ error: "Nothing to delete." });
      await saveBlog(blog);
      await log({ action: "post.delete", target: req.params.slug }, req);
      res.json({ ok: true });
    })
  );

  api.get(
    "/reviews",
    guard,
    wrap(async (req, res) => res.json(await store.read("testimonials.json", [])))
  );

  api.post(
    "/reviews",
    guard,
    wrap(async (req, res) => {
      const list = await store.read("testimonials.json", []);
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
    })
  );

  api.put(
    "/reviews/:id",
    guard,
    wrap(async (req, res) => {
      const list = await store.read("testimonials.json", []);
      const index = list.findIndex((item) => item.id === req.params.id || item.name === req.params.id);
      if (index < 0) return res.status(404).json({ error: "Review not found." });
      list[index] = { ...list[index], ...req.body, id: list[index].id };
      await store.write("testimonials.json", list);
      await log({ action: "review.update", target: list[index].name }, req);
      res.json(list[index]);
    })
  );

  api.delete(
    "/reviews/:id",
    guard,
    wrap(async (req, res) => {
      const list = await store.read("testimonials.json", []);
      const next = list.filter((item) => item.id !== req.params.id && item.name !== req.params.id);
      if (next.length === list.length) return res.status(404).json({ error: "Nothing to delete." });
      await store.write("testimonials.json", next);
      await log({ action: "review.delete", target: req.params.id }, req);
      res.json({ ok: true });
    })
  );

  api.get(
    "/faqs",
    wrap(async (req, res) => res.json(await store.read("faqs.json", [])))
  );

  api.put(
    "/faqs",
    guard,
    wrap(async (req, res) => {
      const items = Array.isArray(req.body?.faqs) ? req.body.faqs : [];
      const cleaned = items
        .slice(0, 40)
        .map((item, index) => ({
          id: String(item.id || `f_${index}`).slice(0, 40),
          q: plainText(item.q || "", 240),
          a: plainText(item.a || "", 1200),
        }))
        .filter((item) => item.q && item.a);
      await store.write("faqs.json", cleaned);
      await log({ action: "faqs.update", target: `${cleaned.length} items` }, req);
      res.json(cleaned);
    })
  );

  api.get(
    "/llms",
    wrap(async (req, res) => {
      const [site, blog, faqs, overrides] = await Promise.all([
        store.read("site.json", {}),
        readBlog(),
        store.read("faqs.json", []),
        store.read("llms.json", { txt: null, md: null }),
      ]);
      const input = { origin: siteOrigin(), site, posts: blog.posts, faqs };
      res.json({
        llmsTxt: overrides.txt ?? buildLlms(input),
        markdown: overrides.md ?? buildMarkdown(input),
        overridden: { txt: overrides.txt !== null, md: overrides.md !== null },
        generatedAt: overrides.updatedAt || null,
        counts: { posts: blog.posts.filter((post) => post.state !== "draft").length, faqs: faqs.length },
      });
    })
  );

  api.put(
    "/llms",
    guard,
    wrap(async (req, res) => {
      const txt = typeof req.body?.llmsTxt === "string" ? req.body.llmsTxt.slice(0, 200000) : null;
      const md = typeof req.body?.markdown === "string" ? req.body.markdown.slice(0, 400000) : null;
      await store.write("llms.json", { txt, md, updatedAt: new Date().toISOString() });
      await log({ action: "llms.update" }, req);
      res.json({ ok: true });
    })
  );

  api.post(
    "/llms/regenerate",
    guard,
    wrap(async (req, res) => {
      await store.write("llms.json", { txt: null, md: null, updatedAt: new Date().toISOString() });
      await log({ action: "llms.regenerate" }, req);
      res.json({ ok: true });
    })
  );

  api.post(
    "/leads",
    wrap(async (req, res) => {
      const ip = clientIp(req);
      const limit = rateLimit(`lead:${ip}`, 5, 10);
      if (!limit.ok)
        return res.status(429).json({ error: "Too many enquiries from this address right now." });
      const body = req.body || {};
      if (body._honey || body.website) return res.json({ ok: true, reference: "filtered" });
      const email = normalizeEmail(body.email);
      if (!EMAIL_SHAPE.test(email))
        return res.status(400).json({ error: "A valid email address is required." });
      const message = String(body.message || "")
        .trim()
        .slice(0, 6000);
      if (message.length < 40)
        return res.status(400).json({ error: "Please describe the process in a little more detail." });
      if (String(body.name || "").trim().length < 2)
        return res.status(400).json({ error: "Please give us a name to reply to." });

      const lead = {
        id: `e_${crypto.randomBytes(6).toString("hex")}`,
        at: new Date().toISOString(),
        state: "new",
        name: String(body.name).trim().slice(0, 120),
        email,
        phone: String(body.phone || "").slice(0, 32),
        org: String(body.org || "").slice(0, 160),
        industry: String(body.industry || "").slice(0, 40),
        needs: (Array.isArray(body.needs) ? body.needs : [])
          .slice(0, 10)
          .map((need) => String(need).slice(0, 60)),
        budget: String(body.budget || "").slice(0, 60),
        timeline: String(body.timeline || "").slice(0, 60),
        page: String(body.page || "").slice(0, 120),
        message,
      };
      const list = await store.readPrivate("leads.json", []);
      list.unshift(lead);
      await store.writePrivate("leads.json", list.slice(0, 4000));
      await log({ actor: "public", action: "lead.create", target: lead.email }, req);
      notifyLead(lead).catch(() => {});
      res.status(201).json({ ok: true, reference: lead.id });
    })
  );

  api.get(
    "/leads",
    guard,
    wrap(async (req, res) => res.json(await store.readPrivate("leads.json", [])))
  );

  api.put(
    "/leads/:id",
    guard,
    wrap(async (req, res) => {
      const list = await store.readPrivate("leads.json", []);
      const lead = list.find((item) => item.id === req.params.id);
      if (!lead) return res.status(404).json({ error: "Enquiry not found." });
      lead.state = ["new", "replied", "archived", "spam"].includes(req.body?.state)
        ? req.body.state
        : lead.state;
      lead.updatedAt = new Date().toISOString();
      lead.by = req.session.email;
      await store.writePrivate("leads.json", list);
      await log({ action: "lead.state", target: `${lead.id} → ${lead.state}` }, req);
      res.json(lead);
    })
  );

  api.delete(
    "/leads/:id",
    guard,
    wrap(async (req, res) => {
      const list = await store.readPrivate("leads.json", []);
      const next = list.filter((item) => item.id !== req.params.id);
      if (next.length === list.length) return res.status(404).json({ error: "Nothing to delete." });
      await store.writePrivate("leads.json", next);
      await log({ action: "lead.delete", target: req.params.id }, req);
      res.json({ ok: true });
    })
  );

  api.get(
    "/site",
    guard,
    wrap(async (req, res) => {
      const site = await store.read("site.json", {});
      const audit = await store.readAudit(500);
      const dayAgo = Date.now() - 86400000;
      const record = await auth.credentials.ensure();
      res.json({
        ...site,
        security: {
          email: mask(record.email),
          totp: !!record.totpEnrolledAt,
          emailDelivery: smtpReady(),
          idleMinutes: +process.env.SESSION_IDLE_MINUTES || 60,
          absoluteHours: +process.env.SESSION_ABSOLUTE_HOURS || 12,
          failed24h: audit.filter(
            (entry) => entry.action.startsWith("login.") && +new Date(entry.at) > dayAgo
          ).length,
          sessions: auth.sessionCount(),
        },
      });
    })
  );

  api.put(
    "/site",
    guard,
    wrap(async (req, res) => {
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
            "response_sla",
          ]),
        };
      if (Array.isArray(req.body.locations)) next.locations = req.body.locations.slice(0, 8);
      if (req.body.stats)
        next.stats = {
          ...(site.stats || {}),
          ...pick(req.body.stats, ["hours_saved", "workflows", "uptime", "payback"]),
        };
      next.updated = new Date().toISOString();
      await store.write("site.json", next);
      await log({ action: "site.update", target: Object.keys(req.body).join(",") }, req);
      res.json(next);
    })
  );

  api.get(
    "/stats",
    guard,
    wrap(async (req, res) => {
      const [blog, reviews, leads, faqs] = await Promise.all([
        readBlog(),
        store.read("testimonials.json", []),
        store.readPrivate("leads.json", []),
        store.read("faqs.json", []),
      ]);
      res.json({
        posts: blog.posts.length,
        drafts: blog.posts.filter((post) => post.state === "draft").length,
        reviews: reviews.length,
        faqs: faqs.length,
        leads: leads.length,
        newLeads: leads.filter((lead) => lead.state === "new").length,
        sessions: auth.sessionCount(),
      });
    })
  );

  api.get(
    "/activity",
    guard,
    wrap(async (req, res) => res.json(await store.readAudit(+req.query.limit || 200)))
  );

  app.use("/api", api);

  app.use("/api", (err, req, res, next) => {
    if (!err) return next();
    if (err.type === "entity.too.large")
      return res.status(413).json({ error: "That message is too long to send here." });
    if (err.statusCode && err.statusCode < 500)
      return res
        .status(400)
        .json({ error: "The request could not be processed. Check the highlighted fields." });
    console.error("[bywc-api] internal error on", req.method, req.path, err.message);
    return res.status(500).json({ error: "Something went wrong on our side. Please retry." });
  });
}

const pick = (source, keys) =>
  Object.fromEntries(
    keys.filter((key) => typeof source[key] === "string").map((key) => [key, source[key].slice(0, 240)])
  );
