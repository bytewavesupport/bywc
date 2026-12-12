(() => {
  "use strict";
  const { qs, qsa, esc, fmtDate, loadJSON, toast, url } = window.BYWC;
  const postUrl = (p) =>
    url(p.static ? `/blog/${p.slug}/` : `/blog/post/?slug=${encodeURIComponent(p.slug)}`);

  const slug = new URLSearchParams(location.search).get("slug") || "";

  async function main() {
    if (!document.getElementById("aTitle")) return;
    let data, post;
    try {
      data = await loadJSON("blog.json");
      post = data.posts.find((p) => p.slug === slug);
    } catch {}

    if (!post) {
      qs("#aTitle").textContent = slug ? "We could not find that note." : "Pick a note to read.";
      qs("#aExcerpt").textContent = slug
        ? `“${slug}” is not in the index. It may have been renamed — the list below is current as of this load.`
        : "The full index is one click away.";
      qs("#aBody").innerHTML =
        `<div class="notice"><a class="link-arrow" href="${url("/blog/")}">Open all field notes
        <svg viewBox="0 0 16 16" fill="none"><path d="M3 8h9M8 4l4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></a></div>`;
      qs("#aToc").remove();
      if (data) related(data.posts.slice(0, 3));
      return;
    }

    document.title = `${post.title} — BYWC Field Notes`;
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.content = post.excerpt;
    const topicLink = qs("#aTopic");
    topicLink.innerHTML = `<a href="${url(`/blog/?topic=${encodeURIComponent(post.topic)}`)}">${esc(post.topic)}</a>`;
    qs("#aTitle").textContent = post.title;
    qs("#aExcerpt").textContent = post.excerpt;
    qs("#aDate").textContent = fmtDate(post.date);
    qs("#aRead").textContent = `${post.read} min read`;
    qs("#aAuthor").innerHTML = `
      <span class="av" aria-hidden="true">${esc(post.author?.initials || "BY")}</span>
      <div><b>${esc(post.author?.name || "BYWC")}</b><span>${esc(post.author?.role || "")}</span></div>`;
    qs("#aBody").innerHTML = post.body;
    if (post.cover)
      qs("#aHero").innerHTML = `<img src="${esc(post.cover)}" alt="" width="1200" height="514">`;

    const heads = qsa("h2, h3", qs("#aBody"));
    const toc = qs("#aToc");
    heads.forEach((h, i) => {
      if (!h.id) h.id = `section-${i + 1}`;
      const a = document.createElement("a");
      a.href = `#${h.id}`;
      a.textContent = h.textContent;
      if (h.tagName === "H3") a.style.paddingLeft = "0.7rem";
      toc.appendChild(a);
    });

    if ("IntersectionObserver" in window && heads.length) {
      const io = new IntersectionObserver(
        (es) => {
          es.forEach((e) => {
            if (!e.isIntersecting) return;
            qsa("a", toc).forEach((a) => a.classList.toggle("is-active", a.hash === `#${e.target.id}`));
          });
        },
        { rootMargin: "-80px 0px -70% 0px" }
      );
      heads.forEach((h) => io.observe(h));
    }

    qs("#aTags").innerHTML = (post.tags || []).map((t) => `<span class="chip">#${esc(t)}</span>`).join("");

    qs("#aCopy").addEventListener("click", async () => {
      const link = location.origin + postUrl(post.slug);
      try {
        await navigator.clipboard.writeText(link);
        toast("Link copied — nothing stored on your device", "ok", 2600);
      } catch {
        toast(link, "warn", 6000);
      }
    });

    const sorted = [...data.posts].sort((a, b) => b.date.localeCompare(a.date));
    const i = sorted.findIndex((p) => p.slug === post.slug);
    const prev = sorted[i + 1],
      next = sorted[i - 1];
    qs("#aNext").innerHTML =
      [prev, next]
        .filter(Boolean)
        .map(
          (p, k) => `
      <a class="card card--hover" href="${postUrl(p)}" style="grid-column:span ${p ? 1 : 2}">
        <p class="eyebrow no-rule">${k === 0 ? "Newer note" : "Older note"}</p>
        <h3 class="h4">${esc(p.title)}</h3>
        <p class="dim">${esc(p.topic)} · ${esc(fmtDate(p.date))}</p>
      </a>`
        )
        .join("") || "";

    const topical = data.posts.filter(
      (p) =>
        p.slug !== post.slug &&
        (p.topic === post.topic || (p.tags || []).some((t) => (post.tags || []).includes(t)))
    );
    const fresh = data.posts
      .filter((p) => p.slug !== post.slug && !topical.includes(p))
      .sort((a, b) => b.date.localeCompare(a.date));
    related(topical.length >= 3 ? topical.slice(0, 3) : topical.concat(fresh.slice(0, 3 - topical.length)));
  }

  function related(list) {
    const root = qs("#aRelated");
    if (!root) return;
    root.innerHTML = list
      .map(
        (p) => `
      <article class="card card--hover post-card">
        <div class="post-card__meta"><em>${esc(p.topic)}</em> · ${esc(fmtDate(p.date))}</div>
        <h3><a href="${postUrl(p)}">${esc(p.title)}</a></h3>
        <p>${esc(p.excerpt.slice(0, 130))}…</p>
        <a class="link-arrow" href="${postUrl(p)}">Read
          <svg viewBox="0 0 16 16" fill="none"><path d="M3 8h9M8 4l4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></a>
      </article>`
      )
      .join("");
  }

  document.readyState === "loading" ? addEventListener("DOMContentLoaded", main) : main();
})();
