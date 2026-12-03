# 团队工作看板

一个给 8 到 10 人小队用的周看板：看板流转、每周归档成只读快照、个人工作汇总。
**零 npm 依赖、无构建步骤、无数据库**，一个 Node 进程加一堆 JSON 文件就能跑。

![本周看板](docs/screenshots/01-board.webp)

## 为什么是它

很多看板工具的复杂度来自它们要服务组织：权限、多项目、集成、报表。
小团队真正需要的是「这周谁在做什么、做完没有、上周还剩什么」，以及一份能直接粘进大模型去写周报的原始材料。

所以这个项目刻意做了减法：

- **没有构建链**。原生 ES modules 直接跑，改一行 CSS 刷新即见，不需要 watch、不需要打包。
- **没有数据库**。数据就是 `data/` 下的 JSON 文件，备份等于 `cp -r`，迁移等于拷目录，出问题可以用任何编辑器打开看。
- **没有框架**。服务端只用 `node:http`、`node:fs`、`node:crypto`；前端自己写了一个 19 行的 `el()` 建 DOM。服务端加前端的 JS 与 CSS 合计不到 3900 行。
- **不做账号体系**。身份是「打开页面时说自己是谁」，属于团队互信边界内的事实，服务端如实留痕但不当权限用。
- **不替你写周报**。清单只做确定性分组，措辞交给大模型或者你自己。

代价是：它只适合内网、单进程、一个团队。

## 快速开始

需要 Node 20 或更高版本，不需要 `npm install`。

```bash
git clone https://github.com/Archer126/team-kanban.git && cd team-kanban
npm start                    # → http://localhost:8787
```

首次打开会让你选「我是谁」（这个选择存在你自己的浏览器里）。仓库自带的演示数据是 8 位虚构成员、32 张卡片、77 份历史归档，其中特意混入了 XSS 字符串、emoji、超长标题、模板语法、前后空格等边界数据，方便看渲染和转义的表现。

想从空看板开始：

```bash
rm data/state.json && rm -rf data/archive/*   # 首次启动自动建当前周的空看板
```

想要一份压测规模的演示数据（会覆盖现有数据）：

```bash
npm run seed        # 一周看板 + 若干历史归档
npm run seed:load   # 上千张卡，用来看长列、滚动和性能
```

## 界面

### 本周看板

四列固定：未开始 / 进行中 / 待讨论 / 已完成。卡片可以拖到任意列，也可以点卡片上的「开始」「完成」，或者用方向键左右移一列。整个列都是投放区，包括空列下方的空白。

逾期卡片整卡淡红底，顺延的卡带着「顺延自第 N 周」的来源标识。

![卡片详情](docs/screenshots/02-card-detail.webp)

「完成标准」是必填的，创建时非空、任何状态都不能清空、只有非「已完成」状态可以改。这个设计是为了让「待讨论」有东西可讨论：卡片做到什么程度算做完，得提前写下来。

![新建卡片](docs/screenshots/03-new-card.webp)

### 个人看板

按人汇总一件事项清单、用时和按期率。区间可选本周 / 本月 / 近 3 月 / 自定义。

![个人看板](docs/screenshots/04-summary.webp)

用时不需要任何人手填，由「实际开始 → 实际完成」推导，未完成按当前时刻计。折算的两个关键规则：

- 按与所选区间**重叠**的部分计算，跨周的卡不会在每周被重复全额计数。
- 同一个人同一天最多算 8 小时，当天并发的多张卡**按数量均分**。否则同时开几张卡就会把同一段时间重复计数，一周算出几百小时。

### 归档

每周结束归档一次，生成一份只读快照，未完成的卡顺延到新一周并保留原计划周期。

![历史归档](docs/screenshots/05-archive-list.webp)

归档后的周册可以在任意时间打开查看，包括当时的事项清单。

![归档详情](docs/screenshots/06-archive-detail.webp)

### 归档弹窗就是事项清单

这是整个产品最核心的一个决定：**归档弹窗的主体不是三个「本周总结 / 风险 / 下周计划」文本框，而是按状态分组好的 Markdown 清单**。

![事项清单](docs/screenshots/07-digest.webp)

按「本周完成 / 进行中 / 下周计划」三类罗列，附负责人、优先级、用时、完成标准和计划截止。点「复制清单」直接粘进大模型，让它提炼；点「下载 .md」存成文件；点「确认归档」才会真的写快照。

清单只做确定性分组、不改写措辞。用模板硬凑的「总结」只是把卡片标题换个说法，会把周报写虚；真正的提炼交给大模型或人。

### 深色模式与首次进入

跟随系统的 `prefers-color-scheme`，没有手动开关。

![深色模式](docs/screenshots/08-board-dark.webp)

![身份选择](docs/screenshots/09-identity-gate.webp)

## 数据在哪

全在 `data/` 下，都是普通 JSON：

| 路径 | 内容 |
|---|---|
| `data/team.json` | 成员名单，人工维护 |
| `data/state.json` | 当前周的全部状态 |
| `data/archive/<周>.json` | 每周一份只读快照 |
| `data/backups/` | 手动导出产生的整包备份 |

备份就是拷贝目录：

```bash
tar czf kanban-$(date +%F).tgz data
```

改成员名单直接编辑 `team.json`。`id` 用 `m-` 开头的小写英文，一旦有人建过卡就不要再改（卡片靠 `id` 认人），`name` 随意改，人数不限。

## 代码结构

```
server/
  index.js        HTTP 入口：静态托管 + 路由
  api.js          请求 → 领域操作；身份、乐观锁、归档只读
  store/store.js  内存态 + 串行写队列 + 原子落盘 + 归档事务
  lib/time.js     ISO 周、Asia/Shanghai 日期运算
  lib/domain.js   卡片校验、状态流转、全部派生统计
web/
  index.html
  css/tokens.css  设计 token（浅色/深色两套）
  css/app.css
  js/main.js      hash 路由、周尺、身份门
  js/api.js       前端 API 封装
  js/ui.js        DOM 工具、弹窗栈、日期字段、剪贴板
  js/period.js    周/月的展示口径
  js/digest.js    事项清单：按三类分组排版
  js/views/       board / cardDetail / summary / archive / digest
scripts/
  seed.mjs           演示数据
  gen-load-test.mjs  压测规模数据
  e2e-*.mjs          CDP 驱动的浏览器回归
deploy/               打包成离线部署 zip
docs/                 数据模型、视觉方向、ADR、截图
```

## 关键规则

- **归档即封死**：归档文件在 API 层没有写路径。
- **乐观锁**：按卡片局部写 + 版本号，冲突返回 409，不覆盖别人的修改。
- **原子落盘**：每次写先写临时文件再 `rename`，断电不会留下半个 JSON。
- **单进程**：没有文件锁，两个进程指向同一 `data/` 会互相覆盖。
- **无鉴权**：身份自称，服务端不验证，任何人都能自称任意成员。**仅限内网。**

## 测试

```bash
npm test                 # 109 项，node --test，零依赖
```

拖拽依赖真实浏览器的拖放通道，`node --test` 覆盖不到，用 CDP 驱动 Chrome 单独跑：

```bash
npm start &
npm run test:e2e           # 拖拽、方向键、提示位置（headless）
npm run test:e2e:digest    # 清单、复制、下载（有头，内部包了 xvfb-run）
npm run test:e2e:archive   # 归档确认框、弹窗栈
```

`test:e2e:archive` 守的是一个真出过的 bug：确认弹窗先关再 `resolve(true)`，关闭触发的 `onClose` 先把 Promise 兑现成 `false`，于是点「删除」毫无反应、刷新后卡片还在。`server/test/ui-modal.test.js` 用假 DOM 把这条钉住，同一条用例能精确复现旧 bug。

## 部署

内网服务器上只需要一个 Node 20+，没有依赖要装。`deploy/make-package.sh` 可以打一个自带 Node 运行时的离线 zip，服务器上解压即跑：

```bash
./deploy/make-package.sh          # → dist/team-kanban-<版本>-<日期>.zip
```

也可以直接从 Release 下载现成的包，不用自己打：

| 产物 | 适用 |
|---|---|
| `team-kanban-v<版本>.zip` | linux-x64，自带 Node 运行时 |
| `team-kanban-v<版本>-noruntime.zip` | 约 100 KB，目标机自备 Node 20+（arm64 用这个） |

详见 [deploy/README.md](deploy/README.md)。也可以用 systemd 直接跑，模板在 `deploy/template/deploy/kanban.service`。

**不建议**把 WSL 实例当正式部署目标（休眠即停、IP 会变）。

## 文档

- [CONTEXT.md](CONTEXT.md)：领域术语表（成员、卡片、用时、顺延、事项清单…）
- [docs/data-model.md](docs/data-model.md)：数据形状与约束
- [docs/design-direction.md](docs/design-direction.md)：视觉方向与设计 token
- [docs/adr/](docs/adr/)：架构决策记录（单进程、归档不可变、局部写 + 乐观锁）
- [CHANGELOG.md](CHANGELOG.md)：版本变更记录
- [docs/upgrade.md](docs/upgrade.md)：增量更新与回滚

## 许可

[MIT](LICENSE)
