(() => {
  "use strict";

  const qs = (s, r = document) => r.querySelector(s);
  const qsa = (s, r = document) => [...r.querySelectorAll(s)];
  const prefersReduced =
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    new URLSearchParams(location.search).has("nomotion");
  const BASE = (document.querySelector('meta[name="bywc-base"]')?.content || "").replace(/\/$/, "");
  const url = (href) => (typeof href === "string" && href.startsWith("/") ? BASE + href : href);
  const API = (window.BYWC && window.BYWC.api) || url("/api");

  const mem = new Map();
  const once = (key, factory) => {
    if (!mem.has(key)) mem.set(key, factory());
    return mem.get(key);
  };

  async function loadJSON(path, { retry = 2 } = {}) {
    return once(path, async () => {
      let lastErr;
      for (let i = 0; i <= retry; i++) {
        try {
          const res = await fetch(url("/content/" + path), {
            cache: "no-store",
            headers: { accept: "application/json" },
          });
          if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
          return await res.json();
        } catch (err) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 120 * (i + 1)));
        }
      }
      throw lastErr;
    });
  }

  const prefetched = new Set();
  function prefetch(href) {
    let target;
    try {
      target = new URL(href, location.href);
    } catch {
      return;
    }
    if (target.origin !== location.origin || target.hash) return;
    const key = target.pathname + target.search;
    if (prefetched.has(key) || key === location.pathname + location.search) return;
    prefetched.add(key);
    const l = document.createElement("link");
    l.rel = "prefetch";
    l.href = key;
    document.head.appendChild(l);
  }

  function wirePrefetch() {
    const handler = (e) => {
      const a = e.target.closest?.("a[href]");
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      prefetch(a.getAttribute("href"));
    };
    document.addEventListener("pointerover", handler, { passive: true });
    document.addEventListener("focusin", handler);
  }

  const WARM = [
    "/services",
    "/solutions",
    "/work",
    "/blog",
    "/pricing",
    "/testimonials",
    "/contact",
    "/about",
    "/security",
  ];
  function warm() {
    const go = () => WARM.slice(0, 6).forEach((r) => prefetch(url(r)));
    "requestIdleCallback" in window ? requestIdleCallback(go, { timeout: 2500 }) : setTimeout(go, 1400);
  }

  function header() {
    const h = qs(".site-header");
    if (!h) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        h.classList.toggle("is-stuck", scrollY > 12);
        raf = 0;
      });
    };
    addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    const items = qsa(".nav__item");
    const closeAll = (except) =>
      items.forEach((it) => {
        if (it === except) return;
        if (it.tagName === "DETAILS") it.open = false;
        else it.classList.remove("is-open");
        it.querySelector(".nav__link")?.setAttribute?.("aria-expanded", "false");
      });

    items.forEach((item) => {
      const trigger = item.querySelector(".nav__link");
      if (!item.dataset.nav || !trigger) return;
      const panel = item.querySelector(".mega");

      const setOpen = (open) => {
        if (item.tagName === "DETAILS") item.open = open;
        else item.classList.toggle("is-open", open);
        if (trigger.tagName === "BUTTON") trigger.setAttribute("aria-expanded", String(open));
      };
      const isOpen = () => (item.tagName === "DETAILS" ? item.open : item.classList.contains("is-open"));

      if (trigger.tagName === "BUTTON") {
        trigger.addEventListener("click", (e) => {
          e.preventDefault();
          const open = !isOpen();
          if (open) items.forEach((o) => o !== item && o.querySelector(".nav__link")?.dataset?.nav && setOpenFor(o, false));
          setOpen(open);
        });
      }
      item.addEventListener("toggle", () => trigger.setAttribute?.("aria-expanded", String(item.open)));

      if (matchMedia("(min-width: 1041px) and (hover: hover)").matches) {
        let timer;
        item.addEventListener("pointerenter", () => {
          clearTimeout(timer);
          items.forEach((o) => o !== item && o.dataset.nav && setOpenFor(o, false));
          setOpen(true);
        });
        item.addEventListener("pointerleave", () => {
          timer = setTimeout(() => setOpen(false), 160);
        });
      }
      panel?.querySelector("a")?.addEventListener("focus", () => setOpen(true));
    });

    function setOpenFor(item, open) {
      const trigger = item.querySelector(".nav__link");
      if (item.tagName === "DETAILS") item.open = open;
      else item.classList.toggle("is-open", open);
      trigger?.setAttribute?.("aria-expanded", String(open));
    }

    addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeAll();
        qs("#navLinks")?.classList.remove("is-open");
        const tg = qs("#navToggle");
        tg?.setAttribute("aria-expanded", "false");
      }
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".nav__item")) closeAll();
    });

    const toggle = qs("#navToggle");
    const links = qs("#navLinks");
    toggle?.addEventListener("click", () => {
      const open = links.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "Close menu" : "Menu");
    });
    links?.addEventListener("click", (e) => {
      if (e.target.closest("a[href]") && matchMedia("(max-width: 1040px)").matches) {
        links.classList.remove("is-open");
        toggle?.setAttribute("aria-expanded", "false");
      }
    });
  }

  function reveal() {
    const nodes = qsa(".reveal");
    if (!nodes.length) return;
    const show = (el) => el.classList.add("is-in");
    if (prefersReduced || !("IntersectionObserver" in window)) {
      nodes.forEach(show);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((en) => {
          if (!en.isIntersecting) return;
          show(en.target);
          io.unobserve(en.target);
        });
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.06 }
    );
    nodes.forEach((n) => io.observe(n));

    const sweep = () => {
      const vh = innerHeight;
      nodes.forEach((n) => {
        if (n.classList.contains("is-in")) return;
        if (n.getBoundingClientRect().top < vh * 1.6) { show(n); io.unobserve(n); }
      });
    };
    addEventListener("scroll", () => requestAnimationFrame(sweep), { passive: true });
    addEventListener("resize", () => requestAnimationFrame(sweep), { passive: true });
    setTimeout(sweep, 120);
    setTimeout(() => { nodes.forEach(show); io.disconnect(); }, 900);
    addEventListener("beforeprint", () => nodes.forEach(show));
    addEventListener("pagehide", () => nodes.forEach(show));
  }

  function tabs() {
    qsa("[data-tabs]").forEach((root) => {
      const btns = qsa(".tab", root);
      const panels = qsa("[data-panel]", root);
      const pick = (name, push = true) => {
        btns.forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
        panels.forEach((p) => (p.hidden = p.dataset.panel !== name));
        if (push) history.replaceState(null, "", `#${name}`);
      };
      btns.forEach((b) => b.addEventListener("click", () => pick(b.dataset.tab)));
      const initial = location.hash.slice(1);
      if (initial && panels.some((p) => p.dataset.panel === initial)) pick(initial, false);
      if (btns.length && !panels.some((p) => !p.hidden)) pick(btns[0].dataset.tab, false);
    });
  }

  function accordions() {
    qsa(".acc__btn").forEach((btn) => {
      const body = document.getElementById(btn.getAttribute("aria-controls"));
      if (!body) return;
      btn.addEventListener("click", () => {
        const open = btn.getAttribute("aria-expanded") === "true";
        btn.setAttribute("aria-expanded", String(!open));
        body.style.height = open ? "0px" : `${body.scrollHeight}px`;
        if (!open) {
          body.addEventListener("transitionend", function up() {
            if (btn.getAttribute("aria-expanded") === "true") body.style.height = "auto";
            body.removeEventListener("transitionend", up);
          });
        }
      });
    });
  }

  function marquees() {
    qsa(".marquee__track").forEach((t) => {
      t.append(
        ...[...t.children].map((c) => {
          const n = c.cloneNode(true);
          n.setAttribute("aria-hidden", "true");
          return n;
        })
      );
      if (prefersReduced) t.style.animation = "none";
    });
  }

  let toastRoot;
  function toast(msg, kind = "ok", ms = 4200) {
    if (!toastRoot) {
      toastRoot = document.createElement("div");
      toastRoot.className = "toast-root";
      toastRoot.setAttribute("role", "status");
      toastRoot.setAttribute("aria-live", "polite");
      document.body.appendChild(toastRoot);
    }
    const el = document.createElement("div");
    el.className = `toast toast--${kind}`;
    el.textContent = msg;
    toastRoot.appendChild(el);
    requestAnimationFrame(() => el.classList.add("is-in"));
    setTimeout(() => {
      el.classList.remove("is-in");
      setTimeout(() => el.remove(), 320);
    }, ms);
  }

  const fmtDate = (iso) =>
    new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });

  const debounce = (fn, ms = 160) => {
    let t;
    return (...a) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...a), ms);
    };
  };

  const esc = (s = "") =>
    String(s).replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
    );

  async function apiUp() {
    return once("api:up", async () => {
      try {
        const r = await fetch(`${API}/health`, { method: "GET", cache: "no-store", credentials: "include" });
        return r.ok;
      } catch {
        return false;
      }
    });
  }

  async function api(path, { method = "GET", body, signal } = {}) {
    const res = await fetch(`${API}${path}`, {
      method,
      credentials: "include",
      signal,
      headers: {
        accept: "application/json",
        ...(body ? { "content-type": "application/json", "x-csrf": csrf() } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `${res.status}`);
      err.status = res.status;
      err.details = data;
      throw err;
    }
    return data;
  }

  let _csrf = "";
  const csrf = () => _csrf;
  const setCsrf = (t) => (_csrf = t || "");

  function boot() {
    qsa("[data-year]").forEach((n) => (n.textContent = new Date().getFullYear()));
    header();
    tabs();
    accordions();
    marquees();
    wirePrefetch();
    warm();
    reveal();
  }

  document.readyState === "loading"
    ? document.addEventListener("DOMContentLoaded", boot, { once: true })
    : boot();

  window.BYWC = Object.assign(window.BYWC || {}, {
    qs,
    qsa,
    esc,
    fmtDate,
    debounce,
    loadJSON,
    api,
    apiUp,
    toast,
    prefetch,
    reveal,
    csrf,
    setCsrf,
    prefersReduced,
    url,
    base: BASE,
  });
})();
