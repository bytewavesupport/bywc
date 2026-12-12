# Deployment

Everything below happens in a browser or on the server. Your laptop is never involved — no local
clone, no local `.env`, no local build. The server pulls straight from GitHub.

```
GitHub → Oracle VM (git pull, build, node :8787) → Caddy :443 → Cloudflare → visitor
```

## 1. Database — Turso, in the browser

Open [app.turso.tech](https://app.turso.tech), sign in with GitHub.

1. **Create database** → name `bywc` → pick the region closest to your Oracle region.
2. Open it → copy the **Database URL** (`libsql://bywc-xxxx.turso.io`).
3. **Tokens** → **Create token** → copy it. It is shown once.

Keep both. They go into the env file in step 8. Nothing is installed anywhere.

## 2. SSH key — generated inside Oracle's Cloud Shell

Open the Oracle Cloud console, then the **Cloud Shell** icon (`>_`) in the top bar. It is a bash
prompt in your browser with 5 GB of persistent storage, so the private key never touches your
machine.

```bash
ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519 -C "bywc"
cat ~/.ssh/id_ed25519.pub
```

Copy that one line. It goes into the instance in the next step.

## 3. The VM

**Compute → Instances → Create instance.**

| Field | Value |
| --- | --- |
| Image | Canonical Ubuntu 24.04 |
| Shape | `VM.Standard.A1.Flex`, 2 OCPU / 12 GB |
| Boot volume | 47 GB |
| SSH keys | **Paste public keys** → paste the line from step 2 |

If you get **"out of host capacity"**, pick another availability domain, or use
`VM.Standard.E2.1.Micro`. Note the public IP.

### Open the ports — both layers

**Console:** VCN → Security Lists → Default → Add Ingress Rules: TCP **80** and **443** from
`0.0.0.0/0`, TCP **22** from `0.0.0.0/0` (Cloud Shell's egress address is not fixed).

**Server.** Oracle's Ubuntu images reject everything but SSH. This is the step people miss:

```bash
ssh ubuntu@<vm-ip>
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

## 4. Node, Caddy and a service account

Still inside the Cloud Shell session, on the VM:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git caddy

sudo useradd --system --create-home --shell /usr/sbin/nologin bywc
sudo mkdir -p /srv/bywc && sudo chown bywc:bywc /srv/bywc
```

## 5. Give the server read access to the repo

**If the repo is public**, skip to step 6 and clone over HTTPS.

**If it is private**, create a deploy key on the server — read-only, no password, scoped to this
one repository:

```bash
sudo -u bywc mkdir -p /home/bywc/.ssh && sudo chmod 700 /home/bywc/.ssh
sudo -u bywc ssh-keygen -t ed25519 -N "" -f /home/bywc/.ssh/id_ed25519 -C "bywc-server"
sudo cat /home/bywc/.ssh/id_ed25519.pub
```

Copy that output, then in the browser: **GitHub → the repo → Settings → Deploy keys → Add deploy
key**, paste it, leave "Allow write access" unticked.

Then record GitHub's host key so `git` trusts it:

```bash
sudo -u bywc ssh -o StrictHostKeyChecking=accept-new -T git@github.com || true
```

## 6. Clone and build

```bash
# private repo
sudo -u bywc git clone git@github.com:bytewavesupport/bywc.git /srv/bywc

# public repo instead
sudo -u bywc git clone https://github.com/bytewavesupport/bywc.git /srv/bywc

cd /srv/bywc
sudo -u bywc npm ci --omit=dev
sudo -u bywc npm run build
```

`npm run build` renders `public/` and regenerates `llms.txt` and `markdown.md`. It runs on the
server, and again after every update.

## 7. Where `.env` lives

**Only on the server.** There is no `.env` in the repo and none on your machine. The file is
`/etc/bywc/bywc.env`, mode `600`, owned by root, injected by systemd.

In development a `.env` at the repo root is read instead — irrelevant here, and gitignored.

## 8. The env file

Generate the two secrets first, on the server:

```bash
cd /srv/bywc
npm run secret     # prints 64 hex characters → SESSION_SECRET
npm run secret     # run again            → OTP_PEPPER
```

Then create the file:

```bash
sudo mkdir -p /etc/bywc
sudo tee /etc/bywc/bywc.env > /dev/null <<'EOF'
NODE_ENV=production
SITE_ORIGIN=https://yourdomain.com
PORT=8787

SESSION_SECRET=PASTE_FROM_ABOVE
OTP_PEPPER=PASTE_FROM_ABOVE

ADMIN_EMAIL=you@yourdomain.com
ADMIN_PASSWORD=CHANGE_ME_12_PLUS_CHARACTERS

TURSO_DATABASE_URL=libsql://bywc-xxxx.turso.io
TURSO_AUTH_TOKEN=PASTE_FROM_STEP_1

SMTP_HOST=smtp.yourprovider.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=you@yourdomain.com
SMTP_PASS=PASTE_ME
OTP_EMAIL_FROM=BYWC Admin <no-reply@yourdomain.com>
LEAD_NOTIFY=you@yourdomain.com

SESSION_IDLE_MINUTES=60
SESSION_ABSOLUTE_HOURS=12
EOF

sudo chmod 600 /etc/bywc/bywc.env
sudo chown root:root /etc/bywc/bywc.env
```

`ADMIN_PASSWORD` is hashed into Turso on the first boot and ignored afterwards — delete the line
once you have signed in. Leave `ADMIN_TOTP_SECRET` out; one is generated and shown in the console.

## 9. Run it as a service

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
sudo journalctl -u bywc -f
```

Expect `listening on :8787`, `database turso`, `bootstrap admin credentials created`. Then:

```bash
curl -s localhost:8787/api/health
```

## 10. Caddy in front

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

`www` redirects rather than serves, because the session cookie and CSRF check need one origin.

## 11. Custom domain and Cloudflare

All in the browser.

1. **Cloudflare → Add a site** → your domain → Free plan.
2. It shows two nameservers. Replace your registrar's nameservers with them. Wait for **Active**.
3. **DNS → Records:**

   | Type | Name | Content | Proxy |
   | --- | --- | --- | --- |
   | A | `@` | `<vm-ip>` | Proxied |
   | CNAME | `www` | `yourdomain.com` | Proxied |

4. **SSL/TLS → Overview → Full (strict).**
5. **SSL/TLS → Edge Certificates → Always Use HTTPS: on.**
6. **Security → Bots → Bot Fight Mode: on.**
7. **Speed → Optimization → Brotli: on.**

Let Caddy issue its certificate before you flip the proxy on — set the A record to DNS-only, confirm
`https://yourdomain.com` loads, then switch it to Proxied.

`app.set("trust proxy", 1)` is already in the code, so rate limits see real visitor IPs.

## 12. First sign-in

1. `https://yourdomain.com/admin/`
2. Email + `ADMIN_PASSWORD`
3. Six-digit code by email, or Google Authenticator if mail is slow
4. **Security → Google Authenticator** — add the secret, confirm one code
5. **Security → Change password**

Then delete the `ADMIN_PASSWORD` line and `sudo systemctl restart bywc`.

## 13. Disable GitHub Pages

In the browser: **GitHub → the repo → Actions**, disable the `deploy` workflow, or delete
`.github/workflows/deploy.yml`. Otherwise every push publishes a static copy with no working
`/admin`.

## 14. Updates, with no laptop

Manual, on the server:

```bash
cd /srv/bywc
sudo -u bywc git pull --ff-only
sudo -u bywc npm ci --omit=dev
sudo -u bywc npm run build
sudo systemctl restart bywc
```

Or let the server pull on its own:

```bash
sudo tee /usr/local/bin/bywc-deploy.sh > /dev/null <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
cd /srv/bywc
sudo -u bywc git pull --ff-only
sudo -u bywc npm ci --omit=dev
sudo -u bywc npm run build
systemctl restart bywc
EOF
sudo chmod +x /usr/local/bin/bywc-deploy.sh

sudo tee /etc/systemd/system/bywc-deploy.service > /dev/null <<'EOF'
[Unit]
Description=BYWC deploy from GitHub

[Service]
Type=oneshot
ExecStart=/usr/local/bin/bywc-deploy.sh
EOF

sudo tee /etc/systemd/system/bywc-deploy.timer > /dev/null <<'EOF'
[Unit]
Description=Pull BYWC from GitHub every five minutes

[Timer]
OnBootSec=5min
OnUnitActiveSec=5min
Unit=bywc-deploy.service

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now bywc-deploy.timer
```

Push to `main` and the site is live within five minutes.

## 15. Backups

Everything — content, enquiries, credentials — lives in Turso, so the VM is disposable.

```bash
turso db dump bywc > /root/bywc-$(date +%F).sql
```

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `localhost:8787` works, the site does not | iptables, or the VCN security list — check both |
| Cloudflare 522 | Caddy is down or not on 443 |
| Cloudflare 526 | SSL mode is Full (strict) but the origin cert is missing — reissue with Caddy |
| `refusing to start: SESSION_SECRET must be…` | env file not loaded, or under 32 characters |
| Codes never arrive | wrong `SMTP_*` — check `journalctl -u bywc`, or use the authenticator |
| Console says "not connected" | `SITE_ORIGIN` does not match the address bar exactly |
| `Permission denied (publickey)` | the key in step 2 was not the one pasted at instance creation |
| Instance stopped by Oracle | the Always Free idle policy — start it, or resize to 2 OCPU / 12 GB |

## Cost

Oracle Always Free compute, Cloudflare's free plan, Turso's free tier. The only billable risk is
exceeding Turso's free limits, which this site will not approach.
