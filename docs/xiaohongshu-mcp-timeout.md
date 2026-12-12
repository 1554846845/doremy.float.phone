# 小红书 MCP：直连与回复超时修复

## 使用方式

部署本次前端修改后，进入「设置 → 聊天工具箱 → 小红书 MCP → 请求模式」，选择「直连（浏览器直接请求）」，保留当前 HTTPS `/mcp` 地址和 Token，重新「发现工具」。旧配置中的 `directFetch: true` 继续有效；未设置的旧配置保持服务端中转。JSON 导入也可设置 `directFetch: true`、`requestTimeoutMs: 180000`。

直连覆盖 initialize、initialized、tools/list、tools/call，不经过 `/api/tool-proxy`。失败时显示网络/CORS 错误，不会自动经代理再次执行操作。仅支持 Streamable HTTP；旧 `/sse` 地址会提示切换协议或中转，不能悄悄降级。

握手和发现工具最多等 30 秒；工具调用默认 180 秒，设置范围 10～600 秒。直连和中转读取 SSE 时均在收到对应 JSON-RPC ID 的结果后停止，不等待持久连接关闭。用户取消、请求超时均覆盖响应体读取。客户端断线不代表小红书端已撤销操作，回复和发布超时后先核对结果。

## 服务端中转

`app/api/tool-proxy/route.ts` 的 `maxDuration` 从 120 提高到 300 秒，应用请求截止时间最大 285 秒，为返回错误留出 15 秒。普通代理请求未指定时仍默认 120 秒；MCP 显式传入其工具截止时间。修复了前端未将 `timeoutMs` 传给代理以及旧 SSE 额外 15 秒截断的问题。客户端比代理截止时间多等 2 秒，便于接收结构化超时错误。

代码设置仍受部署平台实际套餐与函数配置约束；请确认 Vercel 项目启用 Fluid Compute 并允许 300 秒函数时长。代码不能突破平台硬上限。官方说明：[函数执行时长配置](https://vercel.com/docs/functions/configuring-functions/duration)、[FUNCTION_INVOCATION_TIMEOUT](https://vercel.com/docs/errors/function_invocation_timeout)。超过平台上限的慢操作使用浏览器直连。

## 本机 CORS

当前 `C:\xhs-mcp\gateway.js` 已实现下列规则，预检实测返回 204，无需改动正在工作的网关。内网穿透必须转发到网关 **18061**，而非 MCP 本体 **18060**。

```http
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS
Access-Control-Allow-Headers: Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version, ngrok-skip-browser-warning
Access-Control-Expose-Headers: Mcp-Session-Id, WWW-Authenticate
Access-Control-Max-Age: 86400
```

`OPTIONS /mcp` 应在鉴权前直接返回 204；POST 成功及错误响应都应附 CORS 头。浏览器使用 Bearer Token、`credentials: omit`，无需 `Access-Control-Allow-Credentials`。公网使用 HTTPS，避免混合内容拦截。若收紧 Origin，则替换 `*` 为实际小手机站点 Origin，并设置 `Vary: Origin`；不要同时发送两个 Allow-Origin 值。

如果重新搭建 Nginx 网关，可以参考以下配置，将实际站点域名替换进去（保留原 MCP Token 校验）：

```nginx
location /mcp {
    add_header Access-Control-Allow-Origin "https://你的手机站点.example" always;
    add_header Vary "Origin" always;
    add_header Access-Control-Allow-Methods "GET, POST, DELETE, OPTIONS" always;
    add_header Access-Control-Allow-Headers "Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version, ngrok-skip-browser-warning" always;
    add_header Access-Control-Expose-Headers "Mcp-Session-Id, WWW-Authenticate" always;
    if ($request_method = OPTIONS) { return 204; }
    proxy_hide_header Access-Control-Allow-Origin;
    proxy_pass http://127.0.0.1:18060;
    proxy_set_header Host "127.0.0.1:18060";
    # 原服务有跨站保护；只在可信本地网关向本体转发时移除这些头。
    proxy_set_header Origin "";
    proxy_set_header Referer "";
    proxy_set_header Sec-Fetch-Site "";
    proxy_set_header Sec-Fetch-Mode "";
    proxy_set_header Sec-Fetch-Dest "";
    proxy_buffering off;
    proxy_read_timeout 610s;
}
```

## 本地 MCP 源码修复

当前安装的是上游 v2.7.6，源码基线 `d529798195726a1065530e87ee4ae35cf1d56864`，工作副本在 `C:\new phone\xhs-mcp-source`，分支 `fix/reply-deadlines`。可分发补丁在 `tools/xiaohongshu-local/reply-timeout-v2.7.6.patch`。

- `reply_comment_in_feed` 与 `reply_notification` 均继承调用方 context，整次回复上限 120 秒；定位阶段上限 60 秒，导航 20 秒，页面就绪 8 秒，回复按钮/发送按钮查找 3 秒，输入框查找 8 秒。
- 按评论 ID 和用户 ID 使用即时 `Has`，不对每条不匹配评论轮询等待。指定评论 ID 时仍严格匹配 ID，不会降级回复同作者的其他评论。
- 评论/通知列表连续三轮未加载新条目则停止。展开楼中楼、滚动保留；取消时不再等待整页 3～5 分钟。
- 返回的评论元素恢复调用方 context，避免定位阶段结束后元素随子 context 一起取消。短期元素查找 deadline 不再限制后续输入整段文字。
- 保留通知昵称 placeholder 校验与发送后确认；滚动辅助中的部分 Must 调用改为可返回错误的调用，避免取消后 panic。

复现构建（需要 Go 1.27.4；在独立源码目录运行）：

```powershell
git clone --depth 1 --branch v2.7.6 https://github.com/xpzouying/xiaohongshu-mcp.git xhs-mcp-source
Set-Location xhs-mcp-source
git switch -c fix/reply-deadlines
git apply 'C:\new phone\float-publish\tools\xiaohongshu-local\reply-timeout-v2.7.6.patch'
gofmt -w xiaohongshu/comment_feed.go xiaohongshu/notification_reply.go xiaohongshu/feed_detail.go xiaohongshu/reply_deadline_integration_test.go
go test ./xiaohongshu ./humanize -count=1
go build -ldflags '-X main.version=v2.7.6-timeout-fix.1' -o xiaohongshu-mcp-windows-amd64.exe .
```

## 验证与回滚

前端：`node scripts/test-mcp-transport.mjs` 覆盖跨域错误不重发、SSE 持久流和分块 CRLF、匹配 ID、通知无响应、响应体超时、用户取消、旧 SSE 直连拒绝、代理 SSE 结果提前返回与准确超时提示。

本地 Go：`go test ./xiaohongshu ./humanize -count=1` 已通过；修复版隔离端口 `/health`、initialize 和 tools/list 均通过，两个回复工具均存在。没有发送真实评论。

新增本地 DOM 回归测试可用 `go test -tags integration ./xiaohongshu -run 'TestReplyLookup|TestReplySearch|TestReplyMissing' -count=1` 运行。这台机器的独立浏览器未返回调试地址，测试未能进入 DOM 阶段；实际小红书页面回复流程仍需部署后验证。

本地服务替换前备份程序为 `C:\xhs-mcp\bin\xiaohongshu-mcp-windows-amd64.pre-timeout-fix.exe`。回滚时停止本体进程，复制备份覆盖原名，再运行原 `start-xhs.ps1`。网关、隧道、Token 与登录数据无需改动。前端代码和本地程序需分别部署；本地替换不会自动更新公网小手机站点。
