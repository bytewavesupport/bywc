const esc = (s = "") =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );

export const fmtDate = (iso) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

export const initials = (n = "") =>
  (n || "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

const star =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l3 6.6 7.2.8-5.4 4.8 1.5 7L12 17.6 5.7 21.2l1.5-7L1.8 9.4 9 8.6z"/></svg>';

const covered = (p) => p.cover || "/assets/img/note-cover.svg";

export const hrefFor = (p, base = "") =>
  p.static ? `${base}/blog/${p.slug}/` : `${base}/blog/post/?slug=${encodeURIComponent(p.slug)}`;

const readHtml = (body) => {
  const heads = [];
  const html = String(body || "").replace(/<h([23])([^>]*)>(.*?)<\/h\1>/gs, (m, lvl, attrs, text) => {
    const id =
      (attrs.match(/id="([^"]+)"/) || [])[1] ||
      text
        .toLowerCase()
        .replace(/<[^>]+>/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 60);
    heads.push({ level: +lvl, id, text: text.replace(/<[^>]+>/g, "") });
    return `<h${lvl} id="${id}">${text}</h${lvl}>`;
  });
  return { html, heads };
};

export function cardHtml(p, base = "") {
  const href = hrefFor(p, base);
  return `
      <article class="card card--hover post-card">
        <a class="post-card__thumb" href="${href}" tabindex="-1" aria-hidden="true">
          <img src="${esc(covered(p))}" alt="" loading="lazy" decoding="async">
          <span>${esc(p.topic)}</span>
        </a>
        <div class="post-card__meta"><em>${esc(p.topic)}</em> · ${esc(fmtDate(p.date))} · ${p.read} min read</div>
        <h3><a href="${href}">${esc(p.title)}</a></h3>
        <p>${esc(String(p.excerpt).slice(0, 165))}${p.excerpt.length > 165 ? "…" : ""}</p>
        <a class="link-arrow" href="${href}">Read note
          <svg viewBox="0 0 16 16" fill="none"><path d="M3 8h9M8 4l4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></a>
      </article>`;
}

export function rowHtml(p, base = "") {
  const href = hrefFor(p, base);
  return `
      <article class="post-row">
        <a class="thumb" href="${href}" tabindex="-1" aria-hidden="true"><img src="${esc(covered(p))}" alt="" loading="lazy"></a>
        <div>
          <div class="post-card__meta" style="margin-bottom:.4rem"><em>${esc(p.topic)}</em> · ${esc(fmtDate(p.date))} · ${p.read} min</div>
          <h3 class="h4"><a href="${href}">${esc(p.title)}</a></h3>
          <p class="muted" style="font-size:.95rem;margin-top:.35rem">${esc(p.excerpt)}</p>
        </div>
        <div class="row" style="gap:.4rem">${(p.tags || [])
          .slice(0, 2)
          .map((t) => `<span class="chip">#${esc(t)}</span>`)
          .join("")}</div>
      </article>`;
}

export function reviewHtml(t) {
  return `
      <figure class="card card--hover t-card">
        <div class="row row--between" style="gap:.6rem">
          <div class="stars" aria-label="${t.rating || 5} out of 5">${star.repeat(Math.max(1, Math.min(5, t.rating || 5)))}</div>
          <span class="chip">${esc(t.industry)}</span>
        </div>
        <blockquote class="t-card__quote">${esc(t.quote)}</blockquote>
        ${t.outcome ? `<p class="tag-steel mono" style="font-size:.82rem">→ ${esc(t.outcome)}</p>` : ""}
        <figcaption class="t-card__who">
          <span class="av" aria-hidden="true">${esc(t.initials || initials(t.name))}</span>
          <div><b>${esc(t.name)}</b><span>${esc(t.role)} · ${esc(t.org)}</span></div>
        </figcaption>
      </figure>`;
}

export function topicChips(posts, base = "") {
  const topics = [...new Set(posts.map((p) => p.topic))];
  return topics
    .map(
      (t) =>
        `<button type="button" data-topic="${esc(t)}" aria-pressed="false">${esc(t)}<span class="badge-count">${posts.filter((p) => p.topic === t).length}</span></button>`
    )
    .join("");
}

export function industryChips(reviews) {
  return [...new Set(reviews.map((r) => r.industry).filter(Boolean))]
    .map(
      (i) =>
        `<button type="button" data-ind="${esc(i)}" aria-pressed="false">${esc(i)}<span class="badge-count">${reviews.filter((r) => r.industry === i).length}</span></button>`
    )
    .join("");
}

export function articleHtml(post, all, base = "") {
  const { html, heads } = readHtml(post.body);
  const sorted = [...all].sort((a, b) => b.date.localeCompare(a.date));
  const i = sorted.findIndex((p) => p.slug === post.slug);
  const prev = sorted[i + 1];
  const next = sorted[i - 1];
  const topical = all
    .filter(
      (p) =>
        p.slug !== post.slug &&
        (p.topic === post.topic || (p.tags || []).some((t) => (post.tags || []).includes(t)))
    )
    .slice(0, 3);
  const related =
    topical.length >= 3
      ? topical
      : topical.concat(
          all
            .filter((p) => p.slug !== post.slug && !topical.includes(p))
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, 3 - topical.length)
        );

  return `
<article class="section section--tight">
  <div class="wrap">
    <p class="breadcrumbs"><a href="${base}/">BYWC</a> / <a href="${base}/blog/">Field notes</a> / <a href="${base}/blog/?topic=${encodeURIComponent(post.topic)}">${esc(post.topic)}</a></p>
    <header class="stack" style="max-width:64ch">
      <h1 class="h1 display">${esc(post.title)}</h1>
      <p class="lede">${esc(post.excerpt)}</p>
      <div class="row" style="gap:1.2rem;margin-top:.6rem">
        <div class="author">
          <span class="av" aria-hidden="true">${esc(post.author?.initials || initials(post.author?.name))}</span>
          <div><b>${esc(post.author?.name || "BYWC")}</b><span>${esc(post.author?.role || "")}</span></div>
        </div>
        <span class="chip">${esc(fmtDate(post.date))}</span>
        <span class="chip">${post.read} min read</span>
      </div>
    </header>
    <div class="article__hero"><img src="${esc(covered(post))}" alt="" width="1200" height="514"></div>
    <div class="article">
      <div class="prose">
        ${html}
        <div class="notice" style="margin-top:2.4rem">
          <b>Working on something like this?</b> We run fixed-scope automation audits across healthcare, property, logistics and financial services.
          <a class="link-arrow" href="${base}/contact/">Tell us the process that annoys you most<svg viewBox="0 0 16 16" fill="none"><path d="M3 8h9M8 4l4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></a>
        </div>
      </div>
      <nav class="article__toc" aria-label="On this page">
        ${heads
          .filter((h) => h.level === 2)
          .map((h) => `<a href="#${esc(h.id)}">${esc(h.text)}</a>`)
          .join("")}
      </nav>
    </div>
    <footer class="stack" style="margin-top:3.4rem;border-top:1px solid var(--line);padding-top:2rem">
      <div class="row row--between">
        <div><p class="eyebrow">Tags</p><div class="tagfilter" style="margin-top:.6rem">${(post.tags || []).map((t) => `<span class="chip">#${esc(t)}</span>`).join("")}</div></div>
        <a class="btn btn--primary btn--sm" href="${base}/contact/">Ask us about this</a>
      </div>
      <div class="split" style="margin-top:2rem;gap:1.4rem">
        ${prev ? `<a class="card card--hover" href="${hrefFor(prev, base)}"><p class="eyebrow no-rule">Newer note</p><h3 class="h4">${esc(prev.title)}</h3><p class="dim">${esc(prev.topic)} · ${esc(fmtDate(prev.date))}</p></a>` : ""}
        ${next ? `<a class="card card--hover" href="${hrefFor(next, base)}"><p class="eyebrow no-rule">Older note</p><h3 class="h4">${esc(next.title)}</h3><p class="dim">${esc(next.topic)} · ${esc(fmtDate(next.date))}</p></a>` : ""}
      </div>
    </footer>
  </div>
</article>

<section class="section section--surface">
  <div class="wrap">
    <div class="sec-head"><p class="eyebrow">Keep reading</p><h2 class="h2">Related notes</h2></div>
    <div class="grid grid-3">${related.map((p) => cardHtml(p, base)).join("")}</div>
  </div>
</section>`;
}
