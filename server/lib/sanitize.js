const ALLOWED_TAGS = new Set([
  "p",
  "h2",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "strong",
  "em",
  "b",
  "i",
  "u",
  "s",
  "sup",
  "sub",
  "blockquote",
  "code",
  "pre",
  "a",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "img",
  "figure",
  "figcaption",
  "br",
  "hr",
  "div",
  "span",
  "details",
  "summary",
  "abbr",
]);
const DROP_CONTENT = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "link",
  "meta",
  "svg",
  "math",
  "form",
  "input",
  "button",
  "noscript",
  "template",
]);
const ALLOWED_ATTR = {
  "*": ["class", "id", "title", "dir", "lang"],
  a: ["href", "rel", "target", "name"],
  img: ["src", "alt", "width", "height", "loading", "decoding"],
  td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan", "scope", "abbr"],
  abbr: ["title"],
  details: ["open"],
};
const SAFE_URL = /^(https?:|mailto:|tel:|\/|#|\.\/)/i;

const SAFE_IMG = /^(?:\/|https?:\/\/|data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$)/i;

export function sanitize(html = "", { allowIframes = false } = {}) {
  let s = String(html);

  for (const tag of DROP_CONTENT) {
    if (tag === "iframe" && allowIframes) continue;
    s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi"), "");
    s = s.replace(new RegExp(`<${tag}\\b[^>]*/?>`, "gi"), "");
  }

  s = s.replace(/<\/?([a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^>"])*)\/?>/g, (m, name, rawAttrs) => {
    const lower = name.toLowerCase();
    if (!ALLOWED_TAGS.has(lower)) return "";
    const closing = m.startsWith("</");
    if (closing) return `</${lower}>`;

    const global = ALLOWED_ATTR["*"];
    const scoped = [...(ALLOWED_ATTR[lower] || []), ...global];
    const kept = [];
    const attrRe = /([a-zA-Z0-9_:.-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let a;
    while ((a = attrRe.exec(rawAttrs))) {
      const key = a[1].toLowerCase();
      const val = a[3] ?? a[4] ?? a[5] ?? "";
      if (key.startsWith("on")) continue;
      if (!scoped.includes(key)) continue;
      if ((key === "href" && !SAFE_URL.test(val.trim())) || (key === "src" && !SAFE_IMG.test(val.trim())))
        continue;
      if (/\bjavascript:/i.test(val) || /\bdata:text\/html/i.test(val)) continue;
      if (key === "target" && !/^_blank$/.test(val)) continue;
      kept.push(`${key}="${val.replace(/"/g, "&quot;")}"`);
    }
    if (
      lower === "a" &&
      kept.some((k) => k.startsWith('target="_blank"')) &&
      !kept.some((k) => /^rel=/.test(k))
    ) {
      kept.push('rel="noopener noreferrer"');
    }
    const selfClose = ["img", "br", "hr"].includes(lower);
    return `<${lower}${kept.length ? " " + kept.join(" ") : ""}${selfClose ? "" : ""}>`;
  });

  const stray = new RegExp("<(?!/?(?:" + [...ALLOWED_TAGS].join("|") + ")\\b)", "gi");
  return s.replace(stray, "&lt;");
}

export function plainText(v = "", max = 400) {
  return String(v)
    .replace(/<\s*(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\s*\/\1\s*>/gi, " ")
    .replace(/<\/?[^>]*>/g, " ")
    .replace(/[<>]/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function toText(html = "", max = 500) {
  return String(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
