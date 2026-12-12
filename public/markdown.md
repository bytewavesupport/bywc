# ByteWave Consultancy

Automation engineering for operations-critical work — AI agents, integrations, workflow systems and platform builds.

## Site map

- [ByteWave Consultancy](https://bytewave.consultancy/) — BYWC designs, builds and supports production automation: AI agents, system integrations and workflow engineering for healthcare, real estate, logistics and fintech teams.
- [Automation & development services](https://bytewave.consultancy/services/) — Discovery through run-state support: workflow automation, AI agents, system integration, platform development, data pipelines and security reviews.
- [Industry solutions](https://bytewave.consultancy/solutions/) — Reference automations and compliance-aware architecture for six operating environments, from patient intake to listing syndication.
- [Selected work](https://bytewave.consultancy/work/) — Case studies with measured outcomes: hours returned, error rates, cycle times and payback periods from live BYWC deployments.
- [Engagement models & pricing](https://bytewave.consultancy/pricing/) — Three ways to work with BYWC: Automation Audit, Platform Build and Fractional Automation Partner. Fixed scope, named deliverables, transparent ownership.
- [What clients say](https://bytewave.consultancy/testimonials/) — Feedback from operations, clinical, property and engineering leaders running BYWC automations in production.
- [About BYWC](https://bytewave.consultancy/about/) — ByteWave Consultancy: engineers and automation specialists who ship into production and stay for run-state.
- [Field notes](https://bytewave.consultancy/blog/) — Practical write-ups on workflow automation, AI agent design, healthcare and real estate integrations and build-versus-buy calls. Searchable and filterable.
- [Reach out](https://bytewave.consultancy/contact/) — Tell us what is repetitive, error-prone or manual. We map it, price it and tell you honestly whether automation pays.
- [Security & data handling](https://bytewave.consultancy/security/) — How BYWC handles credentials, protected health information, admin access and client infrastructure: controls, posture and disclosure policy.
- [Privacy](https://bytewave.consultancy/privacy/) — BYWC's browser data policy: no cookies, no local storage, no third-party trackers on this website, and what the admin portal stores.

## Contact

- General: hello@bytewave.consultancy
- Phone: +1 (415) 555-0147
- Hours: Mon–Fri, 08:00–18:00 (client timezone agreed on engagement)
- Office: Toronto
- Office: Berlin
- Office: Singapore
- Office: Remote-first

## Field notes

### The two-week automation audit that decides what we actually build

Before a single workflow gets built we spend two weeks shadowing the people doing the work. Here is the exact checklist, and the five questions that decide whether a process should be automated at all.

Topic: method · 2026-11-24 · 8 min read · [Read the note](https://bytewave.consultancy/blog/automation-audit-checklist/)

Why the audit comes first Most failed automation projects are not failed builds — they are successful builds of the wrong process. By the time a client describes a workflow to us it has already been described to three managers, and each of them has smoothed over the awkward part. The awkward part is where the money is. Ask who does the task when the usual person is on leave. Ask what happens when the data is wrong — the exception path is the real process. Count the touches, not the minutes: eleven handoffs hide more risk than four hours of work. Watch one real execution end to end before writing any diagram. Mapping the systems a process actually touches Every audit produces a system map: each tool, the direction data moves, who holds credentials, and which hops are manual exports. Manual CSV hops are the single most reliable signal of automation value — they are unlogged, unvalidated and owned by whoever learned to do them first. Identify the system of record for each field, not each screen. Mark every export-by-email, copy-paste and shared-drive file as a failure point. Check whether each vendor supports webhooks, API, SFTP or only a portal. Note where a human is adding judgement — those steps stay human, with better inputs. Ranking by payback, not by elegance We score each candidate on volume, error cost, compliance exposure, integration difficulty and time-to-first-value. A workflow that removes 200 hours a year of the highest-paid person's time usually beats one that removes 900 hours of well-documented clerical work, because the former changes decisions and the latter only changes staffing. Volume x minutes saved x loaded rate = the generous number. Error cost x error frequency = the number nobody wants to write down. Compliance exposure is multiplied, not added — evidence generation has its own value. Anything needing more than three vendor change requests waits its turn. What you receive at the end A ranked backlog with effort, risk and payback per item, plus the system map and one recommended first slice. It is yours to keep and to hand to whoever builds it — including a competitor. Two of our last eleven audits ended with clients deciding to build in-house, and three of those eleven clients came back six months later anyway.

### Designing an AI agent that knows when to stop

Confidence thresholds, escalation paths and the audit record: the four guards we put on every document-reading agent before it touches production data.

Topic: ai-agents · 2026-11-09 · 11 min read · [Read the note](https://bytewave.consultancy/blog/ai-agent-that-knows-when-to-stop/)

Autonomy is a dial, not a switch The interesting engineering question is never can the model do this — it usually can, at 94%. The question is what you do with the other 6%, and whether the 6% looks like the 94%. In clinical intake the failures are silently plausible: a medication list that reads correctly and is missing an item. Set an explicit auto-accept threshold per field, not per document. Treat missing data differently from contradictory data. Route low-confidence output to the person who would have caught it manually. Measure the disagreement rate between model and staff as your primary quality signal. The four guards Every deployed agent gets the same skeleton: a schema it must satisfy, a tool allow-list it cannot exceed, a human queue it can escalate into, and a record that survives deletion requests. Guardrails that live only in a prompt are suggestions. Schema validation with typed fields, enum constraints, and unit checks. Tool allow-list scoped per tenant — the agent can read the EHR sandbox, not prod. Escalation with context attached, so review takes seconds rather than a re-read. Append-only audit record of inputs, outputs, decision and reviewer. Evals before go-live, drift after We build the evaluation set with client staff from their own historical cases — 80 to 200 examples weighted toward the messy tail. It runs on every prompt and model change, and then weekly in production against sampled human reviews. When the disagreement rate climbs, the model changed or your data did; either way you want to know that week. Freeze a golden set, with disputed cases re-labelled by two reviewers. Track per-field accuracy, not a single aggregate score. Version prompts and models in the workflow definition, never in the code. Alert on review-queue growth, which is drift with a lag of one day. What an agent actually costs In our last fourteen builds the median document cost between 4 and 19 cents of model spend, and the human review of the flagged 8 to 22% took 40 to 90 seconds. That arithmetic is why document AI pays back in months while customer-facing chatbot projects often do not.

### FHIR without the $600k integration project

Healthcare integration budgets are frightening mostly because they are scoped around screens instead of resources. A pragmatic route from fax-era referral intake to a real FHIR pipeline.

Topic: healthcare · 2026-10-28 · 10 min read · [Read the note](https://bytewave.consultancy/blog/fhir-without-a-600k-project/)

Start from the artefact, not the standard Clinics do not have a FHIR problem; they have a 14-page PDF problem. Map the document to resources — Patient, Encounter, Condition, MedicationRequest — and let the standard shape the pipeline rather than the reverse. Most referral letters map cleanly to five resource types. Extract to an intermediate structured form first, then map to resources. Keep the original document reference in every resource, always. Never write to an EHR without an identifier resolution step and a fallback. Treat unmatched patients as an exception queue, not an error. The part everyone underestimates: access OAuth2 with SMART on FHIR is well specified and badly deployed. Decide early whether you are a system-level app or a user-context app, because that choice determines your audit trail, your consent story and your weekend. System-level for overnight batch syncs, user-context for clinician-facing tools. Short-lived tokens, rotated automatically, scoped to the resources you touch. Every write recorded with actor, purpose and source document. A break-glass path a coordinator can use when the integration is down. Ship one resource type end to end The first production slice should be one resource type, one document source and one destination clinic. It proves identifier resolution, mapping, retries and the review queue cheaply. Everything after that is more of the same — which is exactly what you want the second month to be. One resource type, one site, real data, monitored. Add sites as configuration, never as forked code. Backfill historical documents only after the live path is stable. What it costs in practice Our four smallest successful EHR integrations were nine to fourteen weeks with a self-hosted n8n layer and a document-AI service, replacing an integration budget quoted at seven figures by a incumbent vendor. The saving came from refusing to build a UI and from scope discipline on day one.

### Speed to lead is an automation problem wearing a sales costume

Property portals bury leads under the same inbox as maintenance requests. What ninety seconds of automated response actually does to conversion, and the compliance you must not skip.

Topic: real-estate · 2026-10-14 · 7 min read · [Read the note](https://bytewave.consultancy/blog/real-estate-speed-to-lead/)

What the numbers did on four portfolios Across three brokerages and one proptech client, median first-touch dropped from 4.2 hours to 88 seconds. Qualified-response rate rose 2.4x, and — the part nobody predicted — complaints about unresponsive agents fell by more than half, because the follow-up sequence became deterministic rather than remembered. Response under two minutes is the whole game for appraisals and listings. Automated acknowledgement is not contact: routing plus personalisation is. Off-hours leads were the largest untapped group in every portfolio. The four-step pipeline Ingest from portal and website with normalised fields; enrich against the source of truth; score against portfolio fit and history; assign with an SLA clock that escalates. If any of these steps is tribal knowledge, document it as a rule set before you code it. De-duplicate on phone and email with fuzzy matching, before anything else. Enrichment from the CRM you already pay for, not a new data vendor. Scoring rules owned by the head of sales, versioned in git. Assignment with visible SLA timers and a named escalation path. Where automation meets regulation Advertising disclosure, fair-housing language, consent-to-contact and data residency all touch the same pipeline. We treat them as tests in the workflow, not policies in a Binder: every outbound message carries required disclosures generated at send time, and suppression lists are checked inside the same transaction that creates the task. Consent state checked at every send, with a hard suppression gate. Generated disclosures instead of templated disclaimers people delete. Fair-housing language screening on agent-authored text, with review, not auto-block. Full message history retained per jurisdiction retention rules.

### Build, buy, or glue: a decision that stops being a debate

We use the same four questions on every platform choice, and clients disagree with us about once a quarter. Here is the sheet.

Topic: architecture · 2026-09-30 · 6 min read · [Read the note](https://bytewave.consultancy/blog/build-buy-or-glue/)

Question one: is this process a competitive advantage? If competitors would pay to have what you have, buy the commodity and build the difference. Billing, scheduling, notifications and reporting are commodities in almost every industry. Your particular approval logic, your pricing rules and your exceptions are not. Question two: who owns the failure at 2am? A vendor product is only operationally cheaper if its failure mode is somebody else's pager. Self-hosted automation is an operational commitment you should only accept when the workflow is core, the data is sensitive, or the licence maths stops working. Count the workflows that would break, not the servers you would run. Ask what the vendor's SLA excludes — usually everything meaningful. SaaS for the long tail, self-hosted for the spine. Question three: what is the exit cost? No-code is an excellent build tool and a terrible data format. We allow it freely, and require three things: the workflow definition is exportable, the data lives in your database, and the credentials are yours. Any glue that cannot satisfy those three becomes code. Exportable definitions, in version control, reviewed like code. State in your Postgres, never in a vendor's hidden store. Credentials in your vault with rotation you control. Question four: does the next automation get cheaper? The real measure of an architecture is not the first workflow, it is the tenth. If a new integration takes longer than the last one, you have accumulated walls rather than capability — that is when we refactor the shared layer.

### Credential hygiene for people who automate other people's systems

Automations outlive the employees who created them. Six controls that keep API keys, EHR service accounts and portal logins from becoming a liability.

Topic: security · 2026-09-17 · 9 min read · [Read the note](https://bytewave.consultancy/blog/credential-hygiene-for-automations/)

Rotation you can actually schedule Every credential in a client environment gets a named owner, an expiry date and a rotation runbook before it goes to production. In practice, most integrations run on service accounts created by someone who left — and the only rotation policy that works is one enforced by a calendar that a workflow reads. Expiry stored as data, alerted 30/14/3 days out. Dual keys per integration so rotation never causes downtime. Automatic revocation of accounts unused for 90 days. Least privilege is a default, not a review Automation credentials are usually over-scoped because the vendor's docs say 'admin'. We request the narrowest scope that passes the smoke test, and keep a written note of every permission we could not avoid taking, which becomes the audit answer later. Separate identity per environment, never per human convenience. Read-only wherever a write genuinely is not needed. Documented justification for any elevated grant. Where secrets live, and where they never do Secrets live in the client's vault. Not our laptops, not a shared spreadsheet, not our n8n instance as a permanent store. A workflow pulls short-lived credentials at execution time, and anything that cannot do that is flagged during the audit as technical debt with a date. No secrets in workflow JSON exported to git or support tickets. Redaction at log layer, not in the UI. Client-side encryption for PHI at rest in transit-adjacent stores. The handover test Before any project closes we run the test we would hate: revoke BYWC's access, confirm the client's automations keep running, and verify they can rotate every credential without us. If a client cannot fire us cleanly, we have not delivered — we have created dependency.

### Maintenance triage and freight exceptions are the same problem

Different vocabulary, identical shape: an unstructured report arrives, something must be decided, and someone must chase the result. One pattern, two industries.

Topic: architecture · 2026-08-27 · 7 min read · [Read the note](https://bytewave.consultancy/blog/maintenance-triage-logistics-exceptions/)

The shape of an exception Both workflows start with text from a non-user — a tenant describing a leaking ceiling, a driver reporting a damaged pallet — and end with a accountable person, a timer and a closed record. Everything between is classification, routing and status, and it is the same engineering in both cases. Normalise the incoming channel into one queue, always. Classify once, with confidence; re-ask rather than guess. Bind an owner and an SLA the moment the item is created. Close the loop with the reporter automatically, in their channel. What we reused between the two builds Sixty-eight per cent of the platform: queue model, classifier harness, SLA scheduler, notification layer, reporting and the reviewer UI. What differed was the taxonomy, the vendor integrations and the compliance text — roughly 8 weeks became 3. Metrics that make the case for the next one Time-to-triage, first-pass resolution, reopen rate and the distribution of exceptions by cause. The last of these is the one that gets the next round funded, because it shows the upstream defect rather than the downstream cost. Reopen rate is your classifier's reputation. Track who the exceptions land on, not just how many. Cause distribution turns a ops story into a supplier or design story.

### Four reasons automations stall in pilot, and the fix for each

The demo worked. The rollout did not. What actually blocks a workflow from going live, ordered by how often we meet it.

Topic: method · 2026-08-05 · 6 min read · [Read the note](https://bytewave.consultancy/blog/what-stops-a-workflow-from-shipping/)

In order of frequency Ownership comes first — a workflow with no named owner when it misbehaves will be quietly switched off. Then the exception path, then data quality, then the vendor. Political resistance is real but rarer than people think; most staff are delighted to lose re-keying once they trust the record. No owner: agree a named person and a response time before go-live. Exceptions unhandled: the pilot must include the ugly 10%. Dirty data: quarantine and report rather than clean silently. Vendor limits: rate and schema change tests run weekly, in production. How we de-risk the go-live Nothing writes unsupervised on day one. The first fortnight produces drafts and tasks for humans to accept, which gives us both a training signal for the classifier and evidence for the sceptical manager. Auto-write is turned on per field, once the disagreement rate is below the agreed line. Shadow mode first, with side-by-side comparison reports. Per-field enablement instead of a single switch. Immediate rollback: the manual process stays documented until the data says otherwise.

## Frequently asked questions

**What does the two-week Automation Audit actually give us?**

A ranked backlog. We map the process as it really runs — not as the SOP describes it — and hand back every candidate with effort, risk and payback on the same line. It starts at $6,400 and needs roughly four hours of your team's time across the fortnight. You own the document whether or not you continue with us.

**Who builds it, and who owns the code afterwards?**

A named engineer on our side builds it alongside one decision-maker on yours. Scope is fixed before work starts, and everything we write — workflows, infrastructure definitions, runbooks — is handed to you. There is no proprietary runtime you have to keep paying for.

**How quickly can work start?**

Usually within a week or two of a signed scope. The audit runs first and takes two weeks; build work begins the week after the audit lands, because the backlog it produces is the build plan.

**What happens after launch — do you disappear?**

No. Every engagement includes run-state support, and the Fractional Automation Partner model exists for teams that want an engineer on call rather than a project. You get alerting, a runbook and a named person before anything goes live.

**How do you handle credentials and sensitive data?**

Secrets live in a managed secret store, never in code, spreadsheets or chat. Access is least-privilege and audited, production data stays in your tenancy wherever the platform allows it, and we run a security review early rather than at the end. Our security page lists the controls in detail.

**Will you put an AI agent in a process that must not fail?**

Only where it earns its place. Agents are good at reading messy input and choosing a next step; they are bad at being the only thing standing between you and a compliance breach. We keep the deterministic parts deterministic, put a human approval step on anything irreversible, and tell you plainly when the honest answer is a rules engine rather than a model.

**Do you work with our existing stack, or do we have to replatform?**

We work with what you run: AWS, Azure, GCP or Hetzner, Terraform, GitHub Actions, Grafana, Sentry, plus whatever SaaS sits in the middle. If a replatform is genuinely the cheaper path we will say so and give you a strangler-fig plan — but that is a recommendation, not a precondition.

**Why not just buy an off-the-shelf automation tool?**

Sometimes you should, and we will tell you so. Build-versus-buy turns on how specific the process is to you. If your workflow is the reason customers choose you, a generic tool will fight you forever. If it is commodity work, buying is usually right and we will point you at it.

**Does this website track me?**

No. There are no cookies, no local storage, no third-party analytics and no ad pixels on the public site. Content is fetched from our own server and nothing is cached on your device. The privacy page explains exactly what the admin portal stores, which is a single session cookie for the person signing in.

---

Generated 2026-12-12 from live site content.

