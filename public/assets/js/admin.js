(() => {
  "use strict";

  const API = (window.BYWC_API || "/api").replace(/\/$/, "");
  const BASE = (document.querySelector('meta[name="bywc-base"]')?.content || "").replace(/\/$/, "");
  const qs = (selector, root = document) => root.querySelector(selector);
  const qsa = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value = "") =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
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
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
  };
  const postUrl = (slug) => `${BASE}/blog/post/?slug=${encodeURIComponent(slug)}`;

  const state = { user: null, csrf: "", cache: {} };

  async function api(path, { method = "GET", body } = {}) {
    const headers = { accept: "application/json" };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      headers["x-csrf-token"] = state.csrf;
    }
    const res = await fetch(API + path, {
      method,
      credentials: "include",
      cache: "no-store",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401 && state.user) {
      toGate("Your session ended. Sign in again.");
      throw new Error("session ended");
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const error = new Error(data.error || `The server responded ${res.status}.`);
      error.status = res.status;
      throw error;
    }
    return res.status === 204 ? null : res.json();
  }

  function toast(message, kind = "") {
    const element = document.createElement("div");
    element.className = `toast ${kind}`;
    element.textContent = message;
    qs("#notify").append(element);
    setTimeout(() => element.remove(), 5200);
  }

  function toGate(message) {
    state.user = null;
    state.csrf = "";
    state.cache = {};
    qs("#app").hidden = true;
    qs("#gate").hidden = false;
    if (message) qs("#gateErr").textContent = message;
  }

  function enter(session) {
    state.user = session.user;
    state.csrf = session.csrf || "";
    qs("#gate").hidden = true;
    qs("#app").hidden = false;
    const user = session.user;
    qs("#who").innerHTML =
      `<span class="av">${esc((user.name || "?").slice(0, 1).toUpperCase())}</span><div><b>${esc(user.email)}</b><span>${esc(user.role)} · ${session.idleMinutes || 60}m idle</span></div>`;
    show("overview");
  }

  function show(view) {
    qsa("#nav button").forEach((button) =>
      button.setAttribute("aria-current", String(button.dataset.view === view))
    );
    qsa(".view").forEach((section) => (section.hidden = section.dataset.view !== view));
    const run = views[view];
    if (run) run().catch((error) => error.message !== "session ended" && toast(error.message, "toast--err"));
  }

  function modal({ title, body, save }) {
    const host = qs("#modal");
    qs("#modalTitle").textContent = title;
    qs("#modalBody").innerHTML = body;
    host.hidden = false;
    const close = () => {
      host.hidden = true;
      qs("#modalBody").innerHTML = "";
      qs("#modalSave").onclick = null;
    };
    qs("#modalClose").onclick = close;
    qs("#modalSave").onclick = async () => {
      try {
        await save();
        close();
      } catch (error) {
        toast(error.message, "toast--err");
      }
    };
    return close;
  }

  const field = (id, label, value = "", type = "text") =>
    `<div class="field"><label for="${id}">${esc(label)}</label><input class="input" id="${id}" type="${type}" value="${esc(value)}" /></div>`;

  function gate() {
    const errorHost = qs("#gateErr");
    const steps = { password: qs("#stepPassword"), code: qs("#stepCode") };
    const boxes = qsa("#codes input");
    let challenge = "";

    const setStep = (name) => {
      steps.password.hidden = name !== "password";
      steps.code.hidden = name !== "code";
      qsa(".steps__dot").forEach((dot) =>
        dot.classList.toggle("is-on", dot.dataset.step === (name === "password" ? "1" : "2"))
      );
      qs("#gateTitle").textContent = name === "password" ? "Sign in" : "Enter your code";
      if (name === "code") boxes[0].focus();
    };

    const busy = (button, on, label) => {
      button.disabled = on;
      button.innerHTML = on ? `<span class="spin"></span>${label}` : label;
    };

    qs("#btnEye").addEventListener("click", () => {
      const input = qs("#f-password");
      input.type = input.type === "password" ? "text" : "password";
      qs("#btnEye").textContent = input.type === "password" ? "show" : "hide";
    });

    qs("#loginForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      errorHost.textContent = "";
      const email = qs("#f-email").value.trim();
      const password = qs("#f-password").value;
      if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) {
        errorHost.textContent = "That email address is not valid.";
        return;
      }
      if (!password) {
        errorHost.textContent = "Enter your password.";
        return;
      }
      const button = qs("#btnPassword");
      busy(button, true, "Checking…");
      try {
        const result = await api("/auth/login", { method: "POST", body: { email, password } });
        challenge = result.challenge;
        qs("#gateSent").textContent = result.delivered
          ? `A six-digit code is on its way to ${result.masked}.`
          : `Mail delivery is not configured on this server. Use your Google Authenticator code, or check the server log.`;
        if (result.devCode) boxes.forEach((box, index) => (box.value = String(result.devCode)[index] || ""));
        setStep("code");
      } catch (error) {
        errorHost.textContent = error.message;
      } finally {
        busy(button, false, "Continue");
      }
    });

    boxes.forEach((box, index) => {
      box.addEventListener("input", () => {
        const digits = box.value.replace(/\D/g, "");
        if (digits.length > 1) {
          boxes.forEach((other, position) => (other.value = digits[position] || ""));
          boxes[Math.min(digits.length, boxes.length - 1)].focus();
          return;
        }
        box.value = digits.slice(0, 1);
        if (box.value && boxes[index + 1]) boxes[index + 1].focus();
      });
      box.addEventListener("keydown", (event) => {
        if (event.key === "Backspace" && !box.value && boxes[index - 1]) boxes[index - 1].focus();
        if (event.key === "Enter") {
          event.preventDefault();
          qs("#btnVerify").click();
        }
      });
      box.addEventListener("paste", (event) => {
        event.preventDefault();
        const digits = (event.clipboardData.getData("text") || "").replace(/\D/g, "").slice(0, 6).split("");
        boxes.forEach((other, position) => (other.value = digits[position] || ""));
        boxes[Math.min(digits.length, boxes.length - 1)].focus();
      });
    });

    qs("#btnVerify").addEventListener("click", async () => {
      const code = boxes.map((box) => box.value).join("");
      errorHost.textContent = "";
      if (code.length !== 6) {
        errorHost.textContent = "Enter all six digits.";
        return;
      }
      const button = qs("#btnVerify");
      busy(button, true, "Verifying…");
      try {
        const session = await api("/auth/verify", { method: "POST", body: { challenge, code } });
        boxes.forEach((box) => (box.value = ""));
        enter(session);
        toast(`Signed in as ${session.user.email}`, "toast--ok");
      } catch (error) {
        errorHost.textContent = error.message;
        if (error.status === 401) boxes.forEach((box) => (box.value = ""));
      } finally {
        busy(button, false, "Verify and enter");
      }
    });

    qs("#btnBack").addEventListener("click", () => {
      challenge = "";
      boxes.forEach((box) => (box.value = ""));
      errorHost.textContent = "";
      setStep("password");
      qs("#f-password").focus();
    });

    qs("#btnSignOut").addEventListener("click", async () => {
      try {
        await api("/auth/logout", { method: "POST", body: {} });
      } catch {}
      toGate("Signed out. The session was revoked on the server.");
    });
  }

  async function overview() {
    const [stats, leads, log, health] = await Promise.all([
      api("/stats"),
      api("/leads"),
      api("/activity?limit=8"),
      api("/health").catch(() => ({})),
    ]);
    state.cache.leads = leads;

    qs("#healthPill").textContent = health.ok
      ? `${health.totp ? "authenticator on" : "authenticator off"} · mail ${health.delivery?.email ? "ready" : "off"}`
      : "api unreachable";
    qs("#healthPill").className = `pill ${health.ok ? "pill--ok" : "pill--warn"}`;

    const cards = [
      ["Notes", stats.posts, `${stats.drafts} draft${stats.drafts === 1 ? "" : "s"}`],
      ["New enquiries", stats.newLeads, `${stats.leads} total`],
      ["Reviews", stats.reviews, "published"],
      ["FAQs", stats.faqs, "on the home page"],
    ];
    qs("#kpis").innerHTML = cards
      .map(
        ([label, value, note]) =>
          `<div class="card kpi"><span>${esc(label)}</span><b>${esc(String(value))}</b><em>${esc(note)}</em></div>`
      )
      .join("");

    const waiting = leads.filter((lead) => lead.state === "new").slice(0, 4);
    qs("#hotLeads").innerHTML =
      waiting
        .map(
          (lead) =>
            `<div class="row-item"><div><b>${esc(lead.name)}</b><span>${esc(lead.org || lead.email)}</span></div><em>${stamp(lead.at)}</em></div>`
        )
        .join("") || `<p class="dim sm">Nothing waiting. Every enquiry has been answered.</p>`;

    qs("#recentLog").innerHTML = log.map(logLine).join("") || `<p class="dim sm">Nothing recorded yet.</p>`;

    const days = [...Array(14)].map((_, index) => {
      const day = new Date();
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() - (13 - index));
      return { day, count: 0 };
    });
    for (const lead of leads) {
      const at = new Date(lead.at);
      at.setHours(0, 0, 0, 0);
      const bucket = days.find((entry) => entry.day.getTime() === at.getTime());
      if (bucket) bucket.count += 1;
    }
    const peak = Math.max(1, ...days.map((entry) => entry.count));
    qs("#spark").innerHTML = days
      .map(
        (entry) =>
          `<span class="spark__bar" style="height:${Math.max(4, (entry.count / peak) * 100)}%" title="${entry.count} on ${entry.day.toDateString()}"></span>`
      )
      .join("");
  }

  function logLine(entry) {
    return `<div class="log__line"><em>${stamp(entry.at)}</em><b>${esc(entry.action)}</b><span>${esc(entry.target || "")}</span><span class="dim">${esc(entry.actor || "")}</span></div>`;
  }

  async function notes() {
    const posts = (state.cache.posts = state.cache.posts || (await api("/posts")));
    const query = (qs("#noteSearch").value || "").toLowerCase();
    const wanted = qs("#noteState").value;
    const list = posts.filter(
      (post) =>
        (!wanted || post.state === wanted) &&
        (!query ||
          `${post.title} ${post.topic} ${post.slug} ${(post.tags || []).join(" ")}`
            .toLowerCase()
            .includes(query))
    );
    qs("#noteCount").textContent = `${list.length} of ${posts.length}`;
    qs("#notesBody").innerHTML =
      list
        .map(
          (post) => `<tr>
        <td><b>${esc(post.title)}</b><br><span class="mono dim sm">/${esc(post.slug)}</span></td>
        <td><span class="pill">${esc(post.topic)}</span></td>
        <td><span class="pill pill--${esc(post.state)}">${esc(post.state)}</span></td>
        <td class="dim sm">${stamp(post.updated || post.date)}</td>
        <td class="row">
          <a class="btn btn--s btn--quiet" href="${postUrl(post.slug)}" target="_blank" rel="noopener">View</a>
          <button class="btn btn--s" data-edit="${esc(post.slug)}" type="button">Edit</button>
          <button class="btn btn--s btn--danger" data-del="${esc(post.slug)}" type="button">Delete</button>
        </td>
      </tr>`
        )
        .join("") || `<tr><td colspan="5" class="dim sm">No notes match that filter.</td></tr>`;

    qsa("[data-edit]").forEach((button) =>
      button.addEventListener("click", () =>
        noteEditor(posts.find((post) => post.slug === button.dataset.edit))
      )
    );
    qsa("[data-del]").forEach((button) =>
      button.addEventListener("click", async () => {
        if (!confirm(`Delete “${button.dataset.del}”? The page stops being published immediately.`)) return;
        try {
          await api(`/posts/${encodeURIComponent(button.dataset.del)}`, { method: "DELETE" });
          state.cache.posts = null;
          toast("Note deleted", "toast--ok");
          notes();
        } catch (error) {
          toast(error.message, "toast--err");
        }
      })
    );
  }

  function noteEditor(post) {
    const editing = !!post;
    const draft = post || {
      title: "",
      slug: "",
      topic: "method",
      date: new Date().toISOString().slice(0, 10),
      read: 5,
      tags: [],
      excerpt: "",
      body: "",
      state: "published",
    };
    modal({
      title: editing ? "Edit note" : "New note",
      body: [
        field("n-title", "Title", draft.title),
        field("n-slug", "Slug", draft.slug),
        field("n-topic", "Topic", draft.topic),
        field("n-date", "Date", draft.date, "date"),
        field("n-read", "Read time (minutes)", draft.read, "number"),
        field("n-tags", "Tags, comma separated", (draft.tags || []).join(", ")),
        field("n-cover", "Cover image path", draft.cover || "/assets/img/note-cover.svg"),
        `<div class="field"><label for="n-state">State</label><select class="input" id="n-state"><option value="published"${draft.state !== "draft" ? " selected" : ""}>Published</option><option value="draft"${draft.state === "draft" ? " selected" : ""}>Draft</option></select></div>`,
        `<div class="field"><label for="n-excerpt">Excerpt</label><textarea class="input" id="n-excerpt" rows="3">${esc(draft.excerpt)}</textarea></div>`,
        `<div class="field"><label for="n-body">Body (HTML)</label><textarea class="input mono" id="n-body" rows="14" spellcheck="false">${esc(draft.body)}</textarea></div>`,
      ].join(""),
      save: async () => {
        const body = {
          title: qs("#n-title").value.trim(),
          slug: qs("#n-slug").value.trim(),
          topic: qs("#n-topic").value.trim(),
          date: qs("#n-date").value,
          read: +qs("#n-read").value || 5,
          tags: qs("#n-tags")
            .value.split(",")
            .map((tag) => tag.trim())
            .filter(Boolean),
          cover: qs("#n-cover").value.trim(),
          state: qs("#n-state").value,
          excerpt: qs("#n-excerpt").value.trim(),
          body: qs("#n-body").value,
        };
        if (!body.title || !body.excerpt) throw new Error("Title and excerpt are required.");
        if (editing) await api(`/posts/${encodeURIComponent(post.slug)}`, { method: "PUT", body });
        else await api("/posts", { method: "POST", body });
        state.cache.posts = null;
        toast(editing ? "Note updated" : "Note published", "toast--ok");
        notes();
      },
    });
  }

  async function reviews() {
    const list = (state.cache.reviews = state.cache.reviews || (await api("/reviews")));
    const query = (qs("#reviewSearch").value || "").toLowerCase();
    const filtered = list.filter(
      (item) => !query || `${item.name} ${item.org} ${item.quote}`.toLowerCase().includes(query)
    );
    qs("#reviewCount").textContent = `${filtered.length} of ${list.length}`;
    qs("#reviewList").innerHTML =
      filtered
        .map(
          (item) => `<div class="card">
        <div class="row"><b>${esc(item.name)}</b><span class="dim sm">${esc(item.org || "")}</span><span class="pill">${esc(item.industry || "other")}</span></div>
        <p class="quote">“${esc(item.quote)}”</p>
        <div class="row">
          <button class="btn btn--s" data-edit="${esc(item.id)}" type="button">Edit</button>
          <button class="btn btn--s btn--danger" data-del="${esc(item.id)}" type="button">Delete</button>
        </div>
      </div>`
        )
        .join("") || `<p class="dim sm">No reviews match.</p>`;

    qsa("[data-edit]").forEach((button) =>
      button.addEventListener("click", () =>
        reviewEditor(list.find((item) => item.id === button.dataset.edit))
      )
    );
    qsa("[data-del]").forEach((button) =>
      button.addEventListener("click", async () => {
        if (!confirm("Delete this review?")) return;
        try {
          await api(`/reviews/${encodeURIComponent(button.dataset.del)}`, { method: "DELETE" });
          state.cache.reviews = null;
          toast("Review deleted", "toast--ok");
          reviews();
        } catch (error) {
          toast(error.message, "toast--err");
        }
      })
    );
  }

  function reviewEditor(review) {
    const draft = review || {
      name: "",
      role: "",
      org: "",
      industry: "other",
      outcome: "",
      quote: "",
      rating: 5,
    };
    modal({
      title: review ? "Edit review" : "Add review",
      body: [
        field("r-name", "Name", draft.name),
        field("r-role", "Role", draft.role),
        field("r-org", "Organisation", draft.org),
        field("r-industry", "Industry", draft.industry),
        field("r-out", "Headline outcome", draft.outcome),
        field("r-rate", "Rating (1-5)", draft.rating, "number"),
        `<div class="field"><label for="r-q">Quote</label><textarea class="input" id="r-q" rows="5">${esc(draft.quote)}</textarea></div>`,
      ].join(""),
      save: async () => {
        const body = {
          name: qs("#r-name").value.trim(),
          role: qs("#r-role").value.trim(),
          org: qs("#r-org").value.trim(),
          industry: qs("#r-industry").value.trim(),
          outcome: qs("#r-out").value.trim(),
          rating: +qs("#r-rate").value || 5,
          quote: qs("#r-q").value.trim(),
          initials: (qs("#r-name").value.match(/\b\w/g) || []).slice(0, 2).join("").toUpperCase(),
        };
        if (!body.name || body.quote.length < 40)
          throw new Error("Name plus a quote of at least 40 characters, please.");
        if (review) await api(`/reviews/${encodeURIComponent(review.id)}`, { method: "PUT", body });
        else await api("/reviews", { method: "POST", body });
        state.cache.reviews = null;
        toast("Review saved", "toast--ok");
        reviews();
      },
    });
  }

  async function enquiries() {
    const all = (state.cache.leads = state.cache.leads || (await api("/leads")));
    const filter = qs("#leadFilter").value;
    const query = (qs("#leadSearch").value || "").toLowerCase();
    const list = all.filter(
      (lead) =>
        (!filter || lead.state === filter) &&
        (!query ||
          `${lead.name} ${lead.email} ${lead.org} ${lead.message} ${lead.industry}`
            .toLowerCase()
            .includes(query))
    );
    qs("#leadCount").textContent = `${list.length} of ${all.length}`;
    qs("#leadsList").innerHTML =
      list
        .map(
          (lead) => `<div class="card" data-lead="${esc(lead.id)}">
        <div class="row"><b>${esc(lead.name)}</b><span class="dim sm">${esc(lead.org || "—")}</span><span class="pill pill--${esc(lead.state)}">${esc(lead.state)}</span><span class="mono dim sm push">${stamp(lead.at)}</span></div>
        <p class="mono dim sm">${esc(lead.email)}${lead.phone ? ` · ${esc(lead.phone)}` : ""} · ${esc(lead.industry || "—")}${lead.budget ? ` · ${esc(lead.budget)}` : ""}${lead.timeline ? ` · ${esc(lead.timeline)}` : ""}</p>
        <p class="message">${esc(lead.message)}</p>
        <div class="row">
          <button class="btn btn--s" data-act="replied" type="button">Mark replied</button>
          <button class="btn btn--s" data-act="archived" type="button">Archive</button>
          <button class="btn btn--s" data-act="spam" type="button">Spam</button>
          <a class="btn btn--s btn--quiet" href="mailto:${esc(lead.email)}?subject=${encodeURIComponent("Re: your BYWC enquiry " + lead.id)}">Reply by email</a>
          <button class="btn btn--s btn--danger" data-act="delete" type="button">Delete</button>
        </div>
      </div>`
        )
        .join("") ||
      `<div class="card dim">No enquiries match. New submissions arrive here without a refresh.</div>`;

    qsa("[data-lead]").forEach((card) =>
      card.querySelectorAll("[data-act]").forEach((button) =>
        button.addEventListener("click", async () => {
          const id = card.dataset.lead;
          const action = button.dataset.act;
          if (action === "delete" && !confirm("Delete this enquiry permanently?")) return;
          try {
            if (action === "delete") await api(`/leads/${id}`, { method: "DELETE" });
            else await api(`/leads/${id}`, { method: "PUT", body: { state: action } });
            state.cache.leads = null;
            toast(action === "delete" ? "Enquiry deleted" : `Marked as ${action}`, "toast--ok");
            enquiries();
          } catch (error) {
            toast(error.message, "toast--err");
          }
        })
      )
    );
  }

  let faqDraft = [];

  async function faqs() {
    faqDraft = state.cache.faqs || (await api("/faqs"));
    state.cache.faqs = faqDraft;
    paintFaqs();
  }

  function paintFaqs() {
    qs("#faqList").innerHTML =
      faqDraft
        .map(
          (item, index) => `<div class="card" data-faq="${index}">
        <div class="row"><b>Question ${index + 1}</b><button class="btn btn--s btn--danger push" data-remove="${index}" type="button">Remove</button></div>
        <div class="field"><label for="fq-${index}">Question</label><input class="input" id="fq-${index}" data-q="${index}" value="${esc(item.q)}" /></div>
        <div class="field"><label for="fa-${index}">Answer</label><textarea class="input" id="fa-${index}" data-a="${index}" rows="3">${esc(item.a)}</textarea></div>
      </div>`
        )
        .join("") || `<div class="card dim">No questions yet. Add one and it appears on the home page.</div>`;

    qsa("[data-q]").forEach((input) =>
      input.addEventListener("input", () => (faqDraft[+input.dataset.q].q = input.value))
    );
    qsa("[data-a]").forEach((input) =>
      input.addEventListener("input", () => (faqDraft[+input.dataset.a].a = input.value))
    );
    qsa("[data-remove]").forEach((button) =>
      button.addEventListener("click", () => {
        faqDraft.splice(+button.dataset.remove, 1);
        paintFaqs();
      })
    );
  }

  async function seo() {
    const data = await api("/llms");
    qs("#llmsTxt").value = data.llmsTxt;
    qs("#markdownMd").value = data.markdown;
    qs("#filesStatus").textContent = `Generated from ${data.counts.posts} notes and ${data.counts.faqs} FAQs${
      data.generatedAt ? ` · last override ${stamp(data.generatedAt)}` : ""
    }${data.overridden.txt || data.overridden.md ? " · a manual override is live" : ""}`;
  }

  async function settings() {
    const site = await api("/site");
    const contact = site.contact || {};
    const rows = [
      ["email", "General"],
      ["careers", "Careers"],
      ["security", "Security reports"],
      ["privacy", "Privacy requests"],
      ["phone", "Phone"],
      ["hours", "Working hours"],
      ["response_sla", "Reply promise"],
      ["bookingUrl", "Booking link"],
    ];
    qs("#siteForm").innerHTML =
      rows
        .map(
          ([key, label]) =>
            `<div class="field"><label for="s-${key}">${label}</label><input class="input" id="s-${key}" data-contact="${key}" value="${esc(contact[key] || "")}" /></div>`
        )
        .join("") +
      `<div class="field"><label for="s-locations">Locations, one per line</label><textarea class="input" id="s-locations" rows="3">${esc((contact.locations || site.locations || []).join("\n"))}</textarea></div>`;

    qs("#statsForm").innerHTML = Object.entries(site.stats || {})
      .map(
        ([key, value]) =>
          `<div class="field"><label for="st-${key}">${esc(key.replace(/_/g, " "))}</label><input class="input" id="st-${key}" data-stat="${key}" value="${esc(value)}" /></div>`
      )
      .join("");
  }

  async function security() {
    const account = await api("/account");
    const site = await api("/site");
    const facts = [
      ["Admin email", account.email],
      ["Email delivery", account.delivery ? "configured" : "not configured"],
      ["Google Authenticator", account.totp.enrolled ? "enrolled" : "not enrolled"],
      ["Idle timeout", `${account.idleMinutes} minutes`],
      ["Failed logins, 24h", String(site.security?.failed24h ?? 0)],
      ["Active sessions", String(site.security?.sessions ?? 1)],
    ];
    qs("#secStatus").innerHTML = facts
      .map(([label, value]) => `<div><span>${esc(label)}</span><b>${esc(String(value))}</b></div>`)
      .join("");

    qs("#totpState").textContent = account.totp.enrolled
      ? "Enrolled. Use the app's current code when email does not arrive."
      : "Not enrolled yet. Add the secret below to Google Authenticator, then confirm one code.";
    qs("#totpSecret").textContent = account.totp.secret;
    qs("#totpUri").href = account.totp.uri;
  }

  async function activity() {
    const log = await api("/activity?limit=250");
    qs("#fullLog").innerHTML = log.map(logLine).join("") || `<p class="dim sm">Nothing recorded yet.</p>`;
  }

  const views = { overview, notes, reviews, enquiries, faqs, seo, settings, security, activity };

  function wire() {
    qs("#nav").addEventListener("click", (event) => {
      const button = event.target.closest("button[data-view]");
      if (button) show(button.dataset.view);
    });

    qs("#newNote").addEventListener("click", () => noteEditor(null));
    qs("#newReview").addEventListener("click", () => reviewEditor(null));
    qs("#noteSearch").addEventListener("input", debounce(notes));
    qs("#noteState").addEventListener("change", notes);
    qs("#reviewSearch").addEventListener("input", debounce(reviews));
    qs("#leadSearch").addEventListener("input", debounce(enquiries));
    qs("#leadFilter").addEventListener("change", enquiries);
    qs("#reloadLog").addEventListener("click", activity);

    qs("#addFaq").addEventListener("click", () => {
      faqDraft.push({ id: `f_${Date.now()}`, q: "", a: "" });
      paintFaqs();
    });

    qs("#saveFaqs").addEventListener("click", async () => {
      try {
        const saved = await api("/faqs", { method: "PUT", body: { faqs: faqDraft } });
        state.cache.faqs = saved;
        faqDraft = saved;
        paintFaqs();
        toast(`${saved.length} FAQs saved`, "toast--ok");
      } catch (error) {
        toast(error.message, "toast--err");
      }
    });

    qs("#saveFiles").addEventListener("click", async () => {
      try {
        await api("/llms", {
          method: "PUT",
          body: { llmsTxt: qs("#llmsTxt").value, markdown: qs("#markdownMd").value },
        });
        toast("Override saved. Regenerate to go back to automatic.", "toast--ok");
        seo();
      } catch (error) {
        toast(error.message, "toast--err");
      }
    });

    qs("#regenFiles").addEventListener("click", async () => {
      try {
        await api("/llms/regenerate", { method: "POST", body: {} });
        toast("Rebuilt from live content", "toast--ok");
        seo();
      } catch (error) {
        toast(error.message, "toast--err");
      }
    });

    qs("#saveSite").addEventListener("click", async () => {
      const body = { contact: {}, stats: {} };
      qsa("[data-contact]").forEach((input) => (body.contact[input.dataset.contact] = input.value.trim()));
      qsa("[data-stat]").forEach((input) => (body.stats[input.dataset.stat] = input.value.trim()));
      body.locations = qs("#s-locations")
        .value.split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      try {
        await api("/site", { method: "PUT", body });
        toast("Saved. Visitors see it on their next page load.", "toast--ok");
      } catch (error) {
        toast(error.message, "toast--err");
      }
    });

    qs("#passwordForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const current = qs("#p-current").value;
      const next = qs("#p-next").value;
      if (next !== qs("#p-again").value) return toast("The two new passwords do not match.", "toast--err");
      try {
        await api("/account/password", { method: "POST", body: { current, next } });
        event.target.reset();
        toast("Password replaced", "toast--ok");
      } catch (error) {
        toast(error.message, "toast--err");
      }
    });

    qs("#emailForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        const result = await api("/account/email", {
          method: "POST",
          body: { current: qs("#e-current").value, email: qs("#e-next").value.trim() },
        });
        event.target.reset();
        toast(`Admin email is now ${result.email}`, "toast--ok");
        security();
      } catch (error) {
        toast(error.message, "toast--err");
      }
    });

    qs("#btnTotpConfirm").addEventListener("click", async () => {
      try {
        await api("/account/totp/confirm", { method: "POST", body: { code: qs("#totpCode").value.trim() } });
        qs("#totpCode").value = "";
        toast("Authenticator confirmed", "toast--ok");
        security();
      } catch (error) {
        toast(error.message, "toast--err");
      }
    });

    qs("#btnTotpRotate").addEventListener("click", async () => {
      const current = prompt("Current password, to replace the authenticator secret:");
      if (!current) return;
      try {
        await api("/account/totp/rotate", { method: "POST", body: { current } });
        toast("New secret issued. Sign in again and enrol it.", "toast--ok");
        toGate("Authenticator secret replaced. Sign in again with the new secret.");
      } catch (error) {
        toast(error.message, "toast--err");
      }
    });

    qs("#exportLeads").addEventListener("click", async () => {
      try {
        const data = await api("/leads");
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
        );
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `bywc-enquiries-${new Date().toISOString().slice(0, 10)}.json`;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        toast(`${data.length} enquiries exported`, "toast--ok");
      } catch (error) {
        toast(error.message, "toast--err");
      }
    });
  }

  (async function init() {
    gate();
    wire();

    let health = null;
    try {
      const res = await fetch(`${API}/health`, { cache: "no-store", credentials: "include" });
      health = res.ok ? await res.json() : null;
    } catch {}

    if (!health) {
      qs("#gateTitle").textContent = "Console not connected";
      qs("#gateSub").textContent =
        "This interface loaded, but the authentication service is not reachable from this origin, so signing in is impossible.";
      qs("#stepPassword").hidden = true;
      qs("#steps").hidden = true;
      qs("#gateNote").innerHTML =
        "Start the BYWC server alongside this site, then reload. Expected endpoints: <code>/api/health · /api/auth/login · /api/auth/verify</code>";
      return;
    }

    if (health.devEcho) {
      qs("#gateNote").innerHTML =
        "<b>Demo mode.</b> AUTH_DEV_ECHO is on, so codes are returned to this page instead of email. Turn it off before the console faces the internet.";
    }

    try {
      const me = await api("/auth/me");
      if (me?.user) {
        enter(me);
        return;
      }
    } catch {}
    qs("#f-email").focus();
  })();
})();
