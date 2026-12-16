#!/bin/sh
# Deploy Electronics Lab to https://ellab.ive.nu on lgh.
# The files are served by a small `electronics_lab` container (caddy file-server) on the
# `web` Docker network, also published on host port 3006; the main Caddy proxies
# ellab.ive.nu to it (site config: ~/caddy-sites/electronics_lab.caddy, written below). File updates are live immediately.
# /api/* goes to the `electronics_lab_api` container (node, server/server.js), which stores challenge
# progress per user in PostgreSQL. Its DATABASE_URL lives only on lgh, in ~/electronics_lab/api.env:
#   DATABASE_URL=postgresql://USER:PASSWORD@postgres.mau.se:55432/aq5772
set -e
cd "$(dirname "$0")"

ssh lgh 'mkdir -p ~/electronics_lab/site'
rsync -az --delete --exclude .DS_Store index.html css js lgh:electronics_lab/site/

ssh lgh 'test -f ~/electronics_lab/api.env' || { echo "Create ~/electronics_lab/api.env on lgh first (see the top of deploy.sh)" >&2; exit 1; }
rsync -az --delete --exclude node_modules --exclude .DS_Store server/ lgh:electronics_lab/api/
ssh lgh 'cd ~/electronics_lab/api && docker run --rm -v "$PWD:/app" -w /app node:22-alpine npm ci --omit=dev --silent && \
  docker rm -f electronics_lab_api >/dev/null 2>&1; \
  docker run -d --name electronics_lab_api --restart unless-stopped --network web \
    --env-file "$HOME/electronics_lab/api.env" -v "$HOME/electronics_lab/api:/app:ro" -w /app \
    node:22-alpine node server.js >/dev/null'

ssh lgh 'docker ps --format "{{.Names}}" | grep -qx electronics_lab || \
  docker run -d --name electronics_lab --restart unless-stopped --network web \
    -p 3006:80 -v "$HOME/electronics_lab/site:/srv:ro" caddy:2-alpine \
    caddy file-server --root /srv --listen :80'
ssh lgh 'sh -s' <<'REMOTE'
set -e
# Caddy: this site's own file in ~/caddy-sites, imported by the shared Caddy
# (see ~/quando/deploy/Caddyfile). Reload only when it changed; if Caddy rejects
# it, put the previous file back so other sites keep working.
SITE_CONF="$HOME/caddy-sites/electronics_lab.caddy"
mkdir -p "$HOME/caddy-sites"
cat > "$SITE_CONF.new" <<'EOF'
# Electronics Lab: static site served by the electronics_lab container, /api/* by electronics_lab_api
# (written by electronics_lab/deploy.sh).
ellab.ive.nu {
	encode gzip
	handle /api/* {
		reverse_proxy electronics_lab_api:3000
	}
	handle {
		# Revalidate every file (cheap with the ETag), so a deploy is never mixed with a stale cached script.
		header Cache-Control "no-cache"
		reverse_proxy electronics_lab:80
	}
}
EOF
if cmp -s "$SITE_CONF.new" "$SITE_CONF"; then
  rm -f "$SITE_CONF.new"
else
  [ -f "$SITE_CONF" ] && cp "$SITE_CONF" "$SITE_CONF.old"
  mv "$SITE_CONF.new" "$SITE_CONF"
  if ! docker exec caddy caddy reload --config /etc/caddy/Caddyfile; then
    if [ -f "$SITE_CONF.old" ]; then mv "$SITE_CONF.old" "$SITE_CONF"; else rm -f "$SITE_CONF"; fi
    echo "Caddy rejected $SITE_CONF – kept the previous config" >&2
    exit 1
  fi
  rm -f "$SITE_CONF.old"
fi
REMOTE
echo "Deployed: https://ellab.ive.nu/"
