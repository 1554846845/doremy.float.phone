set -eu -o pipefail
cd /opt/phone-pencil
post(){
 printf 'user = "phone:%s"\n' "$(cat /etc/phone-stack/web-password)" | curl --config - --resolve 47.242.170.178:80:127.0.0.1 --max-time 60 -fsS -H 'Content-Type: application/json' -d "$2" "http://47.242.170.178/$1"
}
for graph in false true; do
 post ebb/library '{"graph":'"$graph"'}' | python3 -c 'import json,sys;print("library rows",len(json.load(sys.stdin)["rows"]))'
done
for style in crayon penwash; do
 post draw '{"style":"'"$style"'","transparent":true,"ops":[["oval","#77aaee",300,260,80,60],["line","#773344",3,30,30,100,100]]}' | PYTHONPATH=deps python3 -c 'from PIL import Image;import sys;im=Image.open(sys.stdin.buffer);print(im.size,im.mode);assert im.size==(800,600) and im.getpixel((0,0))[3]==0 and im.getbbox()'
done
for path in draw ebb/library; do
 test "$(curl --resolve 47.242.170.178:80:127.0.0.1 -so /dev/null -w '%{http_code}' -XPOST http://47.242.170.178/$path)" = 401
done
echo "gateway auth OK"
