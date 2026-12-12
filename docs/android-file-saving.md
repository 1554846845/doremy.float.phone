# Android 与网页文件保存

修复位置：`lib/download-utils.ts` 是统一入口；备份和角色文件卡片均调用它。

- 识别 APK 使用 document-start 注入标记/AndroidShell，兼容旧 UA，不依赖新版已移除的 `FloatShell/`。
- APK 1.0.32 增加 SAF `ACTION_CREATE_DOCUMENT`：用户在系统窗口选择位置与文件名，随后分块写入；取消不强制下载。无需新增存储权限。
- 网页支持 `showSaveFilePicker` 时显示选择位置按钮；支持文件分享时显示系统分享按钮。按钮直接调用受用户手势限制的 API。
- 保留系统下载目录/传统浏览器下载。浏览器下载只提示已触发，不宣称已落盘；系统分享不宣称目标应用已保存。
- 保存失败、系统取消均保留生成的文件，可重试其他方式；关闭保存面板则结束本次保存。I/O 和原生选址有超时提示。
- IndexedDB 每次读取最多 128 条，事务完成后再序列化。跨事务导出期间应避免同时编辑数据。
- ZIP 输入按需读取 256KB，输出每 8MB 封为 Blob；JSON 低级别压缩，多媒体 STORE，避免重复压缩。读取模块与压缩均显示进度；压缩无输出超过 120 秒会停止并报错。
- 不修改或降低原始媒体质量，生成的 ZIP 保持现有导入格式。极大单条 JSON 的 stringify 与最终 Blob 仍受设备资源限制，不能承诺任意体积可导出。

验证：`node scripts/test-file-save.mjs`（Node/浏览器版 JSZip 的 CRC 往返、桥识别、SAF 分块、取消、网页 picker、分享、超时、数据库分批边界）；`node scripts/check-android-permissions.mjs`。

网页部署后，旧 APK 可恢复原生下载目录保存。用户选择位置需要重新构建并覆盖安装 1.0.32 APK；不要卸载旧版以免清除本地数据。

真机验收：Android 8/10/13+ 分别保存带中文名的聊天文件和包含多媒体的备份；选择本地 Documents/自建目录；取消后重试；模拟空间不足；检查文件可打开，备份可重新导入。另在支持 picker 的桌面 Chrome、支持文件分享的 Android 浏览器验证相应按钮。

实现参考：[Android SAF](https://developer.android.com/training/data-storage/shared/documents-files)、[showSaveFilePicker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker)、[Web Share](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share)。

本次验证：10 组文件保存回归、TypeScript 全量类型检查、Android 配置检查通过；修改文件 ESLint 无错误（message-bubble.tsx 有既有警告）。全项目 ESLint 仍存在原有错误：lib/chat-file/parse.ts 的 prefer-const、lib/portable/idb.ts 的 no-assign-module-variable。本机未提供 Android SDK/Gradle，尚未构建 APK 或完成真机验收。
