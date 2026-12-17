#!/bin/sh
# Run canvas_sync on lgh as the always-on `electronics_lab_canvas_sync` container (node:22-alpine).
# The settings, with the Canvas token and the database URL, come from canvas_sync/.env here and are
# copied to ~/electronics_lab/canvas_sync.env on lgh (mode 600); they are never in git.
# Logs: ssh lgh docker logs -f electronics_lab_canvas_sync
set -e
cd "$(dirname "$0")"
[ -f .env ] || { echo "Create canvas_sync/.env first (see .env.example)" >&2; exit 1; }

ssh lgh 'mkdir -p ~/electronics_lab/canvas_sync'
rsync -az --delete --exclude node_modules --exclude .env --exclude .DS_Store ./ lgh:electronics_lab/canvas_sync/
ssh lgh 'umask 077; cat > ~/electronics_lab/canvas_sync.env' < .env
ssh lgh 'cd ~/electronics_lab/canvas_sync && docker run --rm -v "$PWD:/app" -w /app node:22-alpine npm ci --omit=dev --silent && \
  docker rm -f electronics_lab_canvas_sync >/dev/null 2>&1; \
  docker run -d --name electronics_lab_canvas_sync --restart unless-stopped \
    --env-file "$HOME/electronics_lab/canvas_sync.env" -e TZ=Europe/Stockholm \
    -v "$HOME/electronics_lab/canvas_sync:/app:ro" -w /app node:22-alpine node sync.js >/dev/null'
sleep 3
ssh lgh 'docker logs --tail 5 electronics_lab_canvas_sync'
echo "canvas_sync running on lgh (electronics_lab_canvas_sync)"
