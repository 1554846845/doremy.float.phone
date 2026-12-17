#!/usr/bin/env bash
# Existing phone-stack only. Keep the live Caddyfile and all persistent mounts.
set -euo pipefail
umask 077
cd /root/phone-e87a457e/deploy/ubuntu
repo=/root/phone-main
test "$(id -u)" = 0
test "$(git -C "$repo" branch --show-current)" = main
test -z "$(git -C "$repo" status --porcelain)"
rev=$(git -C "$repo" rev-parse HEAD)
test "$rev" = "$(git -C "$repo" rev-parse origin/main)"
export PHONE_SITE PHONE_HASH
PHONE_SITE=$(cat /etc/phone-stack/site)
PHONE_HASH=$(cat /etc/phone-stack/web-hash)
test -n "$PHONE_SITE" && test -n "$PHONE_HASH"
test -s /etc/phone-stack/heartbeat.env
test -d /var/lib/phone-stack/web
test -d /var/lib/phone-stack/heartbeat
for service in web heartbeat; do
    test "$(docker inspect -f '{{range .Mounts}}{{println .Source}}{{end}}' "phone-stack-$service-1" | grep -Fx "/var/lib/phone-stack/$service")" = "/var/lib/phone-stack/$service"
done
# A fresh directory keeps the previous heartbeat code available for rollback.
release=$(mktemp -d "/root/phone-release-${rev:0:10}-XXXXXX")
echo "Release directory: $release"
mkdir "$release/src" "$release/backup"
git -C "$repo" archive "$rev" | (umask 022; tar -x -C "$release/src")
chmod -R a+rX "$release/src/server/heartbeat-daemon" "$release/src/workers/proactive" "$release/src/lib/heartbeat"
conf="$release/src/deploy/ubuntu/compose.yaml"
dc() { docker compose -p phone-stack -f "$conf" "$@"; }
dc config -q
previous=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.config_files" }}' phone-stack-heartbeat-1)
test -f "$previous"
printf '%s\n' "$previous" > "$release/backup/compose-path"
for service in web heartbeat; do
    docker tag "$(docker inspect -f '{{.Image}}' "phone-stack-$service-1")" "phone-local-$service:backup-${release##*-}"
done
# Build the shared image before touching either running service.
dc build web
docker run --rm --network none --entrypoint ffmpeg phone-local-web:current -version > "$release/ffmpeg-preflight"
docker run --rm --network none --user 1000:1000 -v /etc/phone-stack/heartbeat.env:/run/phone.env:ro phone-local-web:current node --env-file=/run/phone.env -e '
const e = process.env;
if (!(e.CLIENT_TOKEN?.length >= 32)) throw Error("Missing or short CLIENT_TOKEN");
if (e.XHS_URL && !e.XHS_URL.startsWith("https://")) throw Error("XHS_URL requires HTTPS");
if (e.XHS_VISION_URL && !(e.XHS_VISION_MODEL && e.XHS_VISION_KEY)) throw Error("Incomplete vision settings");
if (e.XHS_CHARACTER_ID && e.XHS_URL && !e.XHS_SELF_ID) console.warn("XHS_SELF_ID missing: no self filtering");
'
cp -a /etc/phone-stack "$release/backup/config"
cp -a /var/lib/phone-stack/web /var/lib/phone-stack/heartbeat "$release/backup/"
dc up -d --no-deps --no-build --force-recreate web heartbeat
dc exec -T heartbeat ffmpeg -version > "$release/ffmpeg-version"
head -n 1 "$release/ffmpeg-version"
for i in {1..45}; do
    if curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:3001/images/favorites-header.png -o /dev/null &&
       curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:3000/v1/health | grep -q '"healthy":true' &&
       curl --noproxy '*' -fsS --max-time 5 -H 'Content-Type: application/json' -d '{"accountId":"local_user","characterId":"deploy-probe","rows":[]}' http://127.0.0.1:3001/api/message-favorites | grep -Fq '"rows":[]'; then
        dc ps web heartbeat
        echo "Ready: $rev"
        exit 0
    fi
    sleep 2
done
echo "Health checks failed. See UPDATE.md for rollback. Release: $release" >&2
exit 1
