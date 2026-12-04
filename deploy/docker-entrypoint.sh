#!/bin/sh
set -e
SITE="${SITE_DIR:-/srv/site}"
SRC="${SITE_SRC:-/app/public}"
if [ ! -f "$SITE/index.html" ]; then
  echo "[bywc] first boot: seeding the site volume from $SRC"
  mkdir -p "$SITE"
  cp -a "$SRC/." "$SITE/"
fi
if [ ! -f "$SITE/content/blog.json" ]; then
  mkdir -p "$SITE/content"
  cp -a "$SRC/content/." "$SITE/content/"
fi
exec "$@"
