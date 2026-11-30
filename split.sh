#!/bin/sh
# Run the lab across two servers: the portal on one, docs + arch on the other.
#   server 1:  sh split.sh portal
#   server 2:  sh split.sh backend
# Both servers need the same LINK_MODE (and SECRET, if set) in .env.
set -e
cd "$(dirname "$0")"
. ./.env

case "$1" in
  portal)  apps="portal";    conf="portal-${LINK_MODE:-hosts}" ;;
  backend) apps="docs arch"; conf="backend" ;;
  *) echo "usage: sh split.sh portal|backend" >&2; exit 1 ;;
esac

docker compose up -d --build $apps
# --no-deps: nginx must not pull in the apps that live on the other server
NGINX_CONF=$conf docker compose up -d --no-deps --force-recreate nginx
