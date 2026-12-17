# 小手机绘图与记忆库

当前服务器使用 /home/admin/pencil-case 下的 crayon_lib 和 penwash_lib。许可证为 PolyForm Noncommercial 1.0.0，作者为 Sienna Qi 与 North。服务器副本在 /opt/phone-pencil，第三方库和许可证未打进 APK。独立依赖目录 deps 安装了 Pillow 12.3.0 和 NumPy 2.2.6。

phone-pencil.service 以动态用户监听 127.0.0.1 的 17835 端口。Caddy 的站点认证保护 POST /draw，正文上限 32 KiB。请求结构参见 lib/pencil.ts，支持 crayon 和 penwash，返回 800 × 600 PNG。续画设置 transparent，原图在客户端合成。验证运行 bash /opt/phone-pencil/test.sh，可同时检查两个画风、图层透明度、记忆列表和站点登录限制。

/ebb/library 使用现有 EbbingFlow 的 SQLite 写入原文和 Neo4j 事件。只允许修改当前用户标记为 MEMORY_WRITE 的用户原文，保存时比对原文，防止覆盖更新。停用图谱关系会将事件标为 invalidated。两种操作相互独立，均不清除本地记忆、向量索引或历史摘要。用 python test_library.py 运行隔离的 SQL 测试。

install.sh 是本次主机首次部署脚本，依赖该主机既有的 Docker Compose、Caddy 目录和预装的 deps。重复升级不要直接重跑。EbbingFlow 的 Compose override 将 /opt/phone-pencil/server.py 只读挂载到容器。更新引擎时需基于新版 api/server.py 重新合并 library.py，并核对 SQL 表和图谱字段。保留服务器上的内部网关凭证，避免将生成的 Caddyfile 或 override 提交到仓库。
