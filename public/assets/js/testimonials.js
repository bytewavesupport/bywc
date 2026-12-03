(() => {
  "use strict";
  const { qs, qsa, esc, loadJSON } = window.BYWC;

  const state = { q: "", ind: new Set(), sort: "recent" };
  let ALL = [];

  const star =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l3 6.6 7.2.8-5.4 4.8 1.5 7L12 17.6 5.7 21.2l1.5-7L1.8 9.4 9 8.6z"/></svg>';

  const matches = (t) => {
    if (state.ind.size && !state.ind.has(t.industry)) return false;
    if (!state.q.trim()) return true;
    const q = state.q.trim().toLowerCase();
    return `${t.quote} ${t.name} ${t.role} ${t.org} ${t.outcome} ${t.industry}`.toLowerCase().includes(q);
  };

  function render() {
    let list = ALL.filter(matches);
    list = [...list].sort(
      {
        recent: (a, b) => (b.idn ?? 0) - (a.idn ?? 0),
        industry: (a, b) =>
          (a.industry || "").localeCompare(b.industry || "") || a.name.localeCompare(b.name),
        name: (a, b) => a.name.localeCompare(b.name),
      }[state.sort]
    );

    qs("#tGrid").innerHTML = list.length
      ? list
          .map(
            (t) => `
      <figure class="card card--hover t-card reveal is-in">
        <div class="row row--between" style="gap:.6rem">
          <div class="stars" aria-label="${t.rating || 5} out of 5">${star.repeat(t.rating || 5)}</div>
          <span class="chip">${esc(t.industry)}</span>
        </div>
        <blockquote class="t-card__quote">${esc(t.quote)}</blockquote>
        ${t.outcome ? `<p class="tag-sky mono" style="font-size:.82rem">→ ${esc(t.outcome)}</p>` : ""}
        <figcaption class="t-card__who">
          <span class="av" aria-hidden="true">${esc(t.initials || initials(t.name))}</span>
          <div><b>${esc(t.name)}</b><span>${esc(t.role)} · ${esc(t.org)}</span></div>
        </figcaption>
      </figure>`
          )
          .join("")
      : `<div class="empty" style="grid-column:1/-1"><h3>No feedback matches that.</h3><p>Try another industry, or clear the search — eight of twelve reviews published here are from healthcare and property operations.</p><button class="btn btn--ghost" data-reset>Reset filters</button></div>`;

    qs("#tCount").textContent = `${list.length} of ${ALL.length} published reviews`;
    const reset = qs("[data-reset]");
    reset?.addEventListener("click", () => {
      state.q = "";
      state.ind.clear();
      qs("#tSearch").value = "";
      qsa("#tIndustries [data-ind]").forEach((b) => b.setAttribute("aria-pressed", "false"));
      render();
    });
  }

  const initials = (n = "") =>
    n
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase();

  async function main() {
    try {
      ALL = await loadJSON("testimonials.json");
    } catch {
      qs("#tGrid").innerHTML =
        `<div class="empty" style="grid-column:1/-1"><h3>Reviews are unavailable right now.</h3><p>This section reads straight from our server, so nothing is stored on your device. Please reload.</p></div>`;
      return;
    }
    ALL.forEach((t, i) => (t.idn = i));

    const inds = [...new Set(ALL.map((t) => t.industry).filter(Boolean))];
    qs("#tIndustries").innerHTML = inds
      .map(
        (i) =>
          `<button type="button" data-ind="${esc(i)}" aria-pressed="false">${esc(i)}<span class="badge-count">${ALL.filter((t) => t.industry === i).length}</span></button>`
      )
      .join("");

    qsa("#tIndustries [data-ind]").forEach((b) =>
      b.addEventListener("click", () => {
        const v = b.dataset.ind;
        state.ind.has(v) ? state.ind.delete(v) : state.ind.add(v);
        b.setAttribute("aria-pressed", String(state.ind.has(v)));
        render();
      })
    );

    qs("#tSearch").addEventListener(
      "input",
      window.BYWC.debounce((e) => {
        state.q = e.target.value;
        render();
      }, 140)
    );
    qs("#tSort").addEventListener("change", (e) => {
      state.sort = e.target.value;
      render();
    });

    render();
  }

  document.readyState === "loading" ? addEventListener("DOMContentLoaded", main) : main();
})();
