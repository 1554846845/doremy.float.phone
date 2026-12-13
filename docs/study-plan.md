# 学习计划桌面应用

入口为手机桌面独立「学习计划」图标；私聊「＋」菜单不再放置入口。老用户迁移只插入空格，避让组件、现有图标、Dock 和文件夹；桌面满时新增一页，不移动已有内容。应用和编辑器为返回按钮与悬浮球预留顶部、右侧和 Android 系统安全区。

首页包含分层目标卡（名称、日期、剩余天数、备考时间进度、置顶）、预设目标空态、本周墨迹、今日定量完成度、本周实际专注分钟、连续打卡天数和累计完成率。任务展示分类颜色、周期、数量进度、预期专注时间、详细说明、子步骤及角色鼓励气泡。编辑器支持单次/每天/每周指定日/阶段规则、自定义分类颜色、独立子步骤和详细说明；角色 note 在首页和编辑器中完整展示。

每张任务卡提供专注快捷入口。计时以开始时间计算，界面关闭或应用重开后可恢复；结束时记录已计时的实际分钟（不超过本次目标时长），提交按计时 ID 去重，不将预期时长当成实际统计。进行中的计时保存在本机；完成的专注记录与任务一起同步云端。

分享时选择目标私聊，只发送自然的今日任务数量与倒计时概览，并请求角色回复，不附加提示词式的陪伴要求。

## 角色工具

- `get_study_plan` 返回完整 exams（id、title、date、remainingDays、description、note、pinned、color）、tasks（description、cadence、weekdays、target、unit、expectedMinutes、progress、currentProgress、periodKey、subtasks 的 id/title/completed/done、note、noteAuthor）、today、categories、customCategories、week、streak、weekFocusMinutes 等。
- `manage_study_task` 合并管理任务和考试：create 时 kind=task/exam；update/delete/pin 使用现有 id；任务支持 split、complete、progress、subtask、comment。create/update 支持 description、note、category、color、subtasks、周期规则与定量 progress。每周规则的 weekdays 为 0（周日）到 6（周六）。编辑子步骤应保留其 id；subtask 动作用 subtaskId 和 completed 勾选/撤销当前周期。
- 修改前应查询真实 ID。角色批注 note 与用户详细备注 description 独立保存，创建时传入 note 也会保留。工具继续限定有效角色私聊、当前账号与未取消的回合，兼容原生工具及文本协议。

## 数据兼容与同步

沿用 AiPhoneKvDB 的 `ai_phone_study_v1:` 存储键、原任务/考试 ID、updatedAt、completed 与 note；读取时补齐新字段，不清空或强制重写旧数据。每天/每周进度和子步骤按日期隔离；单次/阶段任务保持完成状态。内容模块备份包含学习数据与本机进行中的专注状态。

继续使用已有个人 Supabase 云端配置和私有备份桶 `study-v1/<账号>/`，不需要数据库表迁移。任务按独立对象同步，保留删除标记，按更新时间合并；同步经过 900ms 合并，打开应用、回到前台、联网、手动同步以及可见期间每分钟更新。断网时保留本机数据并展示实际状态。

验证：`npm run test:study` 覆盖旧数据迁移、目标管理、note 保存、自定义分类/颜色、周周期、数量/子步骤进度、专注恢复/去重、云端恢复与删除同步，以及桌面空位/满页迁移。相关心跳和原生工具解析测试继续保留。
