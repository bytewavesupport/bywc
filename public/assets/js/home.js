(() => {
  "use strict";
  const { qs, qsa, esc, loadJSON, toast, prefersReduced, url } = window.BYWC;
  const postUrl = (p) =>
    url(p.static ? `/blog/${p.slug}/` : `/blog/post/?slug=${encodeURIComponent(p.slug)}`);

  const EDGES = [
    ["trigger", "parse"],
    ["parse", "ai"],
    ["ai", "ehr"],
    ["ehr", "notify"],
    ["ai", "route", 18],
    ["route", "audit", 40],
    ["notify", "audit", 26],
  ];
  const STEPS = [
    ["trigger", "form submission received", "22ms"],
    ["parse", "3 documents normalised", "48ms"],
    ["ai", "triage · intent = referral", "1.9s"],
    ["ehr", "FHIR Bundle accepted", "410ms"],
    ["route", "assigned to coordinator 04", "31ms"],
    ["notify", "SMS + email queued", "96ms"],
    ["audit", "exec record sealed", "12ms"],
  ];

  function flow() {
    const box = qs("#heroFlow");
    if (!box) return;
    const svg = box.querySelector("svg");
    const gEdges = qs("#heroEdges", box);
    const gPackets = qs("#heroPackets", box);
    const log = qs("#heroLog", box);
    const nodes = qsa(".node", box).map((el) => {
      const n = {
        el,
        id: el.dataset.node,
        ax: +el.dataset.x / 100,
        ay: +el.dataset.y / 100,
        x: +el.dataset.x / 100,
        y: +el.dataset.y / 100,
      };
      el.style.left = `${n.x * 100}%`;
      el.style.top = `${n.y * 100}%`;
      return n;
    });

    function contain() {
      if (!container.clientWidth || !container.clientHeight) return;
      for (const n of nodes) {
        const halfX = n.el.offsetWidth / 2 + 4;
        const halfY = n.el.offsetHeight / 2 + 4;
        const cx = Math.min(Math.max(n.ax * container.clientWidth, halfX), container.clientWidth - halfX);
        const cy = Math.min(Math.max(n.ay * container.clientHeight - 26, halfY), container.clientHeight - 52);
        n.x = cx / container.clientWidth;
        n.y = cy / container.clientHeight;
        n.el.style.left = `${n.x * 100}%`;
        n.el.style.top = `${n.y * 100}%`;
      }
    }
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    let paths = [];
    let W = 0;
    let H = 0;
    const container = box;

    function layout() {
      contain();
      W = box.clientWidth;
      H = box.clientHeight;
      if (!W || !H) return;
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
      gEdges.textContent = "";
      paths = [];
      EDGES.forEach(([a, b, bow = 0]) => {
        const A = byId[a];
        const B = byId[b];
        if (!A || !B) return;
        const cx1 = A.x * W,
          cy1 = A.y * H,
          cx2 = B.x * W,
          cy2 = B.y * H;
        const vx = cx2 - cx1,
          vy = cy2 - cy1;
        const dist = Math.hypot(vx, vy) || 1;
        const ux = vx / dist,
          uy = vy / dist;

        const reach = (el) => {
          const hx = el.offsetWidth / 2 + 4,
            hy = el.offsetHeight / 2 + 4;
          const sx = Math.abs(ux) < 1e-4 ? Infinity : hx / Math.abs(ux);
          const sy = Math.abs(uy) < 1e-4 ? Infinity : hy / Math.abs(uy);
          return Math.min(sx, sy, dist * 0.45);
        };
        const ra = reach(A.el),
          rb = reach(B.el);
        const x1 = cx1 + ux * ra,
          y1 = cy1 + uy * ra;
        const x2 = cx2 - ux * rb,
          y2 = cy2 - uy * rb;
        const dx = x2 - x1,
          dy = y2 - y1;
        const mx = (x1 + x2) / 2,
          my = (y1 + y2) / 2;
        const bend = (bow / 100) * Math.hypot(dx, dy) * 0.4;
        const cx = mx + (-dy / (Math.hypot(dx, dy) || 1)) * bend;
        const cy = my + (dx / (Math.hypot(dx, dy) || 1)) * bend;
        const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
        p.setAttribute("d", `M${x1},${y1} Q${cx},${cy} ${x2},${y2}`);
        p.setAttribute("stroke-dasharray", "4 5");
        p.setAttribute("opacity", "0.75");
        gEdges.appendChild(p);
        paths.push({ el: p, from: a, to: b, len: p.getTotalLength() });
      });
    }

    let alive = true;
    let raf = 0;
    let visible = true;

    function hot(id, text, ms) {
      byId[id]?.el.classList.add("is-hot");
      setTimeout(() => byId[id]?.el.classList.remove("is-hot"), 900);
      if (log) {
        const [exec, status, timing] = log.children;
        status.textContent = `${id} · ${text}`;
        timing.textContent = ms;
        exec.textContent = `exec_${Math.random().toString(16).slice(2, 6)}`;
      }
    }

    async function runLoop() {
      const dur = (l) => Math.min(1400, Math.max(520, l * 2.1));
      for (const [id, text, ms] of STEPS) {
        if (!alive) return;
        while (visible === false && alive) await wait(300);
        if (!alive) return;
        hot(id, text, ms);
        const edge = paths.find((p) => p.from === id);
        if (edge) await travel(edge, dur(edge.len));
        await wait(prefersReduced ? 900 : 240);
      }
      await wait(1500);
    }

    function travel(edge, ms) {
      return new Promise((resolve) => {
        const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        dot.setAttribute("r", "4");
        dot.setAttribute("fill", "#2D6C8F");
        dot.style.filter = "drop-shadow(0 0 7px rgba(45,108,143,.55))";
        gPackets.appendChild(dot);
        edge.el.setAttribute("stroke", "#244B62");
        edge.el.setAttribute("opacity", "1");
        const t0 = performance.now();
        const step = (now) => {
          const k = Math.min(1, (now - t0) / ms);
          if (!visible) {
            cleanup();
            resolve();
            return;
          }
          const pt = edge.el.getPointAtLength(edge.len * ease(k));
          dot.setAttribute("cx", pt.x);
          dot.setAttribute("cy", pt.y);
          if (k < 1) raf = requestAnimationFrame(step);
          else {
            cleanup();
            edge.el.setAttribute("stroke", "#a9bec9");
            edge.el.setAttribute("opacity", "0.75");
            resolve();
          }
        };
        const cleanup = () => {
          cancelAnimationFrame(raf);
          dot.remove();
        };
        raf = requestAnimationFrame(step);
      });
    }

    const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    layout();
    addEventListener(
      "resize",
      window.BYWC.debounce(() => {
        layout();
      }, 180),
      { passive: true }
    );

    if ("IntersectionObserver" in window) {
      new IntersectionObserver(
        (e) => {
          visible = e[0].isIntersecting;
        },
        { threshold: 0.08 }
      ).observe(qs("#heroCanvas") || box);
    }
    document.addEventListener("visibilitychange", () => {
      visible = !document.hidden;
    });

    (async function cycle() {
      while (alive && !prefersReduced) {
        if (!visible) {
          await wait(400);
          continue;
        }
        await runLoop();
      }
      if (prefersReduced && log) log.children[1].textContent = "workflow idle · 7 steps ready";
    })();
  }

  async function testimonials() {
    const root = qs("#homeTestimonials");
    if (!root) return;
    try {
      const data = await loadJSON("testimonials.json");
      const picks = data.filter((t) => t.featured !== false).slice(0, 3);
      root.textContent = "";
      picks.forEach((t, i) => {
        root.insertAdjacentHTML(
          "beforeend",
          `
          <figure class="card card--hover t-card reveal is-in" data-delay="${i}">
            <div class="stars" aria-label="${t.rating || 5} out of 5">${'<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l3 6.6 7.2.8-5.4 4.8 1.5 7L12 17.6 5.7 21.2l1.5-7L1.8 9.4 9 8.6z"/></svg>'.repeat(t.rating || 5)}</div>
            <blockquote class="t-card__quote">${esc(t.quote)}</blockquote>
            <figcaption class="t-card__who">
              <span class="av" aria-hidden="true">${esc(t.initials || initials(t.name))}</span>
              <div><b>${esc(t.name)}</b><span>${esc(t.role)} · ${esc(t.org)}</span></div>
            </figcaption>
          </figure>`
        );
      });
    } catch (e) {
      root.textContent = "";
      root.insertAdjacentHTML(
        "beforeend",
        `<p class="dim">Client results are temporarily unavailable. <a class="link-arrow" href="${url("/contact/")}">Talk to us directly</a>.</p>`
      );
    }
  }

  async function posts() {
    const root = qs("#homePosts");
    if (!root) return;
    try {
      const data = await loadJSON("blog.json");
      const recent = [...data.posts].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
      root.textContent = "";
      recent.forEach((p, i) => {
        root.insertAdjacentHTML(
          "beforeend",
          `
          <article class="card card--hover post-card reveal is-in" data-delay="${i}">
            <a class="post-card__thumb" href="${postUrl(p)}" tabindex="-1" aria-hidden="true">
              <img src="${url(p.cover || "/assets/img/note-cover.svg")}" alt="" loading="lazy">
              <span>${esc(p.topic)}</span>
            </a>
            <div class="post-card__meta"><em>${esc(p.topic)}</em> · ${esc(p.date)} · ${p.read} min</div>
            <h3><a href="${postUrl(p)}">${esc(p.title)}</a></h3>
            <p>${esc(p.excerpt)}</p>
            <a class="link-arrow" href="${postUrl(p)}">Read note
              <svg viewBox="0 0 16 16" fill="none"><path d="M3 8h9M8 4l4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></a>
          </article>`
        );
      });
    } catch {
      if (!root.querySelector(".post-card"))
        root.insertAdjacentHTML("beforeend", `<p class="dim">Field notes are temporarily unavailable.</p>`);
    }
  }

  const initials = (n = "") =>
    n
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase();

  flow();
  testimonials();
  posts();
})();
