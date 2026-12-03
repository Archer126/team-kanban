# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]

## [0.1.1] - 2026-12-03

### 修复

- 编辑卡片时修改优先级现在会真正保存。此前 `updateCard()` 校验了 `priority` 却漏了写回，
  保存后界面提示成功但值不变。新增回归测试覆盖 `low → high → normal` 的修改与落盘。

数据结构无变化，从 0.1.0 升级只需替换 `app/`，详见 [docs/upgrade.md](docs/upgrade.md)。

## [0.1.0] - 2026-11-25

首个版本。

### 功能

- 周看板：四列固定状态（未开始 / 进行中 / 待讨论 / 已完成），支持拖拽、方向键和卡片上的动作按钮三种改状态方式。
- 卡片管理：新建、编辑、删除、状态流转。完成标准必填且不可清空，已完成状态锁定但可拖回进行中。
- 每周归档：生成只读快照并开启新一周，未完成卡片顺延并保留原计划周期与来源标识。
- 事项清单：按「本周完成 / 进行中 / 下周计划」三类确定性分组，支持预览、复制、下载 Markdown。
- 个人看板：按人汇总用时、完成数、按期率，支持本周 / 本月 / 近 3 月 / 自定义区间。
- 深色模式：跟随 `prefers-color-scheme`。

### 技术

- 零 npm 依赖，仅用 Node 内置模块；无构建步骤，原生 ES modules。
- 数据存为本地 JSON：串行写队列、按卡局部写、版本号乐观锁、临时文件 + `rename` 原子落盘。
- 测试：109 项单元测试（`node --test`），3 套 CDP 驱动的浏览器回归。

### 部署

- `deploy/make-package.sh` 打离线 zip，可选自带 Node 运行时，目标机解压即跑。
- 提供 systemd 单元模板与启停脚本（start / stop / restart / status / check / logs）。

### 已知限制

- 单进程，无文件锁，两个进程指向同一数据目录会互相覆盖。
- 数据目录必须在本地磁盘，NFS / SMB 上 `rename` 原子性无保证。
- 无鉴权，成员身份由页面自选，服务端不验证。**仅限内网使用。**
- 静态资源缓存 3600 秒且文件名不含内容哈希，升级后可能需要强制刷新。
- 备份不会自动发生，需自行配置定时任务。

[未发布]: https://github.com/Archer126/team-kanban/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/Archer126/team-kanban/releases/tag/v0.1.1
[0.1.0]: https://github.com/Archer126/team-kanban/releases/tag/v0.1.0
