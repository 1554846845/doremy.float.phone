set -euo pipefail
cd /opt/phone-pencil
if [ ! -r /usr/share/fonts/truetype/arphic/ukai.ttc ]; then
  apt-get install -y fonts-arphic-ukai
fi
for name in crayon penwash; do
  mkdir -p "$name"
  cp /home/admin/pencil-case/$name/${name}_lib.py "$name/"
done
cp /home/admin/pencil-case/LICENSE .
install -m644 phone-pencil.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable phone-pencil
systemctl restart phone-pencil
sleep 2
for style in crayon penwash; do
 curl -fsS -H 'Content-Type: application/json' -d '{"style":"'"$style"'","ops":[["oval","#ef9651",400,205,65,65],["fill","#8aa980",0,500,400,320,800,480,800,600,0,600],["line","#474255",3,300,400,310,330,345,300]]}' http://127.0.0.1:17835/draw -o "$style.png"
 file "$style.png"
done
cd /home/admin/ebbingflow
test ! -e docker-compose.override.yml
test ! -e compose.override.yaml
caddy=/root/phone-e87a457e/deploy/ubuntu/Caddyfile
test ! -e "$caddy.before35"
cp "$caddy" "$caddy.before35"
umask 077
python3 - <<'PY'
from pathlib import Path
import secrets
p=Path('/opt/phone-pencil')
key=secrets.token_hex(32)
source=Path('api/server.py').read_text()
assert source.count('if __name__ == "__main__":')==1
source=source.replace('if __name__ == "__main__":',(p/'library.py').read_text()+'\nif __name__ == "__main__":')
compile(source,'server.py','exec')
(p/'server.py').write_text(source)
Path('docker-compose.override.yml').write_text("""services:
  app:
    volumes:
      - /opt/phone-pencil/server.py:/app/api/server.py:ro
    environment:
      LLM_TIMEOUT: "180"
      PHONE_LIBRARY_KEY: """+key+'\n')
c=Path('/root/phone-e87a457e/deploy/ubuntu/Caddyfile').read_text()
assert c.count('@memory path')==1
(p/'Caddyfile').write_text(c.replace('@memory path','''handle /draw {
                request_body {
                    max_size 256KB
                }
                reverse_proxy 127.0.0.1:17835 {
                    header_up -Authorization
                    header_up -Cookie
                }
            }
            handle /ebb/library {
                uri strip_prefix /ebb
                reverse_proxy 127.0.0.1:8000 {
                    header_up -Authorization
                    header_up -Cookie
                    header_up X-Phone-Library '''+key+'''
                }
            }
            @memory path'''))
PY
chmod 644 /opt/phone-pencil/server.py
docker run --rm -v /opt/phone-pencil/Caddyfile:/etc/caddy/Caddyfile:ro -e PHONE_SITE="$(cat /etc/phone-stack/site)" -e PHONE_HASH="$(cat /etc/phone-stack/web-hash)" caddy:2.11.9-alpine caddy validate --config /etc/caddy/Caddyfile > /opt/phone-pencil/validate.log 2>&1
rollback(){
  trap - ERR
  cat "$caddy.before35" > "$caddy"
  docker restart phone-stack-gateway-1
  mv docker-compose.override.yml /opt/phone-pencil/failed-override.yml
  docker compose up -d --no-deps --no-build app
}
trap rollback ERR
docker compose up -d --no-deps --no-build app
for i in {1..60}; do if curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1; then break; fi; sleep 2; done
curl -fsS http://127.0.0.1:8000/health >/dev/null
chmod 600 "$caddy"
cat /opt/phone-pencil/Caddyfile > "$caddy"
docker restart phone-stack-gateway-1
sleep 2
bash /opt/phone-pencil/test.sh
trap - ERR
