#!/bin/sh
# Deploy Electronics Lab to https://ellab.ive.nu on lgh.
# The files are served by a small `electronics_lab` container (caddy file-server) on the
# `web` Docker network, also published on host port 3006; the main Caddy (configured in
# quando/deploy/Caddyfile) proxies ellab.ive.nu to it. File updates are live immediately.
set -e
cd "$(dirname "$0")"

ssh lgh 'mkdir -p ~/electronics_lab/site'
rsync -az --delete --exclude .DS_Store index.html css js lgh:electronics_lab/site/

ssh lgh 'docker ps --format "{{.Names}}" | grep -qx electronics_lab || \
  docker run -d --name electronics_lab --restart unless-stopped --network web \
    -p 3006:80 -v "$HOME/electronics_lab/site:/srv:ro" caddy:2-alpine \
    caddy file-server --root /srv --listen :80'
echo "Deployed: https://ellab.ive.nu/"
