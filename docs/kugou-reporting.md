# 酷狗时长上报排查

本地可定位的原提交为 f9e9066（f9a5066 不存在）。最近播放通过 /playhistory/upload 独立工作，不等于等级时长到账。

原链路每 15 秒查询等级后连续发送 start/end；查询异常会阻断播放事件；没有真正的完播事件。start/end 状态没有独立记录。旧测试仅模拟接口成功，不能证明官方计时。

修复后的执行链路：播放器每秒采样媒体实际前进量，排除暂停、拖动、缓冲停滞和长挂起；同一 IDB 事务为两个已绑定身份各自累计实际毫秒数及播放位置。首次采样触发 start；15 秒调度等级心跳；ended 或切歌/卸载关闭会话并发 end，单曲循环重新建立会话。end 使用本会话真实采样总毫秒数，只有 ended 标为完整播放。暂停触发剩余增量同步。

等级心跳直接调用 /user/grade/info：先读取服务端 d_sec，再传本地累计目标 d_sec=查询秒数+本次真实增量及 diff_sec=本次增量秒数。不会将过去本机统计回灌。上游 README 将 d_sec 定义为本地累计值，模块注释及组合上报文档却称其为基线，因此不能仅凭请求成功认定参数已被官方记账；每次心跳后独立读回 d_sec，持久记录是否增长。

请求保留各自 userid/token Cookie、稳定 uuid/mid 和 URL timestamp。前端不伪造签名：API 服务 user_grade_info 使用 appid/clientver/clienttime 的 key，以及 token 和时长字段 MD5 的 RSA p；user_listen_report 使用设备查询、RSA 会话、AES/压缩载荷及 CSCC 签名。没有从可查上游材料确认“官方强制 15 秒”或额外播放进度接口；15 秒是本应用调度间隔，position 仅作为实际播放诊断，绝不冒充上游已支持的参数。

诊断位于 AiPhoneListenTogetherDB.officialUploads：diagnostics 最多保留 12 项 stage/ok/seconds/message/at，另保存 position、officialSeconds、targetSeconds、gradeSynced、playbackAccepted、error。不记录 Token、Cookie 或密文。现有面板继续显示 error。查询失败不消费增量；已经发出的时长请求如结果不明，不自动重发，避免重复入账。

参考：https://github.com/MakcRe/KuGouMusicApi/blob/main/docs/README.md 、https://github.com/MakcRe/KuGouMusicApi/blob/main/module/user_grade_info.js 。这些属于第三方适配器，不能替代双账号授权实播验证。需分别确认 diagnostics.readback 的 seconds 增长及官方 App 听歌统计刷新；未取得两号实际返回前，不宣称官方分钟数已恢复。
