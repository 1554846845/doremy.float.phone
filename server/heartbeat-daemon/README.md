# 小手机云端心跳与 EbbingFlow

统一部署包请优先使用 [Ubuntu 一键部署说明](../../deploy/ubuntu/README.md)，路径为 /ebb 和 /heartbeat。下文适用于单独运行守护服务。

## 部署

解压后在根目录运行，保留 server、workers、lib 的相对位置。需要 Node.js 24，无 npm 依赖。仅供单账号、单进程使用。首次配置在 Linux 执行以下命令，将示例域名换为实际地址。已有凭证时跳过生成步骤，避免使已有设备失效。

```sh
umask 077
test ! -f .env.heartbeat && node workers/proactive/generate-keys.mjs > .env.heartbeat
cat >> .env.heartbeat <<'EOF'
SITE_URL=https://phone.example.com
ALLOWED_ORIGINS=https://phone.example.com
VAPID_SUBJECT=mailto:you@example.com
TZ=Asia/Shanghai
EOF
node --env-file=.env.heartbeat server/heartbeat-daemon/server.mjs
```

SITE_URL 为手机网页地址，ALLOWED_ORIGINS 为实际访问来源，多个用英文逗号分开，含协议、非默认端口，不含路径或尾斜线。用 systemd 等保持同一工作目录并启用重启。默认监听 127.0.0.1:3000。可用 HOST、PORT、DATA_FILE 覆盖。heartbeat.json 包含聊天、模型密钥、推送订阅和状态，请限制权限，放在静态站点以外，勿提交或分享。更换账号请另建数据目录和凭证。

可选 BARK_KEY 和 BARK_URL 用作 Web Push 不可用时的备用通道。Node 版不托管 ntfy。可选 MCP_URL、MCP_READ_TOOLS 沿用原后台的只读小红书配置。不要同时为同一角色运行旧 Worker 定时任务和新守护进程。切换前先在原后台停止主动联系。

## HTTPS

将域名解析至 47.242.170.178。示例 Caddyfile 假定 Caddy、EbbingFlow 和守护进程同机。记忆服务仅代理所需的两个路径。把示例 Origin 换成实际小手机站点，公网请另外启用服务鉴权并限制直接访问 8000 和 3000，跨域设置不能替代鉴权。

```caddy
wake.example.com {
    reverse_proxy 127.0.0.1:3000
}
memory.example.com {
    @allowed path /health /v1/chat/completions
    handle @allowed {
        header {
            Access-Control-Allow-Origin "https://phone.example.com"
            Access-Control-Allow-Headers "Content-Type, Authorization"
            Access-Control-Allow-Methods "GET, POST, OPTIONS"
        }
        @preflight method OPTIONS
        respond @preflight 204
        reverse_proxy 127.0.0.1:8000
    }
    respond 404
}
```

## 手机设置

1. 在「设置 → EbbingFlow 记忆引擎」中填 https://memory.example.com，按部署需要填 UserID、Token。Token 同时作为 Bearer 和 user_token。默认 HTTP 地址仅适用于允许明文的环境。健康测试请求 GET /health，不验证写权限。启用后自动勾选关闭自带自动总结，取消勾选则遵循原记忆库配置。停用后恢复原设置。
2. 「迁移现有长期记忆到 EbbingFlow」读取 ai_phone_memory_db_v1 所有角色的 long_term 和 core，跳过游戏记录。按角色每批最多六条，按地址、UserID、记录 ID 及修改时间记录提交进度。切换目标记忆库请使用不同 UserID。原件保留。失败或中止可重试，网络超时时最后一批可能重复。长时间迁移请保持页面打开。
3. 当前 8000 实例只提供聊天式读写。按上游 [聊天接口](https://github.com/MMX920/ebbingflow/blob/main/api/server.py) 和 [记忆桥写入方式](https://github.com/chanada440824/ebbingflow-mcp/blob/main/mcp_server.py)，使用 POST /v1/chat/completions 让引擎根据语义召回已有事实、另行确认写入。每条请求都会进入引擎对话，可能计费和留痕。回忆由模型生成，收到响应不保证每条事实都已独立索引。检索超时 12 秒后继续本地聊天。在线对话写入异步执行，断网或关闭页面可能丢失。各角色共用此 UserID，姓名用于区分说话人。
4. 「设置 → 心跳自主唤醒」开启总开关和目标角色，配置意愿、间隔、睡眠及免打扰。先与角色建立私聊，绑定公网 HTTPS 模型。
5. 「设置 → 后台主动联系」勾选「使用自部署云端心跳」，展开高级连接设置，填 https://wake.example.com 和 .env.heartbeat 的 CLIENT_TOKEN，选择相同角色，连接并启用，接受通知授权。前端会上传角色聊天快照和模型连接密钥。Web Push 需要支持推送的浏览器和站点通知权限。后台状态可查看同步时间和最近决策。
6. 前台约每 20 秒报告在线，超过 60 秒未报告后由服务每 15 秒检查到期角色，按原八项驱力、冷却、日限额、角色睡眠及推送静默窗决定是否发言。七天未同步暂停。回到前台拉取消息、按 ID 落库并确认。服务端执行主动消息和可选只读浏览，设备上的日记、播放器、生活日程等本地动作仍在手机运行。变更设置或拉黑后请确认同步成功，设备断网时云端只能使用最后快照。

## 接口

所有下列接口都带 Authorization: Bearer <CLIENT_TOKEN>，JSON 请求使用 Content-Type: application/json。

- POST /v1/start 和 POST /v1/stop 启动和停止。停止会清理上下文，保留账号绑定和已有消息。
- PUT /v1/context 由手机同步 contexts，每个角色带 heartbeat，含 account、config、role、state、lastContact、quiet、timeZone、muted。POST /v1/presence 刷新前台租约。
- GET /v1/heartbeat/state 查看角色 ID、驱力、额度和待同步小红书回复。GET /v1/status 查看最近决策。GET /v1/messages?device=设备ID 和 POST /v1/messages/ack 沿用已有消息回填协议。
- POST /v1/heartbeat/trigger 传唯一 id、characterId、kind、reason。kind 支持 reminder、music、perception、photo、doodle、xhs。普通事件提高意愿，继续遵守闸门，前台在线返回 409。每角色只保留最新待处理事件，有效期两分钟。
- 站内 xhs 事件另传 noteId，评论还要 commentId。后台排队，手机同步时从本机读取原帖、图片、角色记忆及评论，校验后生成并写入站内。关闭心跳或角色开关可暂停处理。

### 真实小红书

**配置后可能公开发言。** 角色开启自部署后台和浏览权限后，带 Bearer 鉴权的 POST /v1/heartbeat/xhs 接收 link、characterId，返回 feed_id、xsec_token 及经过识图的 context。请勿记录签名或把令牌拼入提示词。链接读取依赖 XHS_URL（公网 HTTPS Streamable HTTP MCP）、XHS_TOKEN 以及登录有效的 get_feed_detail。私聊只在最后一条用户消息含分享链接时读取。

设置 XHS_CHARACTER_ID 并开启该角色心跳后，每 30 秒检查 list_notifications 的 mentions（评论和 @ 共用分区，最多 100 条）。首次只建基线。XHS_SELF_ID 用于排除自身通知，XHS_SELF_NAME 可填写角色实际小红书昵称，用于正文提及校验。XHS_USER_ID 只绑定确定属于私聊用户的真实 UID，未绑定账号一律当作外部访客。评论通过 reply_notification 回复，正文提及通过 post_comment_to_feed 评论。缺失笔记签名、评论链、图片识别或身份校验失败时不发布。读取失败退避重试，发布结果不明标为 unknown，人工核对前不会重发。GET /v1/status 的 xhs 字段显示队列和回执，GET /v1/heartbeat/state 返回最近的成功记录供手机写入角色私聊记忆。

配图和视频画面发送至角色的 OpenAI 兼容视觉模型。也可单独设置 XHS_VISION_URL（完整 HTTPS chat/completions 地址）、XHS_VISION_KEY、XHS_VISION_MODEL。视频依赖 ffmpeg，可设置 FFMPEG_PATH。Ubuntu 镜像内置 ffmpeg。单张图上限 10 MiB、视频 100 MiB，分别取 8%、36%、64%、90% 的画面识图和 OCR，不处理音轨。

```sh
curl -H "Authorization: Bearer $CLIENT_TOKEN" https://wake.example.com/v1/heartbeat/state
curl -H "Authorization: Bearer $CLIENT_TOKEN" -H 'Content-Type: application/json' \
  -d '{"id":"reminder-001","characterId":"换成实际角色ID","kind":"reminder","reason":"约定的提醒时间到了"}' \
  https://wake.example.com/v1/heartbeat/trigger
```

示例假定 shell 已设置 CLIENT_TOKEN，Node 的 --env-file 不会自动导出到 shell。
