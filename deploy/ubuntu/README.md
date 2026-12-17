# Ubuntu 统一部署

已有阿里云 phone-stack 实例请使用[增量更新与回滚指南](UPDATE.md)，保留主机上的 Caddy 私有配置。

仓库目录为 C:\new phone\diary-heartbeat-clean。目标为 Ubuntu 22.04 / 24.04，已运行的 EbbingFlow 需能从宿主机访问 http://127.0.0.1:8000/health。安装脚本不重启、不更新也不管理它。先确认原服务已设置开机启动。需要 Docker Compose v2，脚本会在缺少 Docker 时用 Ubuntu 软件源安装 docker.io 和 docker-compose-v2。首次构建需要能访问 Docker Hub 与 npm，建议预留 8 GB 磁盘、至少 6 GB 可用内存含交换空间，另计 EbbingFlow 开销。

## Windows 一键打包、上传和安装

在 PowerShell 运行，SSH 账号按实际修改。使用密钥时可追加 -IdentityFile "C:\keys\aliyun.pem"。首次 SSH 连接请核对服务器指纹。

```powershell
Set-Location 'C:\new phone\diary-heartbeat-clean'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\deploy\ubuntu\deploy.ps1 -Upload -Target root@47.242.170.178
```

不加 -Upload 时只生成 C:\new phone\phone-stack.zip。已生成的包可以直接传，首次手动安装可用以下命令。升级使用新目录，避免覆盖运行中的挂载文件。

```powershell
Set-Location 'C:\new phone'
scp.exe .\phone-stack.zip root@47.242.170.178:
ssh.exe -t root@47.242.170.178 'set -e; mkdir -m 700 phone-first; python3 -m zipfile -e phone-stack.zip phone-first; cd phone-first; sudo bash deploy/ubuntu/install.sh'
```

## 访问和凭证

默认入口 http://47.242.170.178/ 。Caddy 对网页、前端 API 和 /ebb 要求登录，账号 phone。心跳 API 单独校验 Bearer 凭证。查看凭证请在服务器终端运行以下命令，勿贴到公开聊天或截图中。

```sh
sudo cat /etc/phone-stack/web-password
sudo grep '^CLIENT_TOKEN=' /etc/phone-stack/heartbeat.env
```

- 设置 → EbbingFlow 记忆引擎，填写 /ebb，Token / UserID 只按原 EbbingFlow 配置填写。测试连接后启用。仅开放 /ebb/health、/ebb/v1/chat/completions。上游 [API 源码](https://github.com/MMX920/ebbingflow/blob/a71e253d59e18f548ee7916393c764f559b89a5a/api/server.py) 没有公开的独立语义检索路由，仍走聊天式召回，可能产生计费和记录。
- 设置 → 心跳自主唤醒，启用角色并配置间隔、免打扰。设置 → 后台主动联系，选择自部署，地址 /heartbeat，高级连接设置填 CLIENT_TOKEN 等号后的值，勾选同一角色，连接并启用。外部事件地址为 /heartbeat/v1/heartbeat/trigger，状态为 /heartbeat/v1/heartbeat/state，需 Bearer 鉴权。详细协议见 server/heartbeat-daemon/README.md。切换旧后台前先停止原服务，避免重复。
- 已保存的自定义地址不会被覆盖。更换域名、端口、协议都意味着浏览器存储隔离，请先在旧站导出备份，再到新站导入，或在旧站先完成记忆迁移。云端部署不自动上传本地 IndexedDB。

## HTTP 和 HTTPS

HTTP 能解决同源访问，但明文传输网页密码、聊天和模型密钥。建议只在受限 IP 下测试，正式使用先把域名 A 记录指向这台机器，开放 TCP 80 和 443，首次运行 Windows 脚本时追加 -Site https://phone.example.com。也可在已部署的 Ubuntu 目录执行 sudo bash deploy/ubuntu/install.sh https://phone.example.com。Caddy 会申请证书并将该域名的 HTTP 自动重定向到 HTTPS。升级默认沿用上次站点地址。

阿里云安全组和本机防火墙保留 SSH 管理入口，HTTP 模式限制 80 的来源，关闭 3000、3001、8000 的公网入站。已有 EbbingFlow 若监听所有网卡，须单独限制 8000，代理不会替你关掉原端口。不要把管理路由公开。服务会把模型密钥和消息保存在 /var/lib/phone-stack/heartbeat，仅将此部署用于个人账号。

公网 HTTP 不提供 [Web Locks](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API) 和 [Service Worker](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerContainer/register)。缺少锁时由云端调度，网页恢复后同步消息，本地需要锁的动作受限。需要可靠锁屏通知时用 HTTPS 授权 Web Push，或在 /etc/phone-stack/heartbeat.env 加入 BARK_KEY，必要时再加入 BARK_URL，随后重启 heartbeat。Bark 会向配置的推送服务发送消息正文。

## 日常运维

```sh
sudo docker ps --filter label=com.docker.compose.project=phone-stack
sudo docker logs --tail 80 phone-stack-heartbeat-1
sudo docker logs --tail 80 phone-stack-gateway-1
sudo docker restart phone-stack-heartbeat-1
sudo cat /etc/phone-stack/source
```

容器重启策略为 unless-stopped。不要删除正在使用的发布目录。再次运行上传脚本会用独立目录重建，保留 /etc/phone-stack 的凭证和 /var/lib/phone-stack 的状态。回退可在上次成功的发布目录重新运行 sudo bash deploy/ubuntu/install.sh。若遇端口占用，先运行 sudo ss -ltnp 确认原服务，安装脚本不会停掉其他项目。若 Docker 构建内存不足，先给实例扩容或准备交换空间，避免影响已运行的记忆服务。
