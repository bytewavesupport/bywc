(() => {
  "use strict";

  const API = (window.BYWC_API || "/api").replace(/\/$/, "");
  const qs = (s, r = document) => r.querySelector(s);
  const qsa = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s = "") =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
    );
  const stamp = (iso) =>
    iso
      ? new Date(iso).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "—";
  const debounce = (fn, ms = 180) => {
    let t;
    return (...a) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...a), ms);
    };
  };

  const BASE = (document.querySelector('meta[name="bywc-base"]')?.content || "").replace(/\/$/, "");
  const postHref = (slug) => BASE + "/blog/post?slug=" + slug;

  const S = { user: null, csrf: "", cache: {} };

  async function req(path, { method = "GET", body } = {}) {
    const res = await fetch(API + path, {
      method,
      credentials: "include",
      cache: "no-store",
      headers: {
        accept: "application/json",
        ...(body !== undefined ? { "content-type": "application/json", "x-csrf-token": S.csrf } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && S.user) {
      toGate("Your session ended. Sign in again to continue.");
      throw new Error("session ended");
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const e = new Error(data.error || `The server responded ${res.status}.`);
      e.status = res.status;
      throw e;
    }
    return res.status === 204 ? null : res.json();
  }

  function toast(msg, kind = "") {
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.textContent = msg;
    qs("#notify").appendChild(el);
    setTimeout(() => el.remove(), 5200);
  }

  function toGate(message) {
    S.user = null;
    S.csrf = "";
    S.cache = {};
    qs("#app").hidden = true;
    qs("#gate").hidden = false;
    if (message) qs("#gateErr").textContent = message;
  }

  function enter(session) {
    S.user = session.user;
    S.csrf = session.csrf || "";
    qs("#gate").hidden = true;
    qs("#app").hidden = false;
    const u = session.user;
    qs("#who").innerHTML =
      `<span class="av">${esc((u.name || "?").trim().slice(0, 1))}</span><div><b>${esc(u.name)}</b><span>${esc(u.role)}${session.idleMinutes ? ` · ${session.idleMinutes}m idle` : ""}</span></div>`;
    qsa(".view").forEach((v) => (v.hidden = v.dataset.view !== "overview"));
    qsa("#nav button").forEach((b) => b.setAttribute("aria-current", String(b.dataset.view === "overview")));
    open("overview");
  }

  function gate() {
    const err = qs("#gateErr");
    const setBusy = (btn, on, label) => {
      btn.disabled = on;
      btn.innerHTML = on ? `<span class="spin"></span><span>${label}</span>` : `<span>${label}</span>`;
    };

    qs("#btnGoogle").addEventListener("click", (e) => {
      err.textContent = "";
      setBusy(e.currentTarget, true, "Redirecting to Google…");
      location.href = `${API}/auth/google/start`;
    });

    let channel = "email";
    const setChannel = (c) => {
      channel = c;
      qs("#tabEmail").setAttribute("aria-selected", String(c === "email"));
      qs("#tabPhone").setAttribute("aria-selected", String(c === "phone"));
      qs("#otpEmail").hidden = c !== "email";
      qs("#otpPhone").hidden = c !== "phone";
      qs("#codePane").hidden = true;
      err.textContent = "";
    };
    qs("#tabEmail").addEventListener("click", () => setChannel("email"));
    qs("#tabPhone").addEventListener("click", () => setChannel("phone"));

    let challenge = null;
    qs("#btnSend").addEventListener("click", async () => {
      err.textContent = "";
      const value = (channel === "email" ? qs("#otpEmail").value : qs("#otpPhone").value).trim();
      if (!value) {
        err.textContent = `Enter the ${channel === "email" ? "email" : "phone number"} on the allowlist.`;
        return;
      }
      if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(value)) {
        err.textContent = "That email address is not valid.";
        return;
      }
      if (channel === "phone" && !/^\+?[\d ()\-.]{8,20}$/.test(value)) {
        err.textContent = "Digits and an optional leading + only.";
        return;
      }
      const btn = qs("#btnSend");
      setBusy(btn, true, "Sending…");
      try {
        const r = await req("/auth/otp/start", { method: "POST", body: { channel, value } });
        challenge = r.challenge;
        qs("#codePane").hidden = false;
        if (r.devCode) {
          qsa("#codes input").forEach((b, i) => (b.value = String(r.devCode)[i] || ""));
          qs("#gateNote").innerHTML =
            "<b>Demo mode:</b> this server has no mail provider configured, so it returned the code directly to fill the box. In production the code arrives by email or SMS and never crosses the network in a response.";
        } else
          qs("#gateNote").textContent
            ? `Code sent to ${r.masked}. It expires in ${Math.round(r.expiresIn / 60)} minutes and works once.`
            : `Code prepared for ${r.masked}, but this server has no ${channel} delivery configured yet — an admin must finish that setup.`;
        qs("#codes").firstElementChild.focus();
      } catch (e) {
        err.textContent = e.message;
      } finally {
        setBusy(btn, false, "Send a new code");
      }
    });

    const boxes = qsa("#codes input");
    boxes.forEach((b, i) => {
      b.addEventListener("input", () => {
        const digits = b.value.replace(/\D/g, "");
        if (digits.length > 1) {
          boxes.forEach((x, k) => (x.value = digits[k] || ""));
          (boxes[Math.min(digits.length, boxes.length - 1)] || b).focus();
          return;
        }
        b.value = digits.slice(0, 1);
        if (b.value && boxes[i + 1]) boxes[i + 1].focus();
      });
      b.addEventListener("keydown", (e) => {
        if (e.key === "Backspace" && !b.value && boxes[i - 1]) boxes[i - 1].focus();
        if (e.key === "Enter") {
          e.preventDefault();
          qs("#otpForm").requestSubmit();
        }
      });
      b.addEventListener("paste", (e) => {
        e.preventDefault();
        const digits = (e.clipboardData.getData("text") || "").replace(/\D/g, "").slice(0, 6).split("");
        boxes.forEach((x, k) => (x.value = digits[k] || ""));
        (boxes[Math.min(digits.length, 5)] || boxes[5]).focus();
      });
    });

    qs("#otpForm").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const code = boxes.map((b) => b.value).join("");
      err.textContent = "";
      if (code.length !== 6) {
        err.textContent = "Enter all six digits.";
        return;
      }
      const btn = qs("#btnVerify");
      setBusy(btn, true, "Verifying…");
      try {
        const session = await req("/auth/otp/verify", { method: "POST", body: { challenge, code } });
        boxes.forEach((b) => (b.value = ""));
        enter(session);
        toast(`Signed in as ${session.user.name}`, "toast--ok");
      } catch (e) {
        err.textContent = e.message;
        if (e.status === 401) boxes.forEach((b) => (b.value = ""));
      } finally {
        setBusy(btn, false, "Verify and enter");
      }
    });

    qs("#btnSignOut").addEventListener("click", async () => {
      try {
        await req("/auth/logout", { method: "POST", body: {} });
      } catch {}
      toGate("Signed out. The session was revoked on the server.");
      location.href = "/admin/";
    });
  }

  qs("#nav").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-view]");
    if (!b) return;
    qsa("#nav button").forEach((x) => x.setAttribute("aria-current", String(x === b)));
    qsa(".view").forEach((v) => (v.hidden = v.dataset.view !== b.dataset.view));
    open(b.dataset.view);
  });

  function open(view) {
    const run = { overview, notes, reviews, enquiries, team, settings, activity }[view];
    if (!run) return;
    run().catch((e) => {
      if (e.message !== "session ended") {
        toast(`${view}: ${e.message}`, "toast--err");
        const pill = qs("#healthPill");
        if (pill && view === "overview") pill.textContent = `could not load: ${e.message}`;
        const slot = qs(`[data-view="${view}"] .card`);
        if (slot && !slot.dataset.filled)
          slot.insertAdjacentHTML("beforeend", `<p class="dim sm">Could not load: ${esc(e.message)}</p>`);
      }
    });
  }

  async function overview() {
    const [stats, leads, log, posts] = await Promise.all([
      req("/stats"),
      req("/leads"),
      req("/activity?limit=9"),
      req("/posts"),
    ]);
    S.cache.leads = leads;
    S.cache.posts = posts;

    const health = await req("/health").catch(() => ({}));
    qs("#healthPill").textContent = health.ok
      ? `${health.twoFactor ? "two-factor on" : "single factor"} · delivery ${
          Object.entries(health.delivery || {})
            .filter(([, v]) => v)
            .map(([k]) => k)
            .join("+") || "unconfigured"
        }`
      : "api unreachable";
    if (health.devEcho) {
      const warn = document.createElement("div");
      warn.className = "card";
      warn.style.borderLeft = "3px solid #C46A0C";
      warn.innerHTML =
        "<b>Demo configuration active.</b> <span class='dim sm'>AUTH_DEV_ECHO is on, so one-time codes bypass email/SMS. Set <code>NODE_ENV=production</code> and remove it before this portal faces the internet.</span>";
      if (!qs("#devWarn")) {
        warn.id = "devWarn";
        qs("#kpis").before(warn);
      }
    }
    qsa("[data-count]").forEach((el) => {
      const n = {
        notes: posts.length,
        reviews: stats.reviews,
        leads: leads.filter((l) => l.state === "new").length,
      }[el.dataset.count];
      el.textContent = n ?? "·";
    });
    const fresh = leads.filter((l) => l.state === "new");
    qs("#kpis").innerHTML = [
      ["Unreplied", fresh.length, `${leads.length} total on file`],
      [
        "Published",
        posts.filter((p) => p.state !== "draft").length,
        `${posts.filter((p) => p.state === "draft").length} draft(s)`,
      ],
      ["Reviews", stats.reviews || 0, "on the public page"],
      ["Active sessions", stats.sessions ?? 0, "expire after 30m idle"],
    ]
      .map(([l, v, s]) => `<div class="card kpi"><span>${esc(l)}</span><b>${v}</b><i>${esc(s)}</i></div>`)
      .join("");

    qs("#hotLeads").innerHTML = fresh.length
      ? fresh
          .slice(0, 5)
          .map(
            (l) =>
              `<div style="display:flex;gap:.6rem;align-items:center;padding:.5rem 0;border-bottom:1px solid rgba(233,237,245,.07)"><span class="pill pill--new">new</span><div style="min-width:0;flex:1"><b class="sm">${esc(l.name)}</b> <span class="dim sm">· ${esc(l.industry || "—")}</span><p class="dim sm" style="margin:.15rem 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(l.message)}</p></div><span class="mono dim sm">${stamp(l.at)}</span></div>`
          )
          .join("")
      : `<p class="dim sm">Nothing waiting — every enquiry has an answer.</p>`;

    qs("#recentLog").innerHTML =
      log.map(logLine).join("") || `<p class="dim sm">No recorded activity yet.</p>`;

    const buckets = Array.from({ length: 14 }, (_, i) => {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - (13 - i));
      const to = +d + 864e5;
      return leads.filter((l) => {
        const t = +new Date(l.at);
        return t >= +d && t < to;
      }).length;
    });
    const max = Math.max(1, ...buckets);
    qs("#spark").innerHTML = buckets
      .map((v, i) => {
        const d = new Date();
        d.setDate(d.getDate() - (13 - i));
        return `<div title="${d.toDateString()}: ${v} ${v === 1 ? "enquiry" : "enquiries"}" style="flex:1;height:${v ? Math.max(9, (v / max) * 100) : 4}%;border-radius:3px;background:linear-gradient(180deg,#2D6C8F,#244B62);opacity:${v ? 0.45 + 0.55 * (v / max) : 0.1}"></div>`;
      })
      .join("");
    if (!leads.length) {
      qs("#spark").innerHTML =
        `<div style="margin:auto;font:400 .82rem var(--font-mono);color:#6b768d;padding-bottom:.4rem">no enquiries in the last 14 days — the chart fills in as they arrive</div>`;
    } else if (!qs(".spark-axis")) {
      const axis = document.createElement("div");
      axis.className = "spark-axis";
      axis.innerHTML = `<span>14 days ago</span><span>${buckets.reduce((a, b) => a + b, 0)} total</span><span>today</span>`;
      qs("#spark").parentElement.appendChild(axis);
    }
  }
  const logLine = (a) =>
    `<div><time>${stamp(a.at)}</time><b>${esc(a.action)}</b><span title="${esc(a.actor || "")}">${esc(a.actor || "")}${a.target ? " · " + esc(a.target) : ""}</span></div>`;

  async function notes() {
    const posts = (S.cache.posts = S.cache.posts || (await req("/posts")));
    const q = (qs("#noteSearch").value || "").toLowerCase();
    const st = qs("#noteState").value;
    const list = posts.filter(
      (p) =>
        (!st || (p.state || "published") === st) &&
        (!q || `${p.title} ${p.topic} ${p.slug}`.toLowerCase().includes(q))
    );
    qs("#noteCount").textContent = `${list.length} of ${posts.length}`;
    qs("#notesBody").innerHTML =
      list
        .map(
          (p) =>
            `<tr><td><b>${esc(p.title)}</b><div class="dim sm mono">/blog/post?slug=${esc(p.slug)}</div></td><td class="sm">${esc(p.topic)}</td><td><span class="pill pill--${p.state === "draft" ? "draft" : "pub"}">${esc(p.state || "published")}</span></td><td class="dim sm">${stamp(p.updated || p.date)}</td><td><button class="btn btn--s" data-edit="${esc(p.slug)}" type="button">Edit</button> <button class="btn btn--s btn--d" data-del="${esc(p.slug)}" type="button">Delete</button></td></tr>`
        )
        .join("") || `<tr><td colspan="5" class="dim">Nothing matches that filter.</td></tr>`;

    qsa("[data-edit]").forEach((b) =>
      b.addEventListener("click", () => noteEditor(posts.find((p) => p.slug === b.dataset.edit)))
    );
    qsa("[data-del]").forEach((b) =>
      b.addEventListener("click", async () => {
        const p = posts.find((x) => x.slug === b.dataset.del);
        if (!confirm(`Delete “${p.title}”? It disappears from the live site immediately.`)) return;
        try {
          await req(`/posts/${encodeURIComponent(p.slug)}`, { method: "DELETE" });
          S.cache.posts = null;
          toast("Note deleted", "toast--ok");
          notes();
        } catch (e) {
          toast(e.message, "toast--err");
        }
      })
    );
  }

  function noteEditor(p) {
    const host = qs("#noteEditor");
    const val = (k, d = "") => esc(p?.[k] ?? d);
    host.innerHTML = `<div class="card" style="margin-top:.9rem;border-color:rgba(77,216,255,.34)">
      <h3>${p ? "Edit note" : "New field note"}</h3>
      <div class="grid g2">
        <div class="field"><label for="n-title">Title</label><input id="n-title" value="${val("title")}" placeholder="What the audit actually decides"></div>
        <div class="field"><label for="n-slug">Slug <span class="dim">(URL: /blog/post?slug=…)</span></label><input id="n-slug" value="${val("slug")}" placeholder="generated from the title if left empty"></div>
        <div class="field"><label for="n-topic">Topic</label><input id="n-topic" value="${val("topic", "method")}" placeholder="healthcare · ai-agents · architecture"></div>
        <div class="field"><label for="n-tags">Tags, comma separated</label><input id="n-tags" value="${esc((p?.tags || []).join(", "))}"></div>
        <div class="field"><label for="n-date">Publish date</label><input id="n-date" type="date" value="${val("date", new Date().toISOString().slice(0, 10))}"></div>
        <div class="field"><label for="n-read">Reading time (minutes)</label><input id="n-read" type="number" min="1" max="90" value="${p?.read || 6}"></div>
        <div class="field"><label for="n-aname">Author</label><input id="n-aname" value="${esc(p?.author?.name || S.user?.name || "")}"></div>
        <div class="field"><label for="n-arole">Author role</label><input id="n-arole" value="${esc(p?.author?.role || S.user?.role || "")}"></div>
      </div>
      <div class="field"><label for="n-ex">Excerpt — shown in lists and search results</label><textarea id="n-ex" style="min-height:70px">${val("excerpt")}</textarea></div>
      <div class="field"><label for="n-body">Body (HTML: h2, h3, p, ul, ol, blockquote, table, a, img, code — everything else is stripped on save)</label><textarea id="n-body">${val("body")}</textarea></div>
      <div class="toolbar" style="margin:0">
        <button class="btn btn--p" id="n-publish" type="button">${p ? "Save and publish" : "Create and publish"}</button>
        <button class="btn" id="n-draft" type="button">Save as draft</button>
        <a class="btn" href="${postHref(val("slug"))}" target="_blank" rel="noopener">View live</a>
        <button class="btn" id="n-close" type="button">Close</button>
      </div>
    </div>`;
    host.scrollIntoView({ behavior: "smooth", block: "nearest" });
    qs("#n-close").addEventListener("click", () => (host.innerHTML = ""));

    const save = async (state) => {
      const btn = qs(state === "draft" ? "#n-draft" : "#n-publish");
      btn.disabled = true;
      const body = {
        title: qs("#n-title").value.trim(),
        slug: qs("#n-slug").value.trim(),
        topic: qs("#n-topic").value.trim() || "method",
        tags: qs("#n-tags")
          .value.split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        date: qs("#n-date").value,
        read: +qs("#n-read").value || 5,
        excerpt: qs("#n-ex").value.trim(),
        body: qs("#n-body").value,
        author: {
          name: qs("#n-aname").value.trim(),
          role: qs("#n-arole").value.trim(),
          initials: (qs("#n-aname").value.match(/\b\w/g) || []).slice(0, 2).join("").toUpperCase(),
        },
        state,
      };
      if (!body.title || body.excerpt.length < 30) {
        toast("Add a title and an excerpt of at least 30 characters.", "toast--err");
        btn.disabled = false;
        return;
      }
      try {
        const saved = p
          ? await req(`/posts/${encodeURIComponent(p.slug)}`, { method: "PUT", body })
          : await req("/posts", { method: "POST", body });
        S.cache.posts = null;
        host.innerHTML = "";
        toast(
          state === "draft"
            ? `Draft saved as ${saved.slug}`
            : `Published — live at /blog/post?slug=${saved.slug}`,
          "toast--ok"
        );
        notes();
      } catch (e) {
        toast(e.message, "toast--err");
      } finally {
        btn.disabled = false;
      }
    };
    qs("#n-publish").addEventListener("click", () => save("published"));
    qs("#n-draft").addEventListener("click", () => save("draft"));
  }

  async function reviews() {
    const list = (S.cache.reviews = S.cache.reviews || (await req("/reviews")));
    qs("#reviewsBody").innerHTML =
      list
        .map(
          (r, i) =>
            `<tr><td><b>${esc(r.name)}</b><div class="dim sm">${esc(r.role)}</div></td><td class="sm">${esc(r.org)}</td><td class="sm">${esc(r.industry)}</td><td class="dim sm">${esc(r.outcome || "—")}</td><td><button class="btn btn--s" data-edi="${i}" type="button">Edit</button> <button class="btn btn--s btn--d" data-rdel="${esc(r.id || r.name)}" type="button">Remove</button></td></tr>`
        )
        .join("") || `<tr><td colspan="5" class="dim">No reviews published yet.</td></tr>`;
    qsa("[data-edi]").forEach((b) => b.addEventListener("click", () => reviewEditor(list[+b.dataset.edi])));
    qsa("[data-rdel]").forEach((b) =>
      b.addEventListener("click", async () => {
        if (!confirm("Remove this review from the public page?")) return;
        try {
          await req(`/reviews/${encodeURIComponent(b.dataset.rdel)}`, { method: "DELETE" });
          S.cache.reviews = null;
          toast("Review removed", "toast--ok");
          reviews();
        } catch (e) {
          toast(e.message, "toast--err");
        }
      })
    );
  }

  function reviewEditor(r) {
    const host = qs("#reviewEditor");
    const val = (k, d = "") => esc(r?.[k] ?? d);
    host.innerHTML = `<div class="card" style="margin-top:.9rem;border-color:rgba(77,216,255,.34)">
      <h3>${r ? "Edit review" : "Add review"}</h3>
      <div class="grid g2">
        <div class="field"><label for="r-name">Person</label><input id="r-name" value="${val("name")}"></div>
        <div class="field"><label for="r-role">Role</label><input id="r-role" value="${val("role")}"></div>
        <div class="field"><label for="r-org">Organisation</label><input id="r-org" value="${val("org")}"></div>
        <div class="field"><label for="r-ind">Industry</label><input id="r-ind" value="${val("industry", "healthcare")}" list="indList"><datalist id="indList"><option value="healthcare"><option value="real-estate"><option value="logistics"><option value="fintech"><option value="retail"><option value="public"></datalist></div>
        <div class="field"><label for="r-out">Outcome, short</label><input id="r-out" value="${val("outcome")}" placeholder="71% less re-keying"></div>
        <div class="field"><label for="r-rate">Rating</label><input id="r-rate" type="number" min="1" max="5" value="${r?.rating || 5}"></div>
      </div>
      <div class="field"><label for="r-q">Quote — verbatim, trimmed only for length</label><textarea id="r-q" style="min-height:110px">${val("quote")}</textarea></div>
      <div class="toolbar" style="margin:0"><button class="btn btn--p" id="r-save" type="button">${r ? "Save review" : "Publish review"}</button><button class="btn" id="r-close" type="button">Close</button></div>
    </div>`;
    host.scrollIntoView({ behavior: "smooth", block: "nearest" });
    qs("#r-close").addEventListener("click", () => (host.innerHTML = ""));
    qs("#r-save").addEventListener("click", async () => {
      const body = {
        name: qs("#r-name").value.trim(),
        role: qs("#r-role").value.trim(),
        org: qs("#r-org").value.trim(),
        industry: qs("#r-ind").value.trim(),
        outcome: qs("#r-out").value.trim(),
        quote: qs("#r-q").value.trim(),
        rating: +qs("#r-rate").value || 5,
        initials: (qs("#r-name").value.match(/\b\w/g) || []).slice(0, 2).join("").toUpperCase(),
      };
      if (!body.name || body.quote.length < 60) {
        toast("Name plus a quote of at least 60 characters, please.", "toast--err");
        return;
      }
      try {
        if (r) await req(`/reviews/${encodeURIComponent(r.id || r.name)}`, { method: "PUT", body });
        else await req("/reviews", { method: "POST", body });
        S.cache.reviews = null;
        host.innerHTML = "";
        toast("Review published to /testimonials/", "toast--ok");
        reviews();
      } catch (e) {
        toast(e.message, "toast--err");
      }
    });
  }

  async function enquiries() {
    const all = (S.cache.leads = S.cache.leads || (await req("/leads")));
    const f = qs("#leadFilter").value;
    const q = (qs("#leadSearch").value || "").toLowerCase();
    const list = all.filter(
      (l) =>
        (!f || l.state === f) &&
        (!q || `${l.name} ${l.email} ${l.org} ${l.message} ${l.industry}`.toLowerCase().includes(q))
    );
    qs("#leadCount").textContent = `${list.length} of ${all.length}`;
    qs("#leadsList").innerHTML =
      list
        .map(
          (l) => `<div class="card" data-lead="${esc(l.id)}">
        <div style="display:flex;gap:.6rem;align-items:center;flex-wrap:wrap"><b>${esc(l.name)}</b><span class="dim sm">${esc(l.org || "—")}</span><span class="pill pill--${esc(l.state)}">${esc(l.state)}</span><span class="mono dim sm" style="margin-left:auto">${stamp(l.at)}</span></div>
        <p class="mono dim sm" style="margin:.4rem 0">${esc(l.email)}${l.phone ? " · " + esc(l.phone) : ""} · ${esc(l.industry || "—")}${l.needs?.length ? " · " + esc(l.needs.join(", ")) : ""}${l.budget ? " · " + esc(l.budget) : ""}${l.timeline ? " · " + esc(l.timeline) : ""}</p>
        <p style="margin:.2rem 0 .7rem;font-size:.9rem;white-space:pre-wrap">${esc(l.message)}</p>
        <div class="toolbar" style="margin:0">
          <button class="btn btn--s" data-act="replied" type="button">Mark replied</button>
          <button class="btn btn--s" data-act="archived" type="button">Archive</button>
          <button class="btn btn--s" data-act="spam" type="button">Spam</button>
          <a class="btn btn--s" href="mailto:${esc(l.email)}?subject=${encodeURIComponent("Re: your BYWC enquiry " + l.id)}">Reply by email</a>
          <button class="btn btn--s btn--d" data-act="delete" type="button">Delete</button>
        </div>
      </div>`
        )
        .join("") ||
      `<div class="card dim">No enquiries match. New submissions from the contact form arrive here without a refresh delay.</div>`;

    qsa("[data-lead]").forEach((card) =>
      card.querySelectorAll("[data-act]").forEach((b) =>
        b.addEventListener("click", async () => {
          const id = card.dataset.lead,
            act = b.dataset.act;
          if (act === "delete" && !confirm("Delete this enquiry permanently? This cannot be undone.")) return;
          try {
            if (act === "delete") await req(`/leads/${id}`, { method: "DELETE" });
            else await req(`/leads/${id}`, { method: "PUT", body: { state: act } });
            S.cache.leads = null;
            toast(act === "delete" ? "Enquiry deleted" : `Marked as ${act}`, "toast--ok");
            enquiries();
          } catch (e) {
            toast(e.message, "toast--err");
          }
        })
      )
    );
  }

  async function team() {
    const list = await req("/team");
    qs("#teamBody").innerHTML = list
      .map(
        (m) =>
          `<tr><td><b>${esc(m.name)}</b></td><td class="mono sm">${esc(m.email || "")}${m.phone ? "<br>" + esc(m.phone) : ""}</td><td><span class="pill">${esc(m.role)}</span></td><td class="sm dim">${[m.google && "Google", m.otpEmail && "Email", m.otpPhone && "SMS"].filter(Boolean).join(" + ")}</td><td>${m.email === S.user.email ? '<span class="dim sm">you</span>' : `<button class="btn btn--s btn--d" data-rm="${esc(m.id)}" type="button">Revoke</button>`}</td></tr>`
      )
      .join("");
    qsa("[data-rm]").forEach((b) =>
      b.addEventListener("click", async () => {
        if (!confirm("Revoke this person’s access? Their sessions end within seconds.")) return;
        try {
          const r = await req(`/team/${encodeURIComponent(b.dataset.rm)}`, { method: "DELETE" });
          toast(
            `Access revoked${r.sessionsEnded ? ` · ${r.sessionsEnded} session(s) ended` : ""}`,
            "toast--ok"
          );
          team();
        } catch (e) {
          toast(e.message, "toast--err");
        }
      })
    );

    qs("#inviteForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const m = await req("/team", {
          method: "POST",
          body: {
            name: qs("#i-name").value.trim(),
            email: qs("#i-email").value.trim(),
            phone: qs("#i-phone").value.trim(),
            role: qs("#i-role").value,
          },
        });
        e.target.reset();
        toast(`${m.name} added as ${m.role}`, "toast--ok");
        team();
      } catch (err) {
        toast(err.message, "toast--err");
      }
    });
  }

  async function settings() {
    const site = await req("/site");
    S.cache.site = site;
    const c = site.contact || {};
    qs("#siteForm").innerHTML =
      [
        ["contact.email", "General"],
        ["contact.careers", "Careers"],
        ["contact.security", "Security reports"],
        ["contact.privacy", "Privacy requests"],
        ["contact.phone", "Phone"],
        ["contact.hours", "Working hours"],
        ["contact.response_sla", "Reply promise"],
        ["contact.bookingUrl", "Booking link (optional)"],
      ]
        .map(
          ([k, l]) =>
            `<div class="field"><label for="s-${k}">${l}</label><input id="s-${k}" data-field="${k}" value="${esc(pathGet(site, k))}"></div>`
        )
        .join("") +
      `<div class="field"><label for="s-loc">Locations, one per line</label><textarea id="s-loc" data-field="contact.locations" style="min-height:76px">${esc((c.locations || []).join("\n"))}</textarea></div>`;

    qs("#statsForm").innerHTML = Object.entries(site.stats || {})
      .map(
        ([k, v]) =>
          `<div class="field"><label for="st-${k}">${esc(k.replace(/_/g, " "))}</label><input id="st-${k}" data-field="stats.${k}" value="${esc(v)}"></div>`
      )
      .join("");

    const st = site.security || {};
    qs("#secStatus").innerHTML = [
      ["Sign-in requirement", st.factors === 1 ? "one factor" : "Google + one-time code"],
      ["Allowlist members", String(st.allowlist ?? "—")],
      ["Idle expiry", `${st.idleMinutes ?? 30} minutes`],
      ["Failed logins, 24h", String(st.failed24h ?? 0)],
      ["Addresses locked", String(st.locked ?? 0)],
    ]
      .map(([l, v]) => `<div><span>${esc(l)}</span><b style="margin-left:auto">${esc(v)}</b></div>`)
      .join("");
  }
  const pathGet = (o, p) => p.split(".").reduce((a, k) => (a == null ? a : a[k]), o) ?? "";

  qs("#saveSite")?.addEventListener("click", async () => {
    const body = { contact: {}, stats: {} };
    qsa("[data-field]").forEach((el) => {
      const [group, key] = el.dataset.field.split(".");
      if (!key) return;
      body[group][key] =
        el.tagName === "TEXTAREA" && group === "contact"
          ? el.value
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean)
          : el.value.trim();
    });
    try {
      await req("/site", { method: "PUT", body });
      toast("Saved — visitors see the change on their next page load", "toast--ok");
      S.cache.site = null;
    } catch (e) {
      toast(e.message, "toast--err");
    }
  });

  async function activity() {
    const log = await req("/activity?limit=250");
    qs("#fullLog").innerHTML = log.map(logLine).join("") || `<p class="dim sm">Nothing recorded yet.</p>`;
  }

  function toolbars() {
    qs("#newNote")?.addEventListener("click", () => noteEditor(null));
    qs("#noteSearch")?.addEventListener("input", debounce(notes));
    qs("#noteState")?.addEventListener("change", notes);
    qs("#newReview")?.addEventListener("click", () => reviewEditor(null));
    qs("#leadSearch")?.addEventListener("input", debounce(enquiries));
    qs("#leadFilter")?.addEventListener("change", enquiries);
    qs("#reloadLog")?.addEventListener("click", activity);
    qs("#exportLeads")?.addEventListener("click", async () => {
      try {
        const data = await req("/leads");
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = `bywc-enquiries-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        toast(`${data.length} enquiries exported`, "toast--ok");
      } catch (e) {
        toast(e.message, "toast--err");
      }
    });
  }

  (async function init() {
    gate();
    toolbars();

    let health = null;
    try {
      const r = await fetch(`${API}/health`, { cache: "no-store", credentials: "include" });
      health = r.ok ? await r.json() : null;
    } catch {}

    if (!health) {
      qs("#gateTitle").textContent = "Portal not connected";
      qs("#gateSub").textContent =
        "The admin interface loaded, but the authentication service is not reachable from this origin — so signing in is impossible, and no offline mode is offered.";
      qs("#btnGoogle").hidden = true;
      qs("#otpForm").hidden = true;
      qs(".gate .divider").hidden = true;
      qs(".gate__tabs").hidden = true;
      qs("#gateNote").innerHTML =
        "Start the BYWC API alongside this site (see <b>docs/DEPLOY.md</b>), then reload. Expected endpoints: " +
        "<span class='mono'>/api/health · /api/auth/google/start · /api/auth/otp/start · /api/auth/otp/verify · /api/auth/me</span>";
      return;
    }

    const why = new URLSearchParams(location.search).get("auth");
    if (why) {
      const map = {
        "second-factor": "Google identity confirmed. Now send and enter your one-time code.",
        "not-allowed": "That Google account is not on the allowlist. Ask an admin to add it.",
        "provider-error": "Google returned an error. Try again, or use a one-time code.",
        "email-unverified": "Google says that address is not verified. Sign in with the verified one.",
        "expired-state": "That sign-in attempt timed out. Start again.",
        failed: "Sign-in failed. Try again or use a code.",
      };
      qs("#gateErr").textContent = map[why] || "";
      history.replaceState(null, "", "/admin/");
      if (why === "second-factor") qs("#btnSend").focus();
    }

    try {
      const me = await req("/auth/me");
      if (me?.user) {
        enter(me);
        return;
      }
    } catch {}
  })();
})();
