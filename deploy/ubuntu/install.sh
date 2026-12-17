#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")/../.."
root=$PWD
die() { echo "ERROR: $*" >&2; exit 1; }
[[ $EUID == 0 ]] || die 'Run sudo bash deploy/ubuntu/install.sh'
[[ -f package-lock.json && -f server/heartbeat-daemon/server.mjs ]] || die "Incomplete source archive"
conf=/etc/phone-stack
state=/var/lib/phone-stack
install -d -m 700 "$conf" "$state"
exec 9>"$conf/deploy.lock"
flock -n 9 || die 'Another deployment is running'
site=$(cat "$conf/site" 2>/dev/null || echo http://47.242.170.178)
if (( $# )); then site=$1; fi
[[ $site =~ ^https?://[a-zA-Z0-9.-]+$ ]] || die 'Expected http://47.242.170.178 or https://phone.example.com'
export PHONE_SITE="$site"
export DEBIAN_FRONTEND=noninteractive
if ! command -v curl >/dev/null || ! command -v openssl >/dev/null || ! command -v ss >/dev/null; then
  apt-get update
  apt-get install -y curl ca-certificates openssl iproute2
fi
curl -fsS --max-time 10 http://127.0.0.1:8000/health | grep -Eq '"status" *: *"ok"' || die 'EbbingFlow must already be healthy on 127.0.0.1:8000'
if ! command -v docker >/dev/null; then
  apt-get update
  apt-get install -y docker.io docker-compose-v2
elif ! docker compose version >/dev/null 2>&1; then
  apt-get update
  if apt-cache show docker-compose-plugin >/dev/null 2>&1; then
    apt-get install -y docker-compose-plugin
  else
    apt-get install -y docker-compose-v2
  fi
fi
systemctl enable --now docker
docker compose version
check_port() {
  if [[ -n $(ss -ltnH "sport = :$1") ]]; then
    [[ -n $(docker ps -q --filter label=com.docker.compose.project=phone-stack --filter "label=com.docker.compose.service=$2") ]] ||
      die "Port $1 is occupied. No existing service has been stopped. Check sudo ss -ltnp"
  fi
}
check_port 80 gateway
if [[ $site == https:* ]]; then check_port 443 gateway; fi
check_port 3000 heartbeat
check_port 3001 web
install -d -o 1000 -g 1000 -m 700 "$state/web" "$state/heartbeat"
install -d -m 700 "$state/caddy"
# Keep the app source readable by the unprivileged node container, including after umask 077 extraction.
chmod -R a+rX server/heartbeat-daemon workers/proactive lib/heartbeat
if [[ ! -s $conf/web-password ]]; then openssl rand -hex 16 > "$conf/web-password"; fi
if [[ ! -s $conf/web-hash ]]; then
  docker run --rm -i --network none caddy:2.11.9-alpine caddy hash-password < "$conf/web-password" > "$conf/web-hash.tmp"
  grep -q '^\$2' "$conf/web-hash.tmp" || die 'Caddy password hashing failed'
  mv "$conf/web-hash.tmp" "$conf/web-hash"
fi
export PHONE_HASH
PHONE_HASH=$(cat "$conf/web-hash")
if [[ ! -s $conf/heartbeat.env ]]; then
  docker run --rm -i --network none node:24-bookworm-slim node --input-type=module < workers/proactive/generate-keys.mjs > "$conf/heartbeat.tmp"
  grep -q '^CLIENT_TOKEN=.' "$conf/heartbeat.tmp" || die 'Token generation failed'
  printf 'VAPID_SUBJECT=%s\nTZ=Asia/Shanghai\n' "$site" >> "$conf/heartbeat.tmp"
  mv "$conf/heartbeat.tmp" "$conf/heartbeat.env"
fi
chown 1000:1000 "$conf/heartbeat.env"
chmod 600 "$conf/heartbeat.env"
dc() { docker compose -p phone-stack -f "$root/deploy/ubuntu/compose.yaml" "$@"; }
dc config -q
dc run --rm --no-deps gateway caddy validate --config /etc/caddy/Caddyfile
# Finish the build before touching the running containers.
dc build web
dc up -d --force-recreate
printf '%s\n' "$site" > "$conf/site"
printf '%s\n' "$root" > "$conf/source"
dc ps
ready() {
  for i in {1..60}; do
    if curl -fsS --max-time 5 "$1" >/dev/null 2>&1; then return; fi
    sleep 2
  done
  dc logs --tail=30 web heartbeat gateway
  die "Service unavailable: $1"
}
ready http://127.0.0.1:3001/
ready http://127.0.0.1:3000/v1/health
host=$(echo "$site" | cut -d/ -f3)
port=80
if [[ $site == https:* ]]; then port=443; fi
probe() { curl --resolve "$host:$port:127.0.0.1" --noproxy '*' --max-time 10 -fsS "$@"; }
for i in {1..45}; do
  if probe "$site/heartbeat/v1/health" >/dev/null 2>&1; then break; fi
  sleep 2
done
probe "$site/heartbeat/v1/health" | grep -q '"healthy":true' || die 'Check Caddy logs, domain DNS and security group'
for path in / /ebb/health; do
  printf 'user = "phone:%s"\n' "$(cat "$conf/web-password")" | probe --config - "$site$path" >/dev/null
done
token=$(sed -n 's/^CLIENT_TOKEN=//p' "$conf/heartbeat.env")
printf 'header = "Authorization: Bearer %s"\n' "$token" | probe --config - "$site/heartbeat/v1/heartbeat/state" >/dev/null
printf 'Ready: %s\nLogin: phone\nPassword: sudo cat %s/web-password\nHeartbeat: sudo grep "^CLIENT_TOKEN=" %s/heartbeat.env\n' "$site" "$conf" "$conf"
