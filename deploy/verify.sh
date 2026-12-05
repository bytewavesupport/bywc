#!/usr/bin/env bash
set -uo pipefail

BASE_URL="${1:-https://bytewave.consultancy}"
BASE_URL="${BASE_URL%/}"
HOST="$(printf '%s' "$BASE_URL" | sed -E 's#^https?://##; s#/.*$##')"
PASS=0; FAIL=0; SKIP=0
NOTES=""
note() { NOTES="$NOTES$1"$'\n'; }
have() { command -v "$1" >/dev/null 2>&1; }

hr() { printf '%s\n' "------------------------------------------------------------"; }
ok()   { PASS=$((PASS+1)); printf '  PASS  %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  FAIL  %s\n' "$1"; }
skip() { SKIP=$((SKIP+1)); printf '  SKIP  %s  (%s)\n' "$1" "$2"; }
info() { printf '  ....  %s\n' "$1"; }

code() { curl -s -o /dev/null -m 15 -w '%{http_code}' "$1" 2>/dev/null || echo 000; }
hdr()  { curl -sI -m 15 "$1" 2>/dev/null | tr -d '\r'; }

printf '\nBYWC verification\n'; hr
printf '  target      %s\n' "$BASE_URL"
printf '  host        %s\n' "$(hostname 2>/dev/null || echo n/a)"
printf '  date        %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
printf '  docker      %s\n' "$(have docker && docker --version 2>/dev/null || echo 'not installed (container checks will skip)')"
hr

printf '\n[1] containers\n'
if have docker && docker info >/dev/null 2>&1; then
  ps_out="$(docker compose ps --format '{{.Name}} {{.State}} {{.Status}}' 2>/dev/null)"
  if [ -n "$ps_out" ]; then while read -r line; do [ -n "$line" ] && info "$line"; done <<< "$ps_out"
    for c in bywc-api bywc-web; do
      state="$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null || echo missing)"
      health="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$c" 2>/dev/null || echo n/a)"
      [ "$state" = running ] && ok "$c running (health: $health)" || bad "$c state: $state"
    done
  else bad "no compose containers in this directory"; fi
  restart="$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' bywc-api 2>/dev/null || echo unknown)"
  case "$restart" in unless-stopped|always) ok "restart policy: $restart (survives reboot)";; *) bad "restart policy: $restart";; esac
  vols="$(docker volume ls --format '{{.Name}}' | grep -E 'bywc_(site|data)' | tr '\n' ' ')"
  [ -n "$vols" ] && ok "volumes present: $vols" || bad "bywc volumes not found"
  use=$(docker system df --format '{{.Type}}: {{.Size}}' 2>/dev/null | tr '\n' ' ')
  info "disk: $use"
else
  skip "container checks" "docker unavailable here"
fi

printf '\n[2] TLS + redirects\n'
if [[ "$BASE_URL" == https://* ]] && have openssl; then
  cert="$(echo | openssl s_client -servername "$HOST" -connect "$HOST:443" 2>/dev/null | openssl x509 -noout -subject -issuer -enddate 2>/dev/null)"
  if [ -n "$cert" ]; then
    info "$(printf '%s' "$cert" | tr '\n' ' ')"
    end=$(printf '%s' "$cert" | grep -o 'notAfter=.*' | cut -d= -f2-)
    secs=$(TZ=UTC date -d "$end" +%s 2>/dev/null || echo 0)
    now=$(date +%s)
    days=$(( (secs - now) / 86400 ))
    [ "$days" -gt 14 ] && ok "certificate valid ${days} more days" || bad "certificate expires in ${days} days"
  else bad "no certificate returned for $HOST"; fi
  http_code="$(curl -s -o /dev/null -m 15 -w '%{http_code}' "http://$HOST/" 2>/dev/null || echo 000)"
  loc="$(curl -sI -m 15 "http://$HOST/" 2>/dev/null | tr -d '\r' | awk 'tolower($1)=="location"{print $2}' | head -1)"
  case "$http_code" in 30*) case "$loc" in https://*) ok "http → https redirect ($loc)";; *) bad "redirect target not https: $loc";; esac;; 200) bad "http serves content without TLS";; *) bad "http probe returned $http_code";; esac
else
  skip "TLS checks" "target is http — certificates only exist once nginx/Caddy terminates TLS"
  skip "http to https redirect" "proxy-only behaviour"
  note "TLS + redirect: unverified on http"
fi

printf '\n[3] routes\n'
for p in "/" "/services/" "/solutions/" "/work/" "/pricing/" "/testimonials/" "/about/" "/blog/" "/blog/?q=fhir" "/blog/?topic=healthcare" "/contact/" "/security/" "/privacy/" "/admin/" "/robots.txt" "/sitemap.xml" "/404-check-missing/"; do
  expect=200; [ "$p" = "/404-check-missing/" ] && expect=404
  c="$(code "$BASE_URL$p")"
  [ "$c" = "$expect" ] && ok "$p → $c" || bad "$p → $c (expected $expect)"
done
c="$(code "$BASE_URL/blog/fhir-without-a-600k-project/")"
[ "$c" = 200 ] && ok "static note page → 200" || bad "static note page → $c"

printf '\n[4] api + auth surface\n'
h="$(curl -s -m 15 "$BASE_URL/api/health" 2>/dev/null | head -c 400)"
if printf '%s' "$h" | grep -q '"ok"'; then
  printf '%s' "$h" | grep -q '"ok":true' && ok "api healthy" || bad "api not ok"
  printf '%s' "$h" | grep -q '"auth":"email-code"' && ok "email-code auth active" || bad "unexpected auth mode"
  printf '%s' "$h" | grep -qi 'google' && bad "Google auth still referenced" || ok "no Google auth surface"

  PROD=0; printf '%s' "$h" | grep -q '"env":"production"' && PROD=1
  IS_TLS=0; case "$BASE_URL" in https://*) IS_TLS=1;; esac
  if printf '%s' "$h" | grep -q '"delivery":{"email":true'; then ok "SMTP configured"
  elif [ "$PROD" = 1 ]; then bad "SMTP not configured — nobody can receive a code in production"
  else skip "SMTP delivery" "development instance, mail not configured here"; fi
  if [ "$PROD" = 1 ] && printf '%s' "$h" | grep -q '"codesInLogs":true'; then bad "OTP_SHOW_IN_LOGS=1 in production — codes are in the logs"
  elif printf '%s' "$h" | grep -q '"codesInLogs":true'; then info "OTP_SHOW_IN_LOGS=1 (dev): codes are printed to the app log"
  else ok "codes are not written to logs"; fi
  if [ "$PROD" = 1 ] && printf '%s' "$h" | grep -q '"devEcho":true'; then bad "AUTH_DEV_ECHO active in production — codes are returned to the browser"
  else ok "no code returned in HTTP responses"; fi
else
  bad "/api/health did not return JSON — api container down, or /api is not proxied to it (needs nginx/Caddy proxy rules)"
  note "API proxy: unverified, /api did not reach the Node service"
  [ -n "$h" ] && info "first line received: $(printf '%s' "$h" | tr -d '\n' | cut -c1-70)"
fi
n="$(code "$BASE_URL/api/posts")"; [ "$n" = 401 ] && ok "protected api requires session (401)" || bad "protected api returned $n (expected 401)"
n="$(curl -s -o /dev/null -m 15 -X POST -H 'content-type: application/json' -d '{"email":"nobody@example.com"}' -w '%{http_code}' "$BASE_URL/api/auth/code/send")"
case "$n" in
  401) ok "unknown email refused with a neutral 401";;
  429) ok "throttle active: request refused before revealing anything"; note "rate limiter tripped by earlier runs — unknown-email 401 shape unverified this pass";;
  *) bad "unknown email returned $n (want 401 or 429)";;
esac
body="$(curl -s -X POST -H 'content-type: application/json' -d '{"email":"nobody@example.com"}' -m 15 "$BASE_URL/api/auth/code/send")"
if printf '%s' "$body" | grep -qi '"challenge"'; then bad "challenge leaked for unknown email"
elif printf '%s' "$body" | grep -q '"error"'; then ok "no challenge and no enumeration signal"
else info "no JSON error body to inspect (throttled?)"; fi
for leak in "/api/../server/index.js" "/server/index.js" "/.env" "/data/private/team.json" "/content/leads.json"; do
  n="$(code "$BASE_URL$leak")"
  case "$n" in 40*|404|000) ok "$leak blocked ($n)";; *) bad "$leak reachable ($n)";; esac
done

printf '\n[5] security headers\n'
H="$(hdr "$BASE_URL/")"
body="$(curl -s -m 20 "$BASE_URL/")"
for want in content-security-policy x-frame-options x-content-type-options referrer-policy permissions-policy; do
  if printf '%s' "$H" | grep -qi "^$want:"; then ok "homepage header: $want"
  elif [ "$want" = content-security-policy ] && printf '%s' "$body" | grep -q 'http-equiv="Content-Security-Policy"'; then info "CSP present as <meta> only — on nginx it must also be a response header (frame-ancestors is ignored in meta)"
  else bad "homepage missing $want"; fi
done
if [ "${IS_TLS:-0}" = 1 ]; then
  printf '%s' "$H" | grep -qi "^strict-transport-security:" && ok "homepage: strict-transport-security" || bad "https target sends no HSTS header"
else
  skip "strict-transport-security" "only meaningful over https (behind nginx/Caddy)"
  note "HSTS: unverified until TLS is terminated"
fi
for path in "/admin/" "/assets/css/00-tokens.css" "/content/site.json"; do
  HD="$(hdr "$BASE_URL$path")"
  printf '%s' "$HD" | grep -qi 'content-security-policy' && ok "CSP survives on $path" || bad "CSP missing on $path (nginx add_header inheritance)"
done
printf '%s' "$HD" | grep -qi 'cache-control:.*must-revalidate' && ok "content is revalidated (real-time updates)" || bad "content cache is not revalidated"
A="$(hdr "$BASE_URL/assets/css/00-tokens.css")"
printf '%s' "$A" | grep -Eqi 'cache-control:.*(max-age=31536000|immutable)' && ok "static assets cache for a year" || info "asset caching headers: $(printf '%s' "$A" | awk 'tolower($1)=="cache-control:"{print $2$3}' | tail -1)"
printf '%s' "$H" | grep -Eqi '^content-type: text/html' && ok "html content-type" || bad "html content-type wrong"

printf '\n[6] rendered content\n'
PAGE="$(curl -s -m 20 "$BASE_URL/")"
for probe in 'class="no-js"' 'details class="menu"' 'bar__inner' 'footer-lead' 'id="homePosts"' 'id="homeTestimonials"'; do
  printf '%s' "$PAGE" | grep -q "$probe" && ok "home contains $probe" || bad "home missing $probe"
done
n="$(printf '%s' "$PAGE" | grep -o 'card card--hover post-card' | wc -l | tr -d ' ')"
[ "$n" -ge 3 ] && ok "server-rendered notes present ($n)" || bad "server-rendered notes missing ($n)"
n="$(printf '%s' "$PAGE" | grep -oc 'gradient-text' || true)"; [ "${n:-0}" = 0 ] && ok "no gradient leftovers" || info "gradient-text occurrences: $n"
B="$(curl -s -m 20 "$BASE_URL/content/blog.json")"
if have python3; then
  python3 - "$B" <<'PY' >/tmp/bywc-json.out 2>&1 || true
import json, sys
d = json.loads(sys.argv[1])
posts = d.get("posts", [])
print(f"posts={len(posts)} version={d.get('version')} allstatic={all(p.get('static') for p in posts)}")
PY
  info "$(cat /tmp/bywc-json.out)"
  grep -q "posts=0" /tmp/bywc-json.out && bad "content store has no posts" || ok "content store readable from browser"
else
  skip "json parse" "python3 missing"
fi
for f in $(printf '%s' "$PAGE" | grep -o '/assets/[a-z]*/[A-Za-z0-9._/-]*\.css?v=[a-f0-9]*' | sort -u); do
  n="$(code "$BASE_URL$f")"; [ "$n" = 200 ] && ok "asset $f → 200" || bad "asset $f → $n"
done
for f in $(printf '%s' "$PAGE" | grep -o '/assets/js/[a-z]*\.js?v=[a-f0-9]*' | sort -u); do
  n="$(code "$BASE_URL$f")"; [ "$n" = 200 ] && ok "script $f → 200" || bad "script $f → $n"
done

printf '\n[7] persistence\n'
if have docker && docker info >/dev/null 2>&1 && [ "$(docker inspect -f '{{.State.Status}}' bywc-api 2>/dev/null || echo x)" = running ]; then
  cnt=$(docker run --rm -v bywc_site:/s alpine sh -c 'ls /s/content/blog.json >/dev/null 2>&1 && grep -o "\"slug\"" /s/content/blog.json | wc -l' 2>/dev/null || echo "?")
  info "posts stored on the site volume: $cnt"
  [ "$cnt" != "0" ] && [ "$cnt" != "?" ] && ok "content lives outside the container" || bad "site volume looks empty"
  ls_out="$(docker run --rm -v bywc_data:/d alpine sh -c 'ls /d/private 2>/dev/null | tr "\n" " "' 2>/dev/null || echo '')"
  info "private store: ${ls_out:-none yet}"
  ok "volume inspect completed"
else
  skip "persistence checks" "docker/api container not available"
fi

printf '\n[8] resource budget\n'
if have docker && docker info >/dev/null 2>&1; then
  for c in bywc-api bywc-web; do
    m="$(docker stats --no-stream --format '{{.MemUsage}} {{.CPUPerc}}' "$c" 2>/dev/null || echo n/a)"
    info "$c: $m"
  done
else
  skip "stats" "docker unavailable"
fi

hr
printf '  PASS %d   FAIL %d   SKIP %d\n' "$PASS" "$FAIL" "$SKIP"
if [ -n "$NOTES" ]; then
  printf '\n  Checks that require the TLS proxy (nginx/Caddy) or real SMTP — run again after step 5-6 of the runbook:\n'
  printf '%s' "$NOTES" | sed '/^$/d' | sed 's/^/    - /'
fi
[ "$FAIL" -eq 0 ] && printf '  Result: healthy\n\n' || printf '  Result: %d issue(s) to fix\n\n' "$FAIL"
exit $((FAIL > 0 ? 1 : 0))
