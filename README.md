# ByteWave Consultancy — site, content store and admin console

A static marketing site built from `src/`, served by a small Express server that also runs the
admin console, backed by a libSQL database (Turso in production, a local file in development).

- **No Docker.** Deploy with `npm start` on any Node host.
- **No third-party auth.** One admin account: email + password, then a six-digit code by email or
  from Google Authenticator.
- **No visitor tracking.** No cookies, no local storage, no analytics on the public site.

## Quick start

```bash
npm install
cp .env.example .env          # then fill in the values below
npm run secret                # generates SESSION_SECRET and OTP_PEPPER
npm run build                 # renders public/ from src/
npm start                     # http://localhost:8787
```

`npm run dev` restarts on change. `npm test` builds and runs every suite.

## Environment

| Variable | Required | What it does |
| --- | --- | --- |
| `SESSION_SECRET` | yes | 32+ characters. Signs session tokens. |
| `OTP_PEPPER` | yes | Extra secret mixed into one-time codes. |
| `ADMIN_EMAIL` | first boot | The admin address. |
| `ADMIN_PASSWORD` | first boot | 12+ characters. Hashed on first boot, then never read again. |
| `ADMIN_TOTP_SECRET` | no | Base32 authenticator secret. Generated if you leave it blank. |
| `SITE_ORIGIN` | yes | Public origin, e.g. `https://bytewave.consultancy`. Cookies and CSRF checks use it. |
| `TURSO_DATABASE_URL` | production | `libsql://…` from Turso. Falls back to a local file when empty. |
| `TURSO_AUTH_TOKEN` | production | Turso token for that database. |
| `SMTP_*`, `OTP_EMAIL_FROM` | for email codes | Any SMTP provider. Without it, codes only work through the authenticator. |
| `LEAD_NOTIFY` | no | Where enquiry notifications go. |
| `SESSION_IDLE_MINUTES` | no | Default `60`. |
| `OTP_SHOW_IN_LOGS` | no | `1` prints codes to the server log. Development only. |

`ADMIN_EMAIL` and `ADMIN_PASSWORD` are only used to seed the account the first time the server
starts. After that the hash lives in the database and the environment variables are ignored.

## Database

Create a free database at [turso.tech](https://turso.tech), then:

```bash
turso db create bywc
turso db show bywc --url        # → TURSO_DATABASE_URL
turso db tokens create bywc     # → TURSO_AUTH_TOKEN
```

Both go in `.env` (or your host's environment panel). Tables are created automatically on boot, and
any `public/content/*.json` files are imported once if the database is empty. A single instance
handles far more than 50k monthly visits: content reads are a handful of indexed rows, and the CDN
in front of the static pages absorbs the rest.

## Admin credentials

**First boot.** Set `ADMIN_EMAIL` and `ADMIN_PASSWORD`, start the server once. The password is
hashed with scrypt and stored; you can delete `ADMIN_PASSWORD` from the environment afterwards.

**Signing in.** Go to `/admin/`, enter the email and password, then the six-digit code that arrives
by email. If mail is slow or down, use the current code from Google Authenticator instead.

**Forgotten password — three ways, pick one:**

1. From the console: **Security → Change password**. Needs the current password.
2. From the server, with database access:
   ```bash
   npm run admin:creds -- password    # prompts for a new one
   npm run admin:creds -- email       # change the sign-in address
   npm run admin:creds -- totp        # issue a new authenticator secret
   npm run admin:creds -- show        # print the email, secret and otpauth link
   ```
3. Total reset — wipe the record and let the environment re-seed it:
   ```bash
   npm run admin:creds -- reset
   # then set ADMIN_EMAIL and ADMIN_PASSWORD and restart the server
   ```

**Enrolling Google Authenticator.** Security → Google Authenticator shows the base32 secret and an
`otpauth://` link. Add it to the app, then type the current code into the confirm box. Until you
confirm one code, the authenticator is not marked as enrolled — but it already works as a fallback
at the sign-in step.

**Session rules.**

- 60 idle minutes ends the session (`SESSION_IDLE_MINUTES`).
- 12 hours absolute, however active you are (`SESSION_ABSOLUTE_HOURS`).
- Opening **any** page of the public site ends the admin session immediately. This is enforced on
  the server, not in the browser, so it holds even with JavaScript disabled.
- Five wrong passwords locks the address for 15 minutes. Five wrong codes burns the attempt.

## Content

Everything editable lives in the database and is written through the console:

- **Field notes** — HTML body, sanitised on the way in against an allowlist of tags and attributes.
- **Reviews** — shown on `/testimonials/` and the home page.
- **FAQs** — shown on the home page and included in the machine files.
- **Site settings** — contact details and headline numbers.
- **Machine files** — `llms.txt` and `markdown.md`, rebuilt from live content.

### `llms.txt` and `markdown.md`

Both are generated at build time into `public/`, and served from the site root. In the console under
**Machine files** you can read them, save a manual override, or hit **Regenerate from content** to
drop the override and rebuild from the current notes, pages and FAQs. `npm run build` regenerates
them on every deploy.

## Tests

```bash
npm test
```

Covers the sanitiser, build output, the whole API surface, the sign-in flow (password, email code,
authenticator, replay, lockout, leave-on-navigate), layout, render and browser interaction suites.

## Deployment

Any host that runs `npm start` and keeps an environment panel works — Render, Fly.io, Railway,
Koyeb. Build command `npm run build`, start command `npm start`. No Dockerfile is needed or
included.

GitHub Pages still publishes the static site from `.github/workflows/deploy.yml`, but the console
needs the Node server on the same origin. Point your domain at the Node host and disable the Pages
workflow when you switch over.

## On "uninspectable" code

Worth being clear: **no website can stop a determined visitor from reading the HTML, CSS and
JavaScript it sends them.** That is how browsers work, and any tool that claims otherwise is
selling you a fantasy. What this codebase does instead:

- Every secret stays server-side. Nothing sensitive ships in a file a visitor can download.
- `/admin/` is `noindex, nofollow, noarchive` with its own restrictive CSP and no outbound requests.
- Content is fetched from our own origin, so there is no third-party script that could be swapped.
- Input is sanitised, cookies are `HttpOnly` + `SameSite=Strict`, writes need a CSRF token and a
  same-origin referrer.
- Queries go through parameterised libSQL calls — there is no string-built SQL to inject into.

Practical extras you can add outside the code: Cloudflare in front of the domain for bot and fake
traffic filtering, plus a Turnstile check on the contact form. Say the word and I will wire it.
