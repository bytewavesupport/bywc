# Deployment

One Oracle Cloud VM runs the Node app, Cloudflare sits in front, Turso holds the data.
No Docker, no second host, no split origin.

```
visitor → Cloudflare (proxy, TLS, bots) → Caddy on the VM (:443) → node :8787 → Turso
```

## 1. Database first (Turso)

Do this before the server so the app has somewhere to write on its first boot.

```bash
curl -sSfL https://get.tur.so/install.sh | bash
turso auth signup
turso db create bywc
turso db show bywc --url          # → libsql://bywc-xxxx.turso.io
turso db tokens create bywc       # → the auth token, shown once
```

Keep both values; they go in the env file in step 5.

## 2. The VM (Oracle Cloud)

**Console → Compute → Instances → Create instance.**

| Field | Value |
| --- | --- |
| Image | Canonical Ubuntu 24.04 |
| Shape | `VM.Standard.A1.Flex`, 2 OCPU / 12 GB |
| Boot volume | 47 GB (the minimum) |
| SSH keys | upload your public key |

If you get **"out of host capacity"**, try another availability domain, or pick
`VM.Standard.E2.1.Micro` (1 GB RAM) — that is still enough for this app. Note the public IP.

### Open the ports — both layers

**Cloud side:** VCN → Security Lists → Default → Add Ingress Rules.

| Source | Protocol | Port |
| --- | --- | --- |
| `0.0.0.0/0` | TCP | 80 |
| `0.0.0.0/0` | TCP | 443 |
| your IP | TCP | 22 |

**Server side.** Oracle's Ubuntu images ship with iptables rules that reject everything except
SSH. This is the step everyone forgets:

```bash
ssh ubuntu@<vm-ip>
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

## 3. Node 22 and the app

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git caddy

sudo useradd --system --create-home --shell /usr/sbin/nologin bywc
sudo git clone https://github.com/bytewavesupport/bywc.git /srv/bywc
sudo chown -R bywc:bywc /srv/bywc
cd /srv/bywc && sudo -u bywc npm ci --omit=dev
sudo -u bywc npm run build
```

`npm run build` renders `public/` and regenerates `llms.txt` and `markdown.md`. It must run on the
server, and again after every content-affecting update.

## 4. Where `.env` lives

Two different files, and this matters:

| Where | File | Used by |
| --- | --- | --- |
| Your laptop | `<repo>/.env` | `npm run dev` — gitignored, never committed |
| Production | `/etc/bywc/bywc.env` | systemd passes it in — mode `600`, owned by root |

The app reads `.env` from the repo root in development. In production we never create one; systemd
injects the variables, and dotenv leaves existing values alone.

```bash
sudo mkdir -p /etc/bywc
sudo tee /etc/bywc/bywc.env > /dev/null <<'EOF'
NODE_ENV=production
SITE_ORIGIN=https://yourdomain.com
PORT=8787

SESSION_SECRET=REPLACE_ME
OTP_PEPPER=REPLACE_ME

ADMIN_EMAIL=you@yourdomain.com
ADMIN_PASSWORD=REPLACE_ME

TURSO_DATABASE_URL=libsql://bywc-xxxx.turso.io
TURSO_AUTH_TOKEN=REPLACE_ME

SMTP_HOST=smtp.yourprovider.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=you@yourdomain.com
SMTP_PASS=REPLACE_ME
OTP_EMAIL_FROM=BYWC Admin <no-reply@yourdomain.com>
LEAD_NOTIFY=you@yourdomain.com

SESSION_IDLE_MINUTES=60
SESSION_ABSOLUTE_HOURS=12
EOF
sudo chmod 600 /etc/bywc/bywc.env
sudo chown root:root /etc/bywc/bywc.env
```

Generate the two secrets on the server — run the command twice:

```bash
npm run secret        # paste into SESSION_SECRET
npm run secret        # paste into OTP_PEPPER
```

`ADMIN_PASSWORD` must be 12+ characters. It is hashed into the database on the first boot and
ignored after that, so you can delete the line afterwards. Leave `ADMIN_TOTP_SECRET` blank — a
secret is generated for you and shown in the console under **Security**.

## 5. Run it as a service

```bash
sudo tee /etc/systemd/system/bywc.service > /dev/null <<'EOF'
[Unit]
Description=BYWC site and admin console
After=network.target

[Service]
Type=simple
User=bywc
WorkingDirectory=/srv/bywc
EnvironmentFile=/etc/bywc/bywc.env
ExecStart=/usr/bin/node server/index.js
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now bywc
sudo journalctl -u bywc -f        # watch the first boot
```

You want to see `listening on :8787`, `database turso`, and `bootstrap admin credentials created`.

```bash
curl -s localhost:8787/api/health
```

## 6. Caddy in front

Replace the Caddyfile. The `www` block redirects rather than serving, so the site stays on one
origin — the session cookie and CSRF check depend on that.

```bash
sudo tee /etc/caddy/Caddyfile > /dev/null <<'EOF'
yourdomain.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8787
}

www.yourdomain.com {
    redir https://yourdomain.com{uri} permanent
}
EOF

sudo systemctl reload caddy
```

At this point point DNS straight at the VM (grey cloud) so Caddy can issue a Let's Encrypt
certificate. Check `https://yourdomain.com` loads before moving on.

## 7. Custom domain and Cloudflare

**Registrar → nameservers.** Add the domain to Cloudflare, then replace your registrar's
nameservers with the two Cloudflare gives you. Wait for "Active" in the dashboard.

**DNS records** (both proxied — orange cloud):

| Type | Name | Content |
| --- | --- | --- |
| A | `@` | `<vm-ip>` |
| CNAME | `www` | `yourdomain.com` |

**SSL/TLS → Overview → Full (strict).** The certificate Caddy already installed on the origin is
what Cloudflare validates against.

**Then turn on:**

- SSL/TLS → Edge Certificates → **Always Use HTTPS**
- Security → Bots → **Bot Fight Mode** — the fake-traffic filter you asked for
- Speed → Optimization → **Brotli**
- Caching → **Standard**

Nothing else needs changing. `app.set("trust proxy", 1)` is already in the code, so visitor IPs and
the login rate limits see real addresses through the proxy.

If you ever want Turnstile on the contact form, it needs a small code change — ask and I will wire
it.

## 8. First sign-in

1. Open `https://yourdomain.com/admin/`
2. Email + the `ADMIN_PASSWORD` you set
3. The six-digit code arrives by email — or use Google Authenticator if mail is slow
4. **Security → Google Authenticator**: add the secret to the app, confirm one code
5. **Security → Change password** to something you have not written in a file

Then delete `ADMIN_PASSWORD` from `/etc/bywc/bywc.env` and `sudo systemctl restart bywc`.

## 9. Turn off GitHub Pages

The VM now serves everything. In the repo, delete or disable
`.github/workflows/deploy.yml`, otherwise every push redeploys a static copy to Pages that has no
working `/admin`.

## Updating the site

```bash
cd /srv/bywc
sudo -u bywc git pull
sudo -u bywc npm ci --omit=dev
sudo -u bywc npm run build
sudo systemctl restart bywc
```

## Backups

All content, enquiries and credentials live in Turso, so the VM is disposable — a rebuild is
`git clone` plus this file. Back up the database on a schedule:

```bash
turso db dump bywc > /root/bywc-$(date +%F).sql
```

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| Site unreachable, `curl localhost:8787` works | iptables, or the VCN security list — check both |
| Cloudflare 522 | Caddy is down or not listening on 443 |
| Cloudflare 526 | SSL mode is Full (strict) but the origin cert is missing — reissue with Caddy |
| `refusing to start: SESSION_SECRET must be…` | env file not loaded, or the value is under 32 characters |
| Codes never arrive | `SMTP_*` wrong — check `journalctl -u bywc`, or sign in with the authenticator |
| Console says "not connected" | the API is not on the same origin — check `SITE_ORIGIN` matches the browser's address bar exactly |
| Instance stopped by Oracle | the Always Free idle policy — restart it, and consider a 2 OCPU / 12 GB resize |

## Cost

Everything here is free: Oracle Always Free compute, Cloudflare's free plan, Turso's free tier.
The only thing that can cost money is exceeding Turso's free limits, which this site will not come
close to.
