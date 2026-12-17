# 阿里云现有 phone-stack 更新与回滚

适用于 /root/phone-e87a457e 的单账号部署。请使用 root 的 Bash，确认服务器已能通过 SSH 只读拉取 GitHub 仓库。旧目录可能来自压缩包，且 Caddyfile 可能含有 /draw、/ebb/library 和本机内部凭证。保留该目录和运行中的 gateway，使用单独的 Git 目录和按版本解包的源码运行 Web 与心跳。不要在旧目录执行 git reset、git clean 或覆盖 Caddyfile。

## 一、拉取并备份环境文件

```bash
cd /root/phone-e87a457e/deploy/ubuntu
set -euo pipefail
umask 077
repo=/root/phone-main
origin=git@github.com:1554846845/doremy.float.phone.git
if [ ! -d "$repo/.git" ]; then git clone --branch main --single-branch "$origin" "$repo"; fi
test "$(git -C "$repo" remote get-url origin)" = "$origin"
test "$(git -C "$repo" branch --show-current)" = main
test -z "$(git -C "$repo" status --porcelain)"
git -C "$repo" pull --ff-only origin main
git -C "$repo" log -1 --oneline
df -h /root /var/lib/phone-stack
du -sh /var/lib/phone-stack/web /var/lib/phone-stack/heartbeat
cp -a /etc/phone-stack/heartbeat.env "/etc/phone-stack/heartbeat.env.before-$(date +%Y%m%d-%H%M%S)"
sed -n 's/^\(XHS_[A-Z_]*\)=.*/\1/p' /etc/phone-stack/heartbeat.env
nano /etc/phone-stack/heartbeat.env
```

保留原有 CLIENT_TOKEN（至少 32 位）、VAPID、BARK 等配置。已有变量就地修改，避免重复。每行一项，等号两侧无空格。只填写真实、已核实的值，示例占位符不可直接保存。含空格或 # 的值加引号。不要把环境文件、现场网关配置或备份上传 GitHub。

```dotenv
XHS_URL=https://mcp.example.com/mcp
XHS_TOKEN=替换为MCP访问令牌本身
XHS_CHARACTER_ID=替换为小手机里的角色ID
XHS_SELF_ID=替换为MCP当前登录账号的小红书UID
XHS_SELF_NAME="替换为该账号实际小红书昵称"
XHS_USER_ID=替换为私聊用户本人的小红书UID
```

- 基础心跳不要求上述任何 XHS 变量。链接识别需要公网 HTTPS Streamable HTTP MCP、有效登录及 get_feed_detail。MCP 启用鉴权时必填 XHS_TOKEN，不写 Bearer 前缀。
- 自动轮询必须同时设置 XHS_URL 和 XHS_CHARACTER_ID。请先核实 MCP 账号和权限，开启后可能自动公开回复。角色须启用后台、浏览权限、心跳总开关和角色开关，且七天内同步过上下文。首次仅建立基线，以后每 30 秒读取 mentions。需要 list_notifications、reply_notification、post_comment_to_feed 等工具。
- XHS_SELF_ID 强烈建议填，防止处理自身通知。XHS_SELF_NAME 可选，当角色名和平台昵称不一致时用于校验正文 @。XHS_USER_ID 可选，只把确定属于私聊用户的 UID 填在这里，缺失时按外部访客处理。UID 取自平台 user_id，不填昵称、短号、主页地址或角色 ID。不能确认就省略相应项。
- 视觉默认复用角色的 OpenAI 兼容请求及模型，需要支持图片。若单独配置，则一并设置以下三项。Ubuntu 镜像已装 FFmpeg，无需配置 FFMPEG_PATH。抽取视频 8%、36%、64%、90% 四帧，不处理音轨。

```dotenv
XHS_VISION_URL=https://vision.example.com/v1/chat/completions
XHS_VISION_KEY=替换为视觉接口密钥
XHS_VISION_MODEL=替换为视觉模型名
```

## 二、构建并启动

确认磁盘足够存放镜像、源码及 web 和 heartbeat 数据备份。低流量时执行。备份是运行中复制的文件副本，不能替代一致性快照。重要数据请先在阿里云创建磁盘快照。

```bash
cd /root/phone-e87a457e/deploy/ubuntu
chown 1000:1000 /etc/phone-stack/heartbeat.env
chmod 600 /etc/phone-stack/heartbeat.env
bash /root/phone-main/deploy/ubuntu/update-existing.sh
```

脚本在 /root/phone-release-开头的目录保留本次源码、旧 Compose 路径及备份。记录输出的 Release directory。使用项目名 phone-stack，执行 docker compose build web，再执行 docker compose up -d --no-deps --no-build --force-recreate web heartbeat。两服务共用镜像，需同时重建容器。脚本检查原挂载、环境文件、FFmpeg、头图、收藏接口和心跳健康，成功输出 Ready 及提交号。

沿用 /var/lib/phone-stack/web 和 /var/lib/phone-stack/heartbeat。不会清空数据，不重启 gateway、EbbingFlow 或 phone-pencil，不运行首次安装脚本。后续更新仍按本指南执行，避免在旧目录直接 up 让心跳回退到旧源码。不要删除正在使用的 release 目录。仅改环境变量也需重新创建 heartbeat，使新挂载生效。刷新网页或重启 WebView，再打开角色同步心跳配置。原生音乐、站点登录等壳更新需要相应版本 APK。

## 三、回滚运行版本

如果新版启动失败，在本次 Release directory 下查找 backup/compose-path。输入实际目录，不要填 src 子目录。优先回滚代码和镜像，保留更新后的用户数据。若是环境变量误填，先手工恢复第一步保存的环境文件并确认权限。

```bash
cd /root/phone-e87a457e/deploy/ubuntu
set -euo pipefail
read -r -p '本次 Release directory 绝对路径 > ' release
test -s "$release/backup/compose-path"
previous=$(cat "$release/backup/compose-path")
test -f "$previous"
export PHONE_SITE PHONE_HASH
PHONE_SITE=$(cat /etc/phone-stack/site)
PHONE_HASH=$(cat /etc/phone-stack/web-hash)
for service in web heartbeat; do
  docker tag "phone-local-$service:backup-${release##*-}" phone-local-web:current
  docker compose -p phone-stack -f "$previous" up -d --no-deps --no-build --force-recreate "$service"
done
docker tag "phone-local-web:backup-${release##*-}" phone-local-web:current
docker compose -p phone-stack -f "$previous" ps
```

回滚需要上一个版本的源码目录和备份镜像。不要直接用备份覆盖正在运行的数据库。
