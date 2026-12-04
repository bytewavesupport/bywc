(() => {
  "use strict";
  const { qs, qsa, esc, fmtDate, loadJSON, debounce, url } = window.BYWC;
    const postUrl = (p) => (typeof p === "string" ? url("/blog/post/?slug=" + encodeURIComponent(p)) : url(p.static ? `/blog/${p.slug}/` : `/blog/post/?slug=${encodeURIComponent(p.slug)}`));

  const PAGE = 6;
  const state = { q: "", topics: new Set(), sort: "newest", view: "grid", shown: PAGE };

  const text = (p) =>
    `${p.title} ${p.excerpt} ${p.topic} ${(p.tags || []).join(" ")} ${p.author?.name || ""} ${strip(p.body)}`.toLowerCase();
  const strip = (h = "") => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  const plain = new Map();

  function score(p, q) {
    const t = p.title.toLowerCase(),
      ex = p.excerpt.toLowerCase(),
      tags = (p.tags || []).join(" ").toLowerCase(),
      body = strip(p.body).toLowerCase();
    let s = 0;
    if (t.includes(q)) s += 60;
    if (t.startsWith(q)) s += 25;
    if (tags.includes(q)) s += 30;
    if (p.topic.includes(q)) s += 20;
    if (ex.includes(q)) s += 15;
    if (body.includes(q)) s += 8;
    if ((p.author?.name || "").toLowerCase().includes(q)) s += 12;

    q.split(/\s+/).forEach((w) => {
      if (w.length < 3) return;
      if (text(p).includes(w)) s += 3;
    });
    return s;
  }

  function visible(posts) {
    let list = posts.filter((p) => !state.topics.size || state.topics.has(p.topic));
    if (state.q.trim()) {
      const q = state.q.trim().toLowerCase();
      list = list
        .map((p) => [p, score(p, q)])
        .filter(([, s]) => s > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([p]) => p);
    } else {
      const cmp = {
        newest: (a, b) => b.date.localeCompare(a.date),
        oldest: (a, b) => a.date.localeCompare(b.date),
        short: (a, b) => a.read - b.read,
        long: (a, b) => b.read - a.read,
        az: (a, b) => a.title.localeCompare(b.title),
      }[state.sort];
      list = [...list].sort(cmp);
    }
    return list;
  }

  const card = (p) => `
    <article class="card card--hover post-card reveal is-in">
      <a class="post-card__thumb" href="${postUrl(p)}" tabindex="-1" aria-hidden="true">
        <img src="${url(p.cover || '/assets/img/note-cover.svg')}" alt="" loading="lazy" decoding="async">
        <span>${esc(p.topic)}</span>
      </a>
      <div class="post-card__meta"><em>${esc(p.topic)}</em> · ${esc(fmtDate(p.date))} · ${p.read} min read</div>
      <h3><a href="${postUrl(p)}">${highlight(p.title)}</a></h3>
      <p>${esc(p.excerpt.slice(0, 165))}${p.excerpt.length > 165 ? "…" : ""}</p>
      <a class="link-arrow" href="${postUrl(p)}">Read note
        <svg viewBox="0 0 16 16" fill="none"><path d="M3 8h9M8 4l4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></a>
    </article>`;

  const row = (p) => `
    <article class="post-row reveal is-in">
      <a class="thumb" href="${postUrl(p)}" tabindex="-1" aria-hidden="true"><img src="${url("/assets/img/note-cover.svg")}" alt="" loading="lazy"></a>
      <div>
        <div class="post-card__meta" style="margin-bottom:.4rem"><em>${esc(p.topic)}</em> · ${esc(fmtDate(p.date))} · ${p.read} min</div>
        <h3 class="h4"><a href="${postUrl(p)}">${highlight(p.title)}</a></h3>
        <p class="muted" style="font-size:.95rem;margin-top:.35rem">${esc(p.excerpt)}</p>
      </div>
      <div class="row" style="gap:.4rem">
        ${(p.tags || [])
          .slice(0, 2)
          .map((t) => `<span class="chip">#${esc(t)}</span>`)
          .join("")}
      </div>
    </article>`;

  function highlight(s) {
    const e = esc(s);
    const q = state.q.trim();
    if (q.length < 2) return e;
    const rx = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig");
    return e.replace(rx, "<mark>$1</mark>");
  }

  function render(posts) {
    const list = visible(posts);
    const slice = list.slice(0, state.shown);
    const grid = qs("#bGrid"),
      gridList = qs("#bList");
    const html = slice.map(state.view === "grid" ? card : row).join("");
    grid.innerHTML = state.view === "grid" ? html : "";
    grid.className = state.view === "grid" ? "grid grid-3" : "grid grid-3";
    grid.hidden = state.view !== "grid";
    gridList.innerHTML = state.view === "list" ? html : "";
    gridList.hidden = state.view !== "list";

    qs("#bEmpty").hidden = list.length > 0;
    qs("#bMore").hidden = list.length <= state.shown;
    qs("#bResultsInfo").textContent =
      list.length === 0
        ? "0 results"
        : `${list.length} note${list.length > 1 ? "s" : ""}${state.q.trim() ? ` matching “${state.q.trim()}”` : ""}${state.topics.size ? ` in ${[...state.topics].join(", ")}` : ""} · showing ${slice.length}`;
    qs("#bClear").hidden = !state.q && !state.topics.size && state.sort === "newest";
    syncURL();
  }

  function syncURL() {
    const u = new URL(location.href);
    state.q.trim() ? u.searchParams.set("q", state.q.trim()) : u.searchParams.delete("q");
    state.topics.size
      ? u.searchParams.set("topic", [...state.topics].join(","))
      : u.searchParams.delete("topic");
    state.sort !== "newest" ? u.searchParams.set("sort", state.sort) : u.searchParams.delete("sort");
    state.view !== "grid" ? u.searchParams.set("view", state.view) : u.searchParams.delete("view");
    history.replaceState(null, "", u.pathname + (u.search || ""));
  }

  function readURL() {
    const p = new URLSearchParams(location.search);
    state.q = p.get("q") || "";
    (p.get("topic") || "")
      .split(",")
      .filter(Boolean)
      .forEach((t) => state.topics.add(t));
    state.sort = p.get("sort") || "newest";
    state.view = p.get("view") === "list" ? "list" : "grid";
  }

  async function main() {
    readURL();
    let data;
    try {
      data = await loadJSON("blog.json");
      if (!Array.isArray(data.posts)) throw new Error("bad payload");
    } catch {
      qs("#bGrid").innerHTML =
        `<div class="empty" style="grid-column:1/-1"><h3>The notes index could not be loaded.</h3><p>This page reads the content straight from our server, so nothing is cached on your device. Reload once you have a connection.</p><a class="btn btn--primary" href="">Reload</a></div>`;
      return;
    }
    const posts = data.posts;

    const topics = [...new Set(posts.map((p) => p.topic))];
    qs("#bTotal").textContent = `${posts.length} notes`;
    qs("#bTopics").innerHTML = topics
      .map(
        (t) =>
          `<button type="button" data-topic="${esc(t)}" aria-pressed="${state.topics.has(t)}">${esc(t)}<span class="badge-count">${posts.filter((p) => p.topic === t).length}</span></button>`
      )
      .join("");
    qs("#bPopular").innerHTML = topics
      .slice(0, 6)
      .map(
        (t) =>
          `<button type="button" data-topic="${esc(t)}" aria-pressed="${state.topics.has(t)}">${esc(t)}</button>`
      )
      .join("");

    const syncPressed = () =>
      qsa("[data-topic]").forEach((b) =>
        b.setAttribute("aria-pressed", String(state.topics.has(b.dataset.topic)))
      );

    qsa("[data-topic]").forEach((b) =>
      b.addEventListener("click", () => {
        const t = b.dataset.topic;
        state.topics.has(t) ? state.topics.delete(t) : state.topics.add(t);
        state.shown = PAGE;
        syncPressed();
        render(posts);
      })
    );

    const search = qs("#bSearch");
    search.value = state.q;
    search.addEventListener(
      "input",
      debounce((e) => {
        state.q = e.target.value;
        state.shown = PAGE;
        render(posts);
      }, 140)
    );

    const sort = qs("#bSort");
    sort.value = state.sort;
    sort.addEventListener("change", () => {
      state.sort = sort.value;
      state.shown = PAGE;
      render(posts);
    });

    qsa("[data-view]").forEach((b) =>
      b.addEventListener("click", () => {
        state.view = b.dataset.view;
        qsa("[data-view]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
        render(posts);
      })
    );
    qsa("[data-view]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.view === state.view)));

    const clear = () => {
      state.q = "";
      state.topics.clear();
      state.sort = "newest";
      state.shown = PAGE;
      search.value = "";
      sort.value = "newest";
      syncPressed();
      render(posts);
    };
    qs("#bClear").addEventListener("click", clear);
    qsa("[data-clear]").forEach((b) => b.addEventListener("click", clear));

    qs("#bMore").addEventListener("click", () => {
      state.shown += PAGE;
      render(posts);
    });

    addEventListener("keydown", (e) => {
      if (
        e.key === "/" &&
        document.activeElement !== search &&
        !/input|textarea/i.test(document.activeElement.tagName)
      ) {
        e.preventDefault();
        search.focus();
      }
    });

    render(posts);
  }

  document.readyState === "loading" ? addEventListener("DOMContentLoaded", main) : main();
})();
