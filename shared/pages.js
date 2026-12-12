export const PAGES = [
  {
    page: "index",
    path: "/",
    title: "ByteWave Consultancy — AI & automation engineering for operations-critical workflows",
    desc: "BYWC designs, builds and supports production automation: AI agents, system integrations and workflow engineering for healthcare, real estate, logistics and fintech teams.",
    scripts: ["home.js"],
  },
  {
    page: "services",
    path: "/services",
    title: "Automation & development services — BYWC",
    desc: "Discovery through run-state support: workflow automation, AI agents, system integration, platform development, data pipelines and security reviews.",
  },
  {
    page: "solutions",
    path: "/solutions",
    title: "Industry solutions — healthcare, real estate, logistics, fintech | BYWC",
    desc: "Reference automations and compliance-aware architecture for six operating environments, from patient intake to listing syndication.",
  },
  {
    page: "work",
    path: "/work",
    title: "Selected work — automation case studies | BYWC",
    desc: "Case studies with measured outcomes: hours returned, error rates, cycle times and payback periods from live BYWC deployments.",
  },
  {
    page: "pricing",
    path: "/pricing",
    title: "Engagement models & pricing — BYWC",
    desc: "Three ways to work with BYWC: Automation Audit, Platform Build and Fractional Automation Partner. Fixed scope, named deliverables, transparent ownership.",
  },
  {
    page: "testimonials",
    path: "/testimonials",
    title: "What clients say — BYWC results & reviews",
    desc: "Feedback from operations, clinical, property and engineering leaders running BYWC automations in production.",
    scripts: ["testimonials.js"],
  },
  {
    page: "about",
    path: "/about",
    title: "About BYWC — the automation partner behind the workflows",
    desc: "ByteWave Consultancy: engineers and automation specialists who ship into production and stay for run-state.",
  },
  {
    page: "blog",
    path: "/blog",
    title: "Field notes — automation, AI agents & integration patterns | BYWC",
    desc: "Practical write-ups on workflow automation, AI agent design, healthcare and real estate integrations and build-versus-buy calls. Searchable and filterable.",
    scripts: ["blog.js"],
  },
  {
    page: "post",
    path: "/blog/post",
    title: "Field note | BYWC",
    desc: "A BYWC field note on automation architecture, AI agents and integration engineering.",
    scripts: ["article.js"],
  },
  {
    page: "contact",
    path: "/contact",
    title: "Reach out — book an automation audit | BYWC",
    desc: "Tell us what is repetitive, error-prone or manual. We map it, price it and tell you honestly whether automation pays.",
    scripts: ["contact.js"],
  },
  {
    page: "security",
    path: "/security",
    title: "Security & data handling — BYWC",
    desc: "How BYWC handles credentials, protected health information, admin access and client infrastructure: controls, posture and disclosure policy.",
  },
  {
    page: "privacy",
    path: "/privacy",
    title: "Privacy — no local storage, no trackers | BYWC",
    desc: "BYWC's browser data policy: no cookies, no local storage, no third-party trackers on this website, and what the admin portal stores.",
  },
  {
    page: "notfound",
    path: "/404",
    file: "404.html",
    title: "Page not found — BYWC",
    desc: "That route does not exist on bytewave.consultancy.",
    robots: "noindex",
  },
];

export const ROUTES = PAGES.map((p) => p.path).filter((p) => p !== "/");
