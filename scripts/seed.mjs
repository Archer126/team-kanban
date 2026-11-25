// 生成一份演示数据：本周看板 + 若干历史归档。

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../server/store/store.js';
import * as t from '../server/lib/time.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '..', 'data');

const team = JSON.parse(await fs.readFile(path.join(DATA, 'team.json'), 'utf8'));
const ids = team.members.map((m) => m.id);
const id = (i) => ids[i % ids.length];

await fs.rm(path.join(DATA, 'state.json'), { force: true });
await fs.rm(path.join(DATA, 'archive'), { recursive: true, force: true });
await fs.rm(path.join(DATA, 'backups'), { recursive: true, force: true });

const store = await new Store(DATA).init({ seedTeam: team });
const now = t.nowIso();
const todayStr = t.today();

let order = 0;
const mk = (over) => ({
  id: `c-${String(++order).padStart(3, '0')}`,
  title: '', description: '', acceptanceCriteria: '',
  owner: id(0),
  status: 'todo', priority: 'normal', order: order,
  plannedStart: null, plannedEnd: null,
  createdBy: id(0), createdAt: now, updatedAt: now,
  startedAt: null, completedAt: null,
  carryOverFrom: null, deletedAt: null, deletedBy: null,
  ...over,
});

const { start: wStart, end: wEnd } = t.weekRange(store.state.week);
const d = (offset) => t.addDays(wStart, offset);
const at = (dayOffset, hour = 9) => `${d(dayOffset)}T${String(hour).padStart(2, '0')}:00:00+08:00`;

const cards = [
  mk({ title: '对账脚本重写', owner: id(0), status: 'in_progress', priority: 'high',
       acceptanceCriteria: '差异表能复现最近 7 天的对账结果，异常行有明确归类。',
       description: '把日终对账从存储过程挪到脚本。',
       plannedStart: d(1), plannedEnd: d(4), startedAt: at(1) }),
  mk({ title: '供应商接口评估', owner: id(1), status: 'in_review',
       acceptanceCriteria: '给出三家供应商的对比，并推荐一家及理由。',
       plannedStart: d(0), plannedEnd: d(3), startedAt: at(0) }),
  mk({ title: '周报模板打磨', owner: id(2), status: 'in_progress',
       acceptanceCriteria: '模板能覆盖完成/顺延/风险三块，且有填写说明。',
       plannedStart: d(0), plannedEnd: d(4), startedAt: at(1) }),
  mk({ title: '月报数据汇总', owner: id(3), status: 'done',
       acceptanceCriteria: '与上月口径一致，数字可追溯到明细。',
       plannedStart: d(0), plannedEnd: d(2), startedAt: at(0), completedAt: at(1, 17) }),
  mk({ title: '登录鉴权调研', owner: id(4), status: 'todo', priority: 'high',
       acceptanceCriteria: '列出三种方案的工作量与风险，给出建议。',
       plannedStart: d(3), plannedEnd: d(5) }),
  mk({ title: '压测环境扩容', owner: id(5), status: 'in_progress',
       acceptanceCriteria: '环境能扛住 500 并发，且监控到位。',
       plannedStart: d(0), plannedEnd: d(2), startedAt: at(1) }),
  mk({ title: '组件库整理', owner: id(6), status: 'todo',
       acceptanceCriteria: '重复组件合并，旧组件标注废弃。',
       plannedStart: d(2), plannedEnd: d(6) }),
  mk({ title: '接口文档补齐', owner: id(7), status: 'in_progress',
       acceptanceCriteria: '所有对外接口都有示例请求与返回。',
       plannedStart: d(0), plannedEnd: d(4), carryOverFrom: t.prevWeek(store.state.week),
       startedAt: at(1) }),
  mk({ title: '上线检查清单', owner: id(0), status: 'in_review',
       acceptanceCriteria: '清单可勾选，覆盖回滚与通知。',
       plannedStart: d(1), plannedEnd: d(3), startedAt: at(2) }),
  mk({ title: '客户反馈整理', owner: id(1), status: 'todo',
       acceptanceCriteria: '按主题归类，标注高频问题。',
       plannedStart: d(4), plannedEnd: d(6) }),
];

store.state.cards = cards;
store.state.log = [{ at: now, by: id(0), action: 'create', cardId: 'seed' }];
store.state.version = 10;
await fs.writeFile(path.join(DATA, 'state.json'), JSON.stringify(store.state, null, 2));

// 三份历史归档
const store2 = await new Store(DATA).init();
let week = store2.state.week;
for (let i = 1; i <= 3; i++) {
  week = t.prevWeek(week);
  const { start, end } = t.weekRange(week);
  const s1 = `${start}T09:00:00+08:00`;
  const f1 = `${t.addDays(start, 1)}T17:00:00+08:00`;
  const s2 = `${t.addDays(start, 2)}T09:00:00+08:00`;
  const f2 = `${t.addDays(start, 3)}T16:00:00+08:00`;
  const arc = {
    week,
    weekStartsOn: start,
    archivedAt: t.addDays(end, 1) + 'T00:03:00+08:00',
    archivedBy: id(i),
    cards: [
      mk({ id: `h-${i}-1`, title: `第 ${i} 周的已完成事项`, owner: id(0), status: 'done',
           completedAt: f1, startedAt: s1, acceptanceCriteria: '完成并通过验收。' }),
      mk({ id: `h-${i}-2`, title: `第 ${i} 周的协同事宜`, owner: id(1), status: 'done',
           completedAt: f2, startedAt: s2, acceptanceCriteria: '对接完成。' }),
    ],
    log: [],
    summary: {
      completed: 2,
      carriedOver: 0,
      totalMinutes: 4 * 480,
      byMember: {
        [id(0)]: { completed: 1, inProgress: 0, minutes: 2 * 480 },
        [id(1)]: { completed: 1, inProgress: 0, minutes: 2 * 480 },
      },
    },
    report: {
      body: `第 ${i} 周复盘：按计划推进，无重大风险。`,
      risks: '暂无。',
      nextWeek: '继续推进主线。',
      writtenBy: id(i),
      writtenAt: t.addDays(end, 1) + 'T00:06:00+08:00',
    },
  };
  await fs.writeFile(path.join(DATA, 'archive', `${week}.json`), JSON.stringify(arc, null, 2));
}

console.log(`已生成演示数据：${cards.length} 张本周卡片，3 份归档。`);
console.log(`当前周：${store.state.week}`);