// 生成一份压力测试数据：2025-06 起至今，每周每人至少 3 张卡片，覆盖全部状态。
// 专门混入长文本、换行、特殊字符、超长无空格串，用来测渲染与滚动。
//
// 用法：node scripts/gen-load-test.mjs
// 会覆盖 data/state.json 与 data/archive/，请先自行备份。

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as t from '../server/lib/time.js';
import { weekSummary, STATUSES } from '../server/lib/domain.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '..', 'data');
const START_MONDAY = '2025-06-02'; // 2025 年 6 月的第一个周一

// ---------- 确定性随机 ----------

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20251124);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

// ---------- 文案素材 ----------

const NORMAL_TITLES = [
  '对账脚本重写', '供应商接口评估', '周报模板打磨', '月报数据汇总',
  '登录鉴权调研', '压测环境扩容', '组件库整理', '接口文档补齐',
  '上线检查清单', '客户反馈整理', '灰度发布方案', '埋点字段梳理',
  '缓存穿透排查', '批量导入优化', '权限矩阵调整', '监控告警收敛',
  '数据看板改版', '移动端适配评审', '导出格式统一', '定时任务迁移',
  '日志分级治理', '配置中心接入', '慢查询优化', '发布流程复盘',
  '测试用例补全', '异常重试策略', '多租户隔离', '消息队列选型',
  '备份恢复演练', '依赖升级评估',
];

const NORMAL_DESCS = [
  '把日终对账从存储过程挪到脚本。',
  '先做调研，给结论，不动线上。',
  '',
  '和业务方对齐口径后再动手。',
  '涉及三处调用方，需同步通知。',
  '本周目标是把方案定下来。',
  '',
  '依赖上游接口，等对方确认。',
];

const NORMAL_CRITERIA = [
  '差异表能复现最近 7 天的对账结果，异常行有明确归类。',
  '给出三家供应商的对比，并推荐一家及理由。',
  '模板能覆盖完成/顺延/风险三块，且有填写说明。',
  '与上月口径一致，数字可追溯到明细。',
  '环境能扛住 500 并发，且监控到位。',
  '重复组件合并，旧组件标注废弃。',
  '所有对外接口都有示例请求与返回。',
  '清单可勾选，覆盖回滚与通知。',
  '按主题归类，标注高频问题。',
  '灰度比例可配置，回滚一条命令完成。',
];

const LONG_TEXT_600 = `这份说明比较长，用来验证长段落在卡片、弹窗与只读详情里的排版是否稳定。
第一段：背景。历史上这个模块的口径换过三次，每次都没留迁移说明，导致现在的数字对不上。
第二段：目标。这一次要把口径固化下来，并且写清楚每个字段的来源与更新频率，任何人接手都能看懂。
第三段：约束。不能停线上服务，不能在业务高峰期做全量重算，所有变更需要可回滚。
第四段：验收。抽查最近 30 天的数据，与人工核算结果一致；口径文档评审通过；回滚演练一次。
第五段：风险。上游三个系统的时间字段精度不一致，有的到秒，有的到天，需要统一到天。`;

const LONG_TITLE = '把历史上分散在四个存储过程、两个定时任务和一份手工 Excel 里的对账逻辑彻底收敛为一个可测试、可回滚、带完整口径说明的对账服务';

const URL_TOKEN = 'https://internal.example.com/wiki/display/OPS/%E5%AF%B9%E8%B4%A6%E5%8F%A3%E5%BE%84%E8%AF%B4%E6%98%8E%E4%B8%8E%E5%8E%86%E5%8F%B2%E5%8F%98%E6%9B%B4%E8%AE%B0%E5%BD%95-a-very-long-unbroken-token-that-tests-overflow-1234567890';

const SPECIAL_TEXTS = [
  '<script>alert("xss")</script>',
  '含 & < > " \' 的文本，看看是否被正确转义',
  '{% templating %} ${interpolation} {{ mustache }}',
  'emoji：🎯🔥✅⚠️ 和中文混排',
  '   前后有空格与制表符\t\t结束   ',
  '百分号 100% 与反斜杠 C:\\temp\\file.txt',
];

// ---------- 卡片构造 ----------

let seq = 0;
const today = t.today();
const currentWeek = t.currentWeek();

function isoAt(dateStr, hour = 9, minute = 0) {
  return `${dateStr}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`;
}

function makeCard({ weekStart, owner, status, index, special, specialIndex = 0 }) {
  seq += 1;
  const id = `c-${String(seq).padStart(5, '0')}`;
  const day = (n) => t.addDays(weekStart, n);

  let title = pick(NORMAL_TITLES);
  let description = pick(NORMAL_DESCS);
  let acceptanceCriteria = pick(NORMAL_CRITERIA);

  if (special === 'long-title') title = LONG_TITLE;
  if (special === 'long-text') { description = LONG_TEXT_600; acceptanceCriteria = LONG_TEXT_600; }
  if (special === 'url') { description = `参考：${URL_TOKEN}`; title = '超长链接不换行测试'; }
  if (special === 'special-chars') {
    // 固定用行内序号挑，保证每周都出现脚本标签、实体符、emoji 各组
    title = SPECIAL_TEXTS[specialIndex % SPECIAL_TEXTS.length];
    description = SPECIAL_TEXTS.map((s) => `· ${s}`).join('\n');
    acceptanceCriteria = SPECIAL_TEXTS[1] + '\n' + SPECIAL_TEXTS[3];
  }
  if (special === 'multiline') {
    description = '步骤：\n1. 备份\n2. 重算\n3. 比对\n\n注意：\n- 不要在高峰期\n- 保留中间结果';
    acceptanceCriteria = '1. 备份可恢复\n2. 重算结果与人工一致\n3. 中间结果保留 7 天';
  }

  const created = isoAt(day(0), 9, 10);
  const priority = special ? 'high' : pick(['high', 'normal', 'normal', 'low']);
  const started = status === 'todo' ? null : isoAt(day(1 + (index % 2)), 9, 30);
  const completed = status === 'done' ? isoAt(day(2 + (index % 3)), 17, 0) : null;

  // 计划周期：有的没设、有的只设开始、有的只设截止、有的正常。
  // "逾期"靠把截止日放到过去实现，但开始日必须仍早于截止日——
  // 校验规则不允许倒置，生成器造的假数据也要守同一条。
  let plannedStart = null; let plannedEnd = null;
  const kind = index % 4;
  if (kind === 0) { plannedStart = day(0); plannedEnd = day(4); }
  else if (kind === 1) { plannedEnd = day(3); }
  else if (kind === 2) { plannedStart = day(1); }
  else if (status !== 'done') { plannedStart = day(-7); plannedEnd = day(-3); } // 逾期

  return {
    id,
    title,
    description,
    acceptanceCriteria,
    owner,
    status,
    priority,
    order: index,
    plannedStart,
    plannedEnd,
    createdBy: owner,
    createdAt: created,
    updatedAt: completed || started || created,
    startedAt: started,
    completedAt: completed,
    carryOverFrom: null,
    deletedAt: null,
    deletedBy: null,
  };
}

const SPECIAL_CYCLE = [null, null, null, 'multiline', null, 'special-chars', null, 'url', null, 'long-title', null, 'long-text'];

// ---------- 主流程 ----------

// 服务会把 state 全量缓存在内存里，任何外部改文件都会被它覆盖。
// 所以必须先停服务，否则生成完的数据一被写入就没了。
const PORT = Number(process.env.PORT || 8787);
const alive = await fetch(`http://localhost:${PORT}/api/bootstrap`).then(() => true).catch(() => false);
if (alive) {
  console.error(`检测到服务仍在运行（端口 ${PORT}）。`);
  console.error('它会把内存里的旧数据写回磁盘，覆盖刚生成的数据。');
  console.error('请先停掉服务再运行本脚本。');
  process.exit(1);
}

const team = JSON.parse(await fs.readFile(path.join(DATA, 'team.json'), 'utf8'));
const members = team.members.map((m) => m.id);

// 从 2025-06 第一个周一，枚举到当前周（不含）
const weeks = [];
for (let w = t.weekId(START_MONDAY); w < currentWeek; w = t.nextWeek(w)) weeks.push(w);

await fs.rm(path.join(DATA, 'archive'), { recursive: true, force: true });
await fs.mkdir(path.join(DATA, 'archive'), { recursive: true });
await fs.rm(path.join(DATA, 'backups'), { recursive: true, force: true });
await fs.mkdir(DATA + '/backups', { recursive: true });

// 顺延池：上一周未完成、带到本周的卡
let carried = [];

const stats = { weeks: weeks.length, archivedCards: 0, distinctCards: 0, carried: 0 };

for (const [wi, week] of weeks.entries()) {
  const { start, end } = t.weekRange(week);
  const cards = [];

  // 1) 本周每人的新卡
  for (const [mi, owner] of members.entries()) {
    for (let k = 0; k < 3; k += 1) {
      // 状态轮转，保证每周都四态齐全
      const status = STATUSES[(mi + k + wi) % STATUSES.length];
      const special = SPECIAL_CYCLE[(wi + mi + k) % SPECIAL_CYCLE.length];
      cards.push(makeCard({ weekStart: start, owner, status, index: mi * 3 + k, special, specialIndex: wi + mi + k }));
    }
  }

  // 2) 上周顺延过来的卡（同 id，改计划日期，carryOverFrom 保留最早来源）
  for (const inc of carried) {
    const c = structuredClone(inc);
    if (!c.carryOverFrom) c.carryOverFrom = t.prevWeek(week);
    const { start: ws } = t.weekRange(week);
    if (c.plannedStart) c.plannedStart = t.addDays(ws, 0);
    if (c.plannedEnd) c.plannedEnd = t.addDays(ws, 4);
    c.updatedAt = isoAt(t.addDays(ws, 1), 10, 0);
    cards.push(c);
  }

  // 3) 决定下周谁顺延、谁在本周收尾（必须在算 summary 之前，
  //    否则归档统计会跟卡片实际状态对不上）
  //
  //    每张卡最多顺延两周。不设上限的话，同一张 2025 年 6 月开的卡会一路
  //    "进行中"到今天，按"未完成算到今天"的规则，个人看板会算出几千小时的假工时。
  const eligible = cards
    .filter((c) => c.status !== 'done' && (c.carryCount ?? 0) < 2)
    .slice(0, 3);
  const carriedIds = new Set(eligible.map((c) => c.id));
  carried = eligible.map((c) => {
    const n = structuredClone(c);
    n.carryCount = (n.carryCount ?? 0) + 1;
    return n;
  });
  stats.carried += carried.length;

  for (const c of cards) {
    if (c.status === 'done' || carriedIds.has(c.id)) continue;
    // 剩下的未完成卡在本周内收尾，避免"永远进行中"污染区间统计
    c.status = 'done';
    c.completedAt = isoAt(t.addDays(end, -1), 17, 0);
    c.updatedAt = c.completedAt;
  }

  // 4) 计算本周归档快照
  const summary = weekSummary(cards, week, start, end, end);
  const arc = {
    week,
    weekStartsOn: start,
    archivedAt: `${t.addDays(end, 1)}T00:03:00+08:00`,
    archivedBy: members[wi % members.length],
    cards,
    log: [],
    summary,
    report: {
      body: `本周按计划推进。完成 ${summary.completed} 项，顺延 ${summary.carriedOver} 项。`,
      risks: wi % 5 === 0 ? '上游接口延迟，可能影响下周排期。' : '',
      nextWeek: '继续推进主线，处理顺延事项。',
      writtenBy: members[wi % members.length],
      writtenAt: `${t.addDays(end, 1)}T00:06:00+08:00`,
    },
  };
  await fs.writeFile(path.join(DATA, 'archive', `${week}.json`), JSON.stringify(arc, null, 2), 'utf8');
  stats.archivedCards += cards.length;
}

// ---------- 当前周 ----------

const cur = t.weekRange(currentWeek);
const current = [];
for (const [mi, owner] of members.entries()) {
  for (let k = 0; k < 3; k += 1) {
    const status = STATUSES[(mi + k) % STATUSES.length];
    const special = SPECIAL_CYCLE[(mi * 3 + k) % SPECIAL_CYCLE.length];
    current.push(makeCard({ weekStart: cur.start, owner, status, index: mi * 3 + k, special, specialIndex: mi + k }));
  }
}
// 带一张必然逾期的卡和一张多次顺延卡，便于验证徽标
current.push({
  ...makeCard({ weekStart: cur.start, owner: members[0], status: 'in_progress', index: 30 }),
  title: '逾期演示：上线检查清单',
  plannedStart: t.addDays(cur.start, -10),
  plannedEnd: t.addDays(cur.start, -5),
});
current.push({
  ...makeCard({ weekStart: cur.start, owner: members[1], status: 'in_progress', index: 31 }),
  title: '多次顺延演示：接口文档补齐',
  carryOverFrom: t.prevWeek(t.prevWeek(currentWeek)),
});

// 本周板显式铺一组边界文本卡：人工验收时一眼能看到，
// 不必去归档里翻。每种特殊字符一张，状态也错开。
const EXTRA = [
  { title: '<script>alert("xss")</script>', status: 'todo' },
  { title: '含 & < > " \' 的文本，看看是否被正确转义', status: 'in_progress' },
  { title: 'emoji：🎯🔥✅⚠️ 和中文混排', status: 'in_review' },
  { title: '   前后有空格与制表符\t\t结束   ', status: 'done' },
  { title: '百分号 100% 与反斜杠 C:\\temp\\file.txt', status: 'todo' },
  { title: '{% templating %} ${interpolation} {{ mustache }}', status: 'in_progress' },
];
for (const [i, e] of EXTRA.entries()) {
  current.push({
    ...makeCard({ weekStart: cur.start, owner: members[i % members.length], status: e.status, index: 40 + i }),
    title: e.title,
    description: `边界文本演示 ${i + 1}：\n第一行\n第二行\t带制表符\n\n最后一行`,
    acceptanceCriteria: `完成标准同样混合特殊字符：${e.title}`,
  });
}

const state = {
  version: 1000,
  week: currentWeek,
  weekStartsOn: cur.start,
  openedAt: isoAt(cur.start, 9, 0),
  cards: current,
  log: [{ at: isoAt(cur.start, 9, 5), by: members[0], action: 'create', cardId: current[0].id }],
};
await fs.writeFile(path.join(DATA, 'state.json'), JSON.stringify(state, null, 2), 'utf8');

// ---------- 报告 ----------

stats.distinctCards = seq;
stats.currentCards = current.length;
const files = await fs.readdir(path.join(DATA, 'archive'));
let bytes = 0;
for (const f of files) bytes += (await fs.stat(path.join(DATA, 'archive', f))).size;
const stateSize = (await fs.stat(path.join(DATA, 'state.json'))).size;

console.log('—— 压力测试数据已生成 ——');
console.log(`归档周数      ${stats.weeks}`);
console.log(`归档文件      ${files.length} 个，共 ${(bytes / 1024 / 1024).toFixed(2)} MB`);
console.log(`归档内卡片    ${stats.archivedCards} 张（含顺延重复）`);
console.log(`不同卡片      ${stats.distinctCards} 张`);
console.log(`顺延次数      ${stats.carried}`);
console.log(`本周在看板    ${stats.currentCards} 张，state.json ${(stateSize / 1024).toFixed(1)} KB`);
console.log(`覆盖区间      ${t.weekRange(weeks[0]).start} ~ ${cur.end}`);
