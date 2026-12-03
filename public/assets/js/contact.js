(() => {
  "use strict";
  const { qs, qsa, api, apiUp, toast, url } = window.BYWC;

  const form = qs("#leadForm");
  if (!form) return;

  const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
  const PHONE = /^[+()\-.\s\d]{7,20}$/;

  const msg = qs("#f-msg");
  const counter = qs("#charCount");
  const syncCount = () => (counter.textContent = msg.value.length);
  msg.addEventListener("input", window.BYWC.debounce(syncCount, 60));
  syncCount();

  const setErr = (name, text) => {
    const slot = qs(`[data-err="${name}"]`);
    if (slot) slot.textContent = text || "";
    const field = form.querySelector(`[name="${name}"]`);
    field?.setAttribute("aria-invalid", text ? "true" : "false");
  };

  function payload() {
    const f = new FormData(form);
    return {
      name: (f.get("name") || "").toString().trim(),
      email: (f.get("email") || "").toString().trim(),
      phone: (f.get("phone") || "").toString().trim(),
      org: (f.get("org") || "").toString().trim(),
      industry: (f.get("industry") || "").toString(),
      needs: f.getAll("need").map(String),
      budget: (f.get("budget") || "").toString(),
      timeline: (f.get("timeline") || "").toString(),
      message: (f.get("message") || "").toString().trim(),
      consent: f.get("consent") === "on",
      page: location.pathname,
      _honey: (f.get("website") || "").toString(),
    };
  }

  function validate(d) {
    let ok = true;
    ["name", "email", "phone", "message", "industry", "consent"].forEach((k) => setErr(k, ""));
    if (d.name.length < 2) {
      setErr("name", "Please give us a name to reply to.");
      ok = false;
    }
    if (!EMAIL.test(d.email)) {
      setErr("email", "That does not look like a valid email address.");
      ok = false;
    }
    if (d.phone && !PHONE.test(d.phone)) {
      setErr("phone", "Use digits, spaces or + only — e.g. +1 415 555 0147.");
      ok = false;
    }
    if (!d.industry) {
      setErr("industry", "Pick the closest area, or “Something else”.");
      ok = false;
    }
    if (d.message.length < 40) {
      setErr("message", `A little more detail helps — ${40 - d.message.length} characters short of useful.`);
      ok = false;
    }
    if (!d.consent) {
      setErr("consent", "We need permission to keep the enquiry on file so we can answer it.");
      ok = false;
    }
    return ok;
  }

  const asEmail = (d) => {
    const lines = [
      d.message,
      "",
      "---",
      `Name: ${d.name}`,
      `Email: ${d.email}`,
      d.phone && `Phone: ${d.phone}`,
      d.org && `Organisation: ${d.org}`,
      `Area: ${d.industry}`,
      d.needs.length && `Needs: ${d.needs.join(", ")}`,
      d.budget && `Budget: ${d.budget}`,
      d.timeline && `Timing: ${d.timeline}`,
    ].filter(Boolean);
    return `mailto:hello@bytewave.consultancy?subject=${encodeURIComponent(`Project enquiry — ${d.org || d.name}`)}&body=${encodeURIComponent(lines.join("\n"))}`;
  };

  function sent(id) {
    form.innerHTML = `
      <p class="eyebrow">Received</p>
      <h2 class="h3">Your enquiry is with us.</h2>
      <p class="lede">Reference <code>${id}</code>. A reply will come from a person, within one business day — usually the same day if the request is time-sensitive.</p>
      <div class="stack" style="gap:.6rem">
        <p class="muted">While you wait, these are the pages people ask us for most:</p>
        <div class="row"><a class="btn btn--ghost btn--sm" href="${url("/solutions/")}">Industry solutions</a><a class="btn btn--ghost btn--sm" href="${url("/pricing/")}">Engagement models</a><a class="btn btn--ghost btn--sm" href="${url("/blog/")}">Field notes</a></div>
      </div>`;
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = payload();
    if (d._honey) return;
    if (!validate(d)) {
      toast("Four lines need attention before this can send.", "warn");
      qs('[aria-invalid="true"]')?.focus();
      return;
    }

    const btn = qs("#leadSubmit");
    btn.disabled = true;
    btn.lastChild.textContent = " Sending…";

    const up = await apiUp();
    if (up) {
      try {
        const res = await api("/leads", { method: "POST", body: d });
        sent(res.reference || "—");
        return;
      } catch (err) {
        if (err.status === 429) {
          toast(
            "Too many enquiries from this address — try again in a few minutes, or email us directly.",
            "warn",
            6000
          );
          btn.disabled = false;
          btn.lastChild.textContent = " Send enquiry";
          return;
        }
      }
    }

    toast(
      "Our enquiry endpoint is not reachable from here, so we are opening your mail app with everything you typed.",
      "warn",
      6500
    );
    window.location.href = asEmail(d);
    btn.disabled = false;
    btn.lastChild.textContent = " Send enquiry";
  });
})();
