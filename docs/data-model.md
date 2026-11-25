# 数据模型

> 术语含义见 `CONTEXT.md`。本文件只描述数据的形状与约束。
> 全部为 JSON，人可读、可 git 版控、可直接备份。

## 文件布局

```
data/
├── team.json                  成员名单、团队名、时区（人工维护，不经常改）
├── state.json                 当前周的全部状态
├── archive/
│   ├── 2026-W47.json          每周一份只读快照
│   └── 2026-W48.json
└── backups/
    └── 2026-11-24.json        每日快照，保留 14 天
```

`data/archive/` 在 API 层只读（见 ADR-0002）。

## team.json

```jsonc
{
  "teamName": "演示团队",
  "timezone": "Asia/Shanghai",
  "members": [
    { "id": "m-zhang", "name": "张三" },
    { "id": "m-li", "name": "李四" }
  ]
}
```

- `members[].id` 稳定不变，是所有数据引用的唯一依据；`name` 可改。
- **不设管理员**：任何成员都可发起归档（见"归档"一节）。归档是低频、显式的动作，靠页面确认弹窗与操作日志约束，不靠权限。

## state.json

```jsonc
{
  "version": 137,                     // 单调递增，乐观锁用（ADR-0003）
  "week": "2026-W48",                 // 当前周的 ISO 周标识
  "weekStartsOn": "2026-11-23",       // 该周周一（按 Asia/Shanghai 计）
  "openedAt": "2026-11-23T00:05:00+08:00",
  "cards": [ /* Card[] */ ],
  "log": [ /* LogEntry[] */ ]
}
```

- `log` 只保留当前周的；归档时随快照写入归档文件。

## Card

```jsonc
{
  "id": "c-77",                        // 稳定身份，跨周不变
  "title": "对账脚本重写",
  "description": "把日终对账从存储过程挪到脚本，输出可核对的差异表。",
  "acceptanceCriteria": "差异表能复现最近 7 天的对账结果，且异常行有明确归类。",   // 必填，非空

  "owner": "m-zhang",                 // 有且仅一个成员

  "status": "in_progress",             // todo | in_progress | in_review | done
  "priority": "high",                  // high | normal | low，默认 normal
  "order": 3,                          // 列内排序序号，越小越靠上

  "plannedStart": "2026-11-24",        // 计划周期（人填，可为 null）
  "plannedEnd": "2026-11-28",

  "createdBy": "m-zhang",
  "createdAt": "2026-11-24T09:12:00+08:00",
  "updatedAt": "2026-11-24T15:40:00+08:00",
  "startedAt": "2026-11-24T09:12:00+08:00",  // 首次进入 in_progress 时写入
  "completedAt": null,                 // 进入 done 时写入；离开 done 时清空

  "carryOverFrom": null,               // 顺延来源周，如 "2026-W47"
  "deletedAt": null,
  "deletedBy": null
}
```

### 约束

- `status` 只能取四值；`priority` 只能取三值。
- `owner` 必须是 `team.json` 中的成员 id。
- `acceptanceCriteria` 必填，去除首尾空白后不得为空。

### 完成标准的可编辑性（随状态变化）

| 状态 | 创建时必填 | 可修改 | 可清空 |
|---|---|---|---|
| 未开始 | 是 | 是 | 否 |
| 进行中 | — | 是 | 否 |
| 待讨论 | — | 是 | 否 |
| 已完成 | — | **否** | 否 |

- 创建卡片时必须提供非空的完成标准，否则 `422`。
- 修改时若提交空的完成标准，`422`。
- 卡片处于**已完成**时，对 `acceptanceCriteria` 的任何写入都被服务端拒绝（`409`），前端不展示编辑入口。
- 把已完成卡片**拖回"进行中"**：清空 `completedAt`，完成标准恢复可编辑；`acceptanceCriteria` 的原值保留不动。
- 历史归档中的卡片一律不可改（ADR-0002）；若其完成标准为空，只读视图显示"未填写"。
- `completedAt` 与 `status === "done"` 必须同时成立或同时不成立。
- `startedAt` 在首次进入 `in_progress` 或 `done` 时写入，之后不再改写；离开 `done` 只清空 `completedAt`。
- 软删（`deletedAt` 非空）的卡片不出现在看板、不进入新周顺延，但仍留在归档快照中。其用时**仍计入个人用时合计**（时间确实花了），但**不计入完成率、不计入按期率**；个人汇总明细默认隐藏，可切换显示并标注"已删除"。
- 成员被从 `team.json` 移除后，其历史卡片的 `owner` 引用保留原 id，显示时回退到归档快照里的名字；不阻塞任何读取。
- **逾期不存储**，是派生值：`!completedAt && today > plannedEnd`。

## 用时（派生，不存储）

用时没有独立的数据结构，完全由卡片的时间字段推导。

### 计算规则

```
第 1 步：确定每张卡在区间内覆盖哪些天
  覆盖天数 = [max(startedAt 的日期, start), min(completedAt 或今天, end)]

第 2 步：按"人 + 天"折算
  若某人某天有 n 张卡在覆盖，则该天这个人总共记 480 分钟，
  这 480 分钟由这 n 张卡均分（每张 480 / n）。
```

- 未开始（`startedAt` 为空）→ 0。
- 未完成（`completedAt` 为空）→ 按当前日期计。
- 一天按 480 分钟（8 小时）折算。这是团队约定的口径，不是实际打卡。

### 为什么按人天折算

纯按重叠天数相加会让一个人一周算出几百小时：他同时开 5 张卡，每张都记满整周，合计 280 小时。这不是"用时"，是把同一个人的同一段时间重复计了 5 次。

按人天折算后：

- **一个人的用时合计 ≤ 区间天数 × 8h**（一周最多 40h），与直觉一致。
- **明细各行相加恒等于汇总**，不会出现明细求和 ≠ 总计。
- **同一天并发多张卡时按数量均分**，谁都不会因为"同时开工"而虚增。

典型场景：周三同时推进 2 张卡、周四只做 1 张，则周三那 2 张各得 4h，周四那张得 8h，本周合计 16h。

### 为什么还要按重叠算

卡片会跨周顺延。若按"卡片总用时"归入某一周，同一段时间会在多周被重复计数。按重叠取天，一张 11-21 开始、11-25 完成的卡，上周记 2 天、本周记 3 天，合计不重复。

归档的 `summary`、个人看板的区间统计与按周趋势，全部使用这个口径。

> 单张卡的"重叠天数 × 480"（`minutesInRange`）仍然保留，用于回答"这张卡占了多久"，但**不可用来求和**——同一人当天三张卡会得到 24 小时。需要可求和的数字一律用 `minutesByCard`。

## LogEntry

```jsonc
{
  "at": "2026-11-24T15:40:00+08:00",
  "by": "m-zhang",
  "action": "status_change",          // create|update|status_change|delete|archive
  "cardId": "c-77",
  "from": "todo",                     // 视 action 而定
  "to": "in_progress"
}
```

- 用于回答"这张卡为什么现在这样""谁改的"。看板上不展示，卡详情里按时间倒序列出。

## 归档文件 archive/YYYY-Www.json

```jsonc
{
  "week": "2026-W47",
  "weekStartsOn": "2026-11-16",
  "archivedAt": "2026-11-23T00:03:00+08:00",
  "archivedBy": "m-li",
  "cards": [ /* 归档时刻的完整 Card 快照，含已软删的 */ ],
  "log": [ /* 该周日志 */ ],
  "summary": {
    "completed": 11,
    "carriedOver": 2,
    "totalMinutes": 4080,
    "byMember": { "m-zhang": { "completed": 4, "inProgress": 1, "minutes": 1110 } }
  },
  "report": {
    "auto": true,
    "body": "本周把对账脚本拆成三段，卡在供应商接口。",
    "risks": "接口文档缺失，已向对方要。",
    "nextWeek": "补一版接口契约，先跑通两个省份。",
    "writtenBy": "m-li",
    "writtenAt": "2026-11-23T00:06:00+08:00"
  }
}
```

- `summary` 在归档时计算并存下，保证数字不随后续代码变化。计算用时**按 `timeEntry.date` 落在该周区间内过滤**（见"用时统计的硬规则"）。
- `report` 是历史遗留字段：界面上的周报页已下线，周报改为线下撰写，**归档时不再写入内容**（四个字符串恒为空），只为兼容旧归档文件保留形状。归档后连同数据一起封死，不再可写（ADR-0002）。

### 归档事务

归档是一次原子操作，顺序如下，任一步失败则整体回滚：

1. 计算 `summary`（用时按"实际开始→实际完成"与本周的重叠计算）。
2. 写入 `archive/YYYY-Www.json`（含完整卡片快照、日志、summary、空 report）。
3. 从 `state.cards` 移除已完成卡与已软删卡；其余未完成卡保留、`status` 不变，**仅在 `carryOverFrom` 为空时**写入当前周标识。
4. `state.week` 前进到下一自然周，`weekStartsOn` 相应更新，`log` 清空。
5. 写新 `state.json`，`version++`。

**一次只前进一周。** 若 `state.week` 落后于"上一自然周"（有人连续多周未归档），归档弹窗必须提示当前正在补归档哪一周、还剩几次。不做批量补归档。

## 派生值（不存储）

| 值 | 算法 |
|---|---|
| 卡片总用时 | 重叠天数 × 480，`startedAt`→`completedAt`（或今天） |
| 逾期 | `!completedAt && plannedEnd != null && today > plannedEnd` |
| 实际跨度 | `startedAt ? [startedAt, completedAt ?? 今天] : null` |
| 按期 | `plannedEnd == null ? 不计入分母 : completedAt.date <= plannedEnd` |
| 个人区间用时 | 该成员所有卡片与区间重叠天数之和 × 480 |
| 个人汇总数据源 | 当前 `state.json` + 全部 `archive/*.json` 合并，按卡片 `id` 去重（同 id 取 `updatedAt` 更新的那份快照） |