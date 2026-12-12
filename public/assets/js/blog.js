(() => {
  "use strict";
  const { qs, qsa, esc, fmtDate, loadJSON, debounce, url } = window.BYWC;

  const PAGE = 6;
  const state = {
    q: "",
    topics: new Set(),
    tags: new Set(),
    since: "",
    sort: "newest",
    view: "grid",
    shown: PAGE,
  };

  const postUrl = (post) =>
    typeof post === "string"
      ? url("/blog/post/?slug=" + encodeURIComponent(post))
      : url(post.static ? `/blog/${post.slug}/` : `/blog/post/?slug=${encodeURIComponent(post.slug)}`);

  const strip = (html = "") =>
    String(html)
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");

  const plain = (post) =>
    `${post.title} ${post.excerpt} ${post.topic} ${(post.tags || []).join(" ")} ${post.author?.name || ""} ${strip(post.body)}`.toLowerCase();

  function score(post, query) {
    const title = post.title.toLowerCase();
    const excerpt = post.excerpt.toLowerCase();
    const tags = (post.tags || []).join(" ").toLowerCase();
    const body = strip(post.body).toLowerCase();
    let total = 0;

    if (title.includes(query)) total += 60;
    if (title.startsWith(query)) total += 25;
    if (tags.includes(query)) total += 30;
    if (post.topic.includes(query)) total += 20;
    if (excerpt.includes(query)) total += 15;
    if (body.includes(query)) total += 8;
    if ((post.author?.name || "").toLowerCase().includes(query)) total += 12;

    for (const word of query.split(/\s+/)) {
      if (word.length >= 3 && plain(post).includes(word)) total += 3;
    }
    return total;
  }

  const comparators = {
    newest: (a, b) => b.date.localeCompare(a.date),
    oldest: (a, b) => a.date.localeCompare(b.date),
    short: (a, b) => a.read - b.read,
    long: (a, b) => b.read - a.read,
    az: (a, b) => a.title.localeCompare(b.title),
  };

  function visible(posts) {
    const cutoff = state.since ? Date.now() - Number(state.since) * 86400000 : 0;
    let list = posts.filter((post) => {
      if (state.topics.size && !state.topics.has(post.topic)) return false;
      if (state.tags.size && !(post.tags || []).some((tag) => state.tags.has(tag))) return false;
      if (cutoff && new Date(post.date).getTime() < cutoff) return false;
      return true;
    });

    const query = state.q.trim().toLowerCase();
    if (query) {
      list = list
        .map((post) => [post, score(post, query)])
        .filter(([, value]) => value > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([post]) => post);
      if (state.sort !== "newest" && comparators[state.sort]) list = [...list].sort(comparators[state.sort]);
    } else {
      list = [...list].sort(comparators[state.sort] || comparators.newest);
    }
    return list;
  }

  function highlight(value) {
    const safe = esc(value);
    const query = state.q.trim();
    if (query.length < 2) return safe;
    const pattern = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig");
    return safe.replace(pattern, "<mark>$1</mark>");
  }

  const card = (post) => `
    <article class="card card--hover post-card reveal is-in">
      <a class="post-card__thumb" href="${postUrl(post)}" tabindex="-1" aria-hidden="true">
        <img src="${url(post.cover || "/assets/img/note-cover.svg")}" alt="" loading="lazy" decoding="async">
        <span>${esc(post.topic)}</span>
      </a>
      <div class="post-card__meta"><em>${esc(post.topic)}</em> · ${esc(fmtDate(post.date))} · ${post.read} min read</div>
      <h3><a href="${postUrl(post)}">${highlight(post.title)}</a></h3>
      <p>${highlight(post.excerpt.slice(0, 165))}${post.excerpt.length > 165 ? "…" : ""}</p>
      <a class="link-arrow" href="${postUrl(post)}">Read note
        <svg viewBox="0 0 16 16" fill="none"><path d="M3 8h9M8 4l4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></a>
    </article>`;

  const row = (post) => `
    <article class="post-row reveal is-in">
      <a class="thumb" href="${postUrl(post)}" tabindex="-1" aria-hidden="true"><img src="${url("/assets/img/note-cover.svg")}" alt="" loading="lazy"></a>
      <div>
        <div class="post-card__meta" style="margin-bottom:.4rem"><em>${esc(post.topic)}</em> · ${esc(fmtDate(post.date))} · ${post.read} min</div>
        <h3 class="h4"><a href="${postUrl(post)}">${highlight(post.title)}</a></h3>
        <p class="muted" style="font-size:.95rem;margin-top:.35rem">${highlight(post.excerpt)}</p>
      </div>
      <div class="row" style="gap:.4rem">
        ${(post.tags || [])
          .slice(0, 2)
          .map((tag) => `<span class="chip">#${esc(tag)}</span>`)
          .join("")}
      </div>
    </article>`;

  function activeFilters() {
    const chips = [];
    if (state.q.trim()) chips.push({ kind: "q", label: `“${state.q.trim()}”` });
    for (const topic of state.topics) chips.push({ kind: "topic", value: topic, label: topic });
    for (const tag of state.tags) chips.push({ kind: "tag", value: tag, label: `#${tag}` });
    if (state.since) chips.push({ kind: "since", label: `last ${state.since} days` });
    return chips;
  }

  function render(posts) {
    const list = visible(posts);
    const slice = list.slice(0, state.shown);
    const grid = qs("#bGrid");
    const listHost = qs("#bList");
    const html = slice.map(state.view === "grid" ? card : row).join("");

    grid.innerHTML = state.view === "grid" ? html : "";
    grid.hidden = state.view !== "grid";
    listHost.innerHTML = state.view === "list" ? html : "";
    listHost.hidden = state.view !== "list";

    qs("#bEmpty").hidden = list.length > 0;
    qs("#bMore").hidden = list.length <= state.shown;

    const filters = activeFilters();
    qs("#bResultsInfo").textContent = list.length
      ? `${list.length} note${list.length === 1 ? "" : "s"} · showing ${slice.length}`
      : "No notes match those filters";

    qs("#bActive").innerHTML = filters
      .map(
        (chip) =>
          `<button class="chip chip--removable" type="button" data-drop="${esc(chip.kind)}"${
            chip.value ? ` data-value="${esc(chip.value)}"` : ""
          }>${esc(chip.label)}<span aria-hidden="true">×</span></button>`
      )
      .join("");

    qs("#bClear").hidden = filters.length === 0 && state.sort === "newest";
    syncUrl();
  }

  function syncUrl() {
    const target = new URL(location.href);
    const set = (key, value) =>
      value ? target.searchParams.set(key, value) : target.searchParams.delete(key);
    set("q", state.q.trim());
    set("topic", [...state.topics].join(","));
    set("tag", [...state.tags].join(","));
    set("since", state.since);
    set("sort", state.sort === "newest" ? "" : state.sort);
    set("view", state.view === "grid" ? "" : state.view);
    history.replaceState(null, "", target.pathname + (target.search || ""));
  }

  function readUrl() {
    const params = new URLSearchParams(location.search);
    state.q = params.get("q") || "";
    for (const topic of (params.get("topic") || "").split(",").filter(Boolean)) state.topics.add(topic);
    for (const tag of (params.get("tag") || "").split(",").filter(Boolean)) state.tags.add(tag);
    state.since = params.get("since") || "";
    state.sort = params.get("sort") || "newest";
    state.view = params.get("view") === "list" ? "list" : "grid";
  }

  function chipRow(host, values, active, attribute) {
    host.innerHTML = values
      .map(
        ({ value, count }) =>
          `<button type="button" data-${attribute}="${esc(value)}" aria-pressed="${active.has(value)}">${esc(value)}${
            count === undefined ? "" : `<span class="badge-count">${count}</span>`
          }</button>`
      )
      .join("");
  }

  async function main() {
    readUrl();

    let data;
    try {
      data = await loadJSON("blog.json");
      if (!Array.isArray(data.posts)) throw new Error("bad payload");
    } catch {
      qs("#bGrid").innerHTML =
        `<div class="empty" style="grid-column:1/-1"><h3>The notes index could not be loaded.</h3><p>This page reads content straight from our server, so nothing is cached on your device. Reload once you have a connection.</p><a class="btn btn--primary" href="">Reload</a></div>`;
      return;
    }

    const posts = data.posts;
    const topics = [...new Set(posts.map((post) => post.topic))].sort();
    const tags = [...new Set(posts.flatMap((post) => post.tags || []))].sort();

    qs("#bTotal").textContent = `${posts.length} notes`;
    chipRow(
      qs("#bTopics"),
      topics.map((topic) => ({ value: topic, count: posts.filter((post) => post.topic === topic).length })),
      state.topics,
      "topic"
    );
    chipRow(
      qs("#bTags"),
      tags.map((tag) => ({ value: tag })),
      state.tags,
      "tag"
    );
    chipRow(
      qs("#bPopular"),
      topics.slice(0, 6).map((topic) => ({ value: topic })),
      state.topics,
      "topic"
    );

    const refreshPressed = () => {
      qsa("[data-topic]").forEach((button) =>
        button.setAttribute("aria-pressed", String(state.topics.has(button.dataset.topic)))
      );
      qsa("[data-tag]").forEach((button) =>
        button.setAttribute("aria-pressed", String(state.tags.has(button.dataset.tag)))
      );
    };

    qs("#bTopics").addEventListener("click", (event) => {
      const button = event.target.closest("[data-topic]");
      if (!button) return;
      toggle(state.topics, button.dataset.topic);
      state.shown = PAGE;
      refreshPressed();
      render(posts);
    });

    qs("#bTags").addEventListener("click", (event) => {
      const button = event.target.closest("[data-tag]");
      if (!button) return;
      toggle(state.tags, button.dataset.tag);
      state.shown = PAGE;
      refreshPressed();
      render(posts);
    });

    qs("#bPopular").addEventListener("click", (event) => {
      const button = event.target.closest("[data-topic]");
      if (!button) return;
      toggle(state.topics, button.dataset.topic);
      state.shown = PAGE;
      refreshPressed();
      render(posts);
    });

    const search = qs("#bSearch");
    search.value = state.q;
    search.addEventListener(
      "input",
      debounce((event) => {
        state.q = event.target.value;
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

    const since = qs("#bSince");
    since.value = state.since;
    since.addEventListener("change", () => {
      state.since = since.value;
      state.shown = PAGE;
      render(posts);
    });

    qsa("[data-view]").forEach((button) =>
      button.addEventListener("click", () => {
        state.view = button.dataset.view;
        qsa("[data-view]").forEach((other) => other.setAttribute("aria-selected", String(other === button)));
        render(posts);
      })
    );
    qsa("[data-view]").forEach((button) =>
      button.setAttribute("aria-selected", String(button.dataset.view === state.view))
    );

    const clearAll = () => {
      state.q = "";
      state.topics.clear();
      state.tags.clear();
      state.since = "";
      state.sort = "newest";
      state.shown = PAGE;
      search.value = "";
      sort.value = "newest";
      since.value = "";
      refreshPressed();
      render(posts);
    };

    qs("#bClear").addEventListener("click", clearAll);
    qsa("[data-clear]").forEach((button) => button.addEventListener("click", clearAll));

    qs("#bActive").addEventListener("click", (event) => {
      const button = event.target.closest("[data-drop]");
      if (!button) return;
      const kind = button.dataset.drop;
      if (kind === "q") {
        state.q = "";
        search.value = "";
      } else if (kind === "topic") state.topics.delete(button.dataset.value);
      else if (kind === "tag") state.tags.delete(button.dataset.value);
      else if (kind === "since") {
        state.since = "";
        since.value = "";
      }
      state.shown = PAGE;
      refreshPressed();
      render(posts);
    });

    qs("#bMore").addEventListener("click", () => {
      state.shown += PAGE;
      render(posts);
    });

    addEventListener("keydown", (event) => {
      const typing = /input|textarea|select/i.test(document.activeElement?.tagName || "");
      if (event.key === "/" && !typing) {
        event.preventDefault();
        search.focus();
      }
      if (event.key === "Escape" && document.activeElement === search && search.value) {
        search.value = "";
        state.q = "";
        render(posts);
      }
    });

    render(posts);
  }

  function toggle(set, value) {
    if (set.has(value)) set.delete(value);
    else set.add(value);
  }

  document.readyState === "loading" ? addEventListener("DOMContentLoaded", main) : main();
})();
