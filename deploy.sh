#!/usr/bin/env bash
#
# Build the web trainer and deploy the static site to the mixwiz.app droplet.
#
# Usage:
#   ./deploy.sh            # build + deploy
#   ./deploy.sh --no-build # deploy the existing web/dist as-is
#
# Overridable via environment:
#   DEPLOY_HOST   target host          (default: root@206.189.232.44)
#   DEPLOY_PATH   remote web root      (default: /var/www/two-seven-gto)
#   SSH_KEY       ssh identity file    (default: ~/.ssh/id_ed25519)
#
# The site is a fully static Vite build: web/dist (app + ranges/*.json) is
# served by nginx behind Cloudflare. This script only syncs static files; it
# does not touch nginx config, TLS certs, the firewall, or the basic-auth file.

set -euo pipefail

DEPLOY_HOST="${DEPLOY_HOST:-root@206.189.232.44}"
DEPLOY_PATH="${DEPLOY_PATH:-/var/www/two-seven-gto}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519}"

# Resolve repo root so the script works from any cwd.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT/web"

BUILD=1
[ "${1:-}" = "--no-build" ] && BUILD=0

if [ "$BUILD" = "1" ]; then
  echo "==> Building web app (npm run build)"
  npm run build
else
  echo "==> Skipping build (--no-build); using existing web/dist"
fi

if [ ! -f dist/index.html ]; then
  echo "error: web/dist/index.html not found — build first (run without --no-build)" >&2
  exit 1
fi

echo "==> Syncing dist/ -> ${DEPLOY_HOST}:${DEPLOY_PATH}"
rsync -az --delete --human-readable \
  -e "ssh -i ${SSH_KEY}" \
  dist/ "${DEPLOY_HOST}:${DEPLOY_PATH}/"

echo "==> Verifying live site"
code=$(curl -s -o /dev/null -w '%{http_code}' https://mixwiz.app/ || true)
# 401 == site is up and password-protected (expected); 200 == up and open.
case "$code" in
  200|401) echo "    https://mixwiz.app/ -> HTTP $code (OK)";;
  *)       echo "    https://mixwiz.app/ -> HTTP $code (unexpected — check nginx/Cloudflare)" >&2;;
esac

echo "==> Done."
