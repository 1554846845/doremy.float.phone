# 后台主动联系：部署与使用

代码已实现，尚未配置账号、密钥或上线。主项目开发副本位于 `C:\new phone\float-proactive`。

## 使用后的效果

- 网页关闭后，Cloudflare 每五分钟巡检，北京时间 09:00—09:30、13:00—13:30、20:00—20:30 有机会联系你，每个窗口最多一次。
- 角色可以延续话题、找新话题、先读小红书，或者选择今天不发。你没回复时仍会再联系；两条未回复后至少间隔八小时，五条后至少间隔二十四小时。回复后恢复正常间隔。
- 23:00—08:00 免打扰，最近 45 分钟聊过天或最近 15 分钟网页活跃时不发。发送间隔至少三小时，每天最多三条。
- 角色使用前端原有提示词组装结果，包含角色、世界书和记忆；后台默认沿用所选角色绑定的模型（OpenAI 兼容、Anthropic 或 Gemini），启用时通过 HTTPS 将连接配置和 API Key 同步到用户自己的 Cloudflare，供网页关闭后调用；可另用 Worker Secret 配置兜底接口。
- 开始浏览前发现 MCP 工具参数。只调用管理员明确允许的读取工具，每次最多一次实际浏览；不会自动点赞、评论、私信或发帖。
- 消息先保存在 KV，再通知。重新打开网页自动导入，按消息 ID 去重，IndexedDB 写成功才确认消费。多设备各自消费，消息保留三十天。
- 上下文快照七天过期。电脑关机只影响小红书；Cloudflare 仍能使用有效快照联系你。设备联网重新打开后会更新上下文。

## 一次性配置

1. 安装 Node.js 22+。在 PowerShell 中进入 Worker 目录：

```powershell
cd 'C:\new phone\float-proactive\workers\proactive'
npm install
npx wrangler login
npx wrangler kv namespace create MESSAGES
```

2. 将命令返回的 KV `id` 填入 `wrangler.jsonc`。填写正式站点地址 `SITE_URL` 和 `ALLOWED_ORIGINS`，后者多个域名以逗号分隔，不含路径或结尾斜杠。开发站点必须明确加入。

3. 填写 `LLM_BASE_URL`（以 `/v1` 结束，不包含 `/chat/completions`）、`LLM_MODEL`、`VAPID_SUBJECT`（联系邮箱，例如 `mailto:you@example.com`）。这组环境变量仅用于没有随角色同步模型配置时的兜底。默认直接沿用前端所选角色的模型配置，不需要重复填写模型密钥。

4. 本地生成凭证与 VAPID 密钥，自己保存输出：

```powershell
node generate-keys.mjs
npx wrangler secret put CLIENT_TOKEN
npx wrangler secret put LLM_API_KEY
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
```

每条 `secret put` 会要求输入对应内容。前端稍后只填写 `CLIENT_TOKEN`，模型配置直接沿用角色绑定，VAPID 私钥仅保留在后台。不要把输出提交到仓库。

5. Android APK/WebView 通常使用 ntfy 备用通道。安装 ntfy 客户端，配置受保护的 topic，再设置完整 topic 地址和发布 token：

```powershell
npx wrangler secret put NTFY_URL
npx wrangler secret put NTFY_TOKEN
```

iPhone 可以使用 Bark，设置 `BARK_KEY`；自建 Bark 另设置 `BARK_URL`。浏览器/PWA 用 Web Push 时应授予通知权限；iPhone 需从主屏幕打开支持推送的 PWA。成功投递 Web Push 后不再发备用通知。推送服务与网络可能延迟投递；本地免打扰限制的是后台发起投递的时间。

6. 部署：

```powershell
node --test test.mjs
npx wrangler deploy
npx wrangler tail
```

Cron 由 Wrangler 的 `triggers.crons` 管理，时间按 UTC 触发，业务时段由 `policy.mjs` 显式换算 UTC+8。

## 前端接入

把开发副本中的改动合入正式前端并重新部署。`C:\new phone\cloud-proactive.patch` 提供全部改动，可以在原项目先运行 `git apply --check` 再应用；若原项目已有后续修改，应先解决冲突。不要用开发副本覆盖原有 `.env` 或签名配置。

部署前端后打开“设置 → 后台主动联系”，填写 Worker HTTPS 地址和连接凭证，选 1—5 个已经聊天、已绑定 API 的角色，再点“连接并启用”。选择角色的上下文会上传到你自己的 Cloudflare。查看后台状态中 `contexts` 的更新时间来确认同步。

停止按钮等待后台确认停止，之后可修改角色和兴趣设置再连接。Cloudflare 启用时本地旧追问/冷场重连/定时联系不再触发或挂单。启用过程不查询 Supabase，不会因为 Supabase 超额而失败。若旧 Supabase 已有后台预约，请先暂停其旧推送 Cron，恢复额度后用设置中的“尝试清理旧云端预约”清理；未暂停的云端旧任务恢复后仍可能发送。现实桥和生活场景属于其他功能，未整体关闭。手机系统权限、ntfy/Bark 客户端安装仍需要在手机上完成。

## 小红书 MCP（可稍后启用）

已有电脑 MCP 可以继续用。电脑和 MCP 进程需要保持运行、登录状态有效，并有 Cloudflare 能访问的 HTTPS Streamable HTTP 地址。`localhost`、局域网 IP、stdio 不能直接填入 Worker。

先检查你现有 MCP 地址是否已经通过隧道开放。若没有，可用带身份验证的 Cloudflare Tunnel 或现有外网转发；必须转发 MCP 的实际 HTTP 路由（常见 `/mcp`）。不要把无鉴权的 MCP 直接暴露到公网。

```powershell
npx wrangler secret put MCP_URL
npx wrangler secret put MCP_TOKEN
```

`MCP_TOKEN` 用于向 MCP 发送 Bearer 凭证；使用其他隧道鉴权方式时需要适配请求头。然后在 `wrangler.jsonc` 的 `MCP_READ_TOOLS` 填实际工具名，逗号分隔，例如服务实际提供的搜索、推荐列表、笔记详情工具。工具名以你 MCP 的 `tools/list` 为准，不要填发布/互动工具。重新部署，再在前端开启“允许角色偶尔读取小红书”。

目前不支持旧式仅 SSE GET 的 MCP 服务，也不自动处理小红书扫码登录和 OAuth 续期。电脑离线或登录过期时，后台记录失败并继续基于聊天判断，不能声称读取了不存在的内容。

## 验证范围与限制

前端根目录先运行 `npm ci` 后，可在 Worker 目录运行 `npm test` 同时检查前端落库失败重试。单元测试覆盖北京时间、免打扰、频率和未回复限制、鉴权/CORS、重复 Cron、生成途中用户返回、KV 延迟可见性、独立实现解密 Web Push 及验证 VAPID 签名。测试使用替身存储，Cloudflare 真实部署、真实手机推送、小红书连接需要填入配置后联调。

通知失败最多重试三轮；外部推送是至少一次投递，无法保证系统通知绝不重复，固定 tag 可减少同条通知重复。聊天内容依靠固定消息 ID 去重。

如需调整时间策略，在 `policy.mjs` 和 `worker.mjs` 的时间窗口处修改，并同步前端说明。不要取消未回复限制后无上限发送。

## Supabase 限额时现有功能的区别

手电筒和角色锁应用经 `AndroidShell` 直接调用手机原生功能，无需 Supabase；需要 APK 支持、对应功能开启和系统权限。已启动的原生应用锁不依赖 Cloudflare 维持。

现实桥有本地处理、原生后台规则、云端收发等路径。Cloudflare 主动联系没有迁移全部现实桥云端收件箱、快捷指令和生活场景任务。需要 Supabase 的路径仍会受原服务限额影响；不能把“主动消息换到 Cloudflare”理解为“所有现实桥功能都已迁移”。

本次后台只生成聊天和调用允许的小红书读取工具。不会从云端直接执行手机手电筒/锁应用，也不会把延迟送达的旧设备指令在重开时补执行。

## 已部署实例的 APK 通知方式

当前实例由 Cloudflare 自己提供一个最小 ntfy 兼容接收通道（WebSocket、JSON 流、SSE 和离线轮询），手机使用官方 ntfy 客户端。公共 ntfy.sh 在 Worker 出站连接中持续超时，因此当前实例不会把提醒转发到 ntfy 公共服务器。

通知通道由随机高熵主题名保护，不能公开分享订阅链接；通道只缓存“有新消息”这类通用提示，聊天正文仍由鉴权接口同步。只允许后台内部发布，未提供公开匿名发布接口。此实现是本项目专用接收通道，不是完整 ntfy 服务，不支持多用户账号、附件、公共发帖等完整功能。

手机步骤：安装官方 ntfy APK → 小手机设置里的“后台主动联系”输入一次性连接码 → 点“打开 ntfy 并订阅” → 回来选角色并启用 → 发测试提醒。需要允许 ntfy 通知及即时投递服务。后台地址和模型连接配置均可自动使用已有值。
