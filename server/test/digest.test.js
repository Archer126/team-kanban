// 事项清单（复制去大模型的那份文本）的回归测试。
// 核心是分类口径要对、长文本不能打断清单结构、已删除卡不出现。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDigest, groupCards } from '../../web/js/digest.js';

const team = {
  teamName: '演示团队',
  members: [
    { id: 'm-a', name: '陈默' },
    { id: 'm-b', name: '林岚' },
    { id: 'm-c', name: '赵旬' },
  ],
};

const card = (over = {}) => ({
  id: 'c-1',
  title: '对账脚本重写',
  description: '',
  acceptanceCriteria: '差异表可复现',
  owner: 'm-a',
  status: 'todo',
  priority: 'normal',
  order: 0,
  plannedEnd: null,
  startedAt: null,
  completedAt: null,
  carryOverFrom: null,
  deletedAt: null,
  totalMinutes: 0,
  ...over,
});

test('分类：done→本周完成，in_progress/in_review→进行中，todo→下周计划', () => {
  const g = groupCards([
    card({ id: '1', status: 'done' }),
    card({ id: '2', status: 'in_progress' }),
    card({ id: '3', status: 'in_review' }),
    card({ id: '4', status: 'todo' }),
  ]);
  assert.equal(g.done.length, 1);
  assert.equal(g.doing.length, 2);
  assert.equal(g.next.length, 1);
});

test('分类：已删除的卡片不出现在任何一类', () => {
  const g = groupCards([
    card({ id: '1', status: 'done', deletedAt: '2026-11-24T10:00:00+08:00' }),
    card({ id: '2', status: 'todo' }),
  ]);
  assert.equal(g.done.length, 0);
  assert.equal(g.next.length, 1);
});

test('清单：标题、周序、三类小节都在', () => {
  const text = buildDigest({
    team,
    week: '2026-W48',
    cards: [
      card({ id: '1', title: '已完成的活', status: 'done', totalMinutes: 480 }),
      card({ id: '2', title: '在做的活', status: 'in_progress', totalMinutes: 240 }),
      card({ id: '3', title: '要做的活', status: 'todo' }),
    ],
  });
  assert.match(text, /演示团队/);
  assert.match(text, /11月第4周/);
  assert.match(text, /2026\.11\.23 - 2026\.11\.29/);
  assert.match(text, /## 一、本周完成（1）/);
  assert.match(text, /## 二、进行中（1）/);
  assert.match(text, /## 三、下周计划（1）/);
  assert.match(text, /已完成的活/);
  assert.match(text, /在做的活/);
  assert.match(text, /要做的活/);
  assert.match(text, /完成 1 · 进行中 1 · 下周计划 1/);
});

test('清单：按成员分组，成员顺序跟 team 一致', () => {
  const text = buildDigest({
    team,
    week: '2026-W48',
    cards: [
      card({ id: '1', title: '赵旬的活', owner: 'm-c', status: 'done' }),
      card({ id: '2', title: '陈默的活', owner: 'm-a', status: 'done' }),
    ],
  });
  const a = text.indexOf('### 陈默');
  const c = text.indexOf('### 赵旬');
  assert.ok(a > 0 && c > 0, '两人都应出现');
  assert.ok(a < c, '陈默在 team.members 里更靠前，应排在前面');
});

test('清单：同一人内按优先级排序，高在前', () => {
  const text = buildDigest({
    team,
    week: '2026-W48',
    cards: [
      card({ id: '1', title: '低优先', priority: 'low', status: 'done' }),
      card({ id: '2', title: '高优先', priority: 'high', status: 'done' }),
      card({ id: '3', title: '中优先', priority: 'normal', status: 'done' }),
    ],
  });
  assert.ok(text.indexOf('高优先') < text.indexOf('中优先'));
  assert.ok(text.indexOf('中优先') < text.indexOf('低优先'));
});

test('清单：多行标题压成一行，不打断条目结构', () => {
  const text = buildDigest({
    team,
    week: '2026-W48',
    cards: [card({
      title: '第一行\n第二行\n\n第三行',
      description: '描述第一行\n描述第二行',
      status: 'done',
    })],
  });
  // 条目行必须仍然以 "- " 打头，且标题里的换行被替换
  assert.match(text, /- 第一行 \/ 第二行 \/ 第三行/);
  assert.ok(!text.includes('- 第一行\n第二行'), '标题换行应被压平');
  assert.match(text, /说明：描述第一行 \/ 描述第二行/);
});

test('清单：特殊字符原样保留（这些是要喂给模型的原文）', () => {
  const titles = ['<script>alert("xss")</script>', '含 & < > " \' 的文本', 'emoji 🎯🔥 混排'];
  const text = buildDigest({
    team,
    week: '2026-W48',
    cards: titles.map((title, i) => card({ id: String(i), title, status: 'done' })),
  });
  for (const title of titles) assert.ok(text.includes(title), `应原样包含 ${title}`);
});

test('清单：只列优先级非「中」的标记，中档不写（与看板一致）', () => {
  const high = buildDigest({ team, week: '2026-W48', cards: [card({ priority: 'high', status: 'done' })] });
  const normal = buildDigest({ team, week: '2026-W48', cards: [card({ priority: 'normal', status: 'done' })] });
  assert.match(high, /优先级高/);
  assert.ok(!normal.includes('优先级'), '中档不写标记');
});

test('清单：顺延来源与逾期会标出来', () => {
  const text = buildDigest({
    team,
    week: '2026-W48',
    cards: [card({
      status: 'in_progress',
      carryOverFrom: '2026-W46',
      plannedEnd: '2026-11-20',   // 早于本周日 11-29
    })],
  });
  assert.match(text, /顺延自11月第2周/);
  assert.match(text, /已逾期/);
});

test('清单：已完成的卡不算逾期（哪怕计划截止已过）', () => {
  const text = buildDigest({
    team,
    week: '2026-W48',
    cards: [card({ status: 'done', completedAt: '2026-11-25T10:00:00+08:00', plannedEnd: '2026-11-20' })],
  });
  assert.ok(!text.includes('已逾期'));
});

test('清单：逾期基准日可用 asOf 覆盖', () => {
  const cards = [card({ status: 'todo', plannedEnd: '2026-11-26' })];
  const onSunday = buildDigest({ team, week: '2026-W48', cards });
  const onWednesday = buildDigest({ team, week: '2026-W48', cards, asOf: '2026-11-25' });
  assert.match(onSunday, /已逾期/, '按周日判，11-26 已过');
  assert.ok(!onWednesday.includes('已逾期'), '按 11-25 判，11-26 还没到');
});

test('清单：空周不报错，三类都给占位说明', () => {
  const text = buildDigest({ team, week: '2026-W48', cards: [] });
  assert.match(text, /本周没有完成的卡片/);
  assert.match(text, /本周没有在推进的卡片/);
  assert.match(text, /没有待开始的卡片/);
  assert.match(text, /完成 0 · 进行中 0 · 下周计划 0/);
});

test('清单：完成标准与说明会带出来（模型需要它才提炼得准）', () => {
  const text = buildDigest({
    team,
    week: '2026-W48',
    cards: [card({ status: 'done', acceptanceCriteria: '差异表可复现最近 7 天', description: '把存储过程挪到脚本' })],
  });
  assert.match(text, /完成标准：差异表可复现最近 7 天/);
  assert.match(text, /说明：把存储过程挪到脚本/);
});

test('清单：没有完成标准的卡不输出空的「完成标准：」行', () => {
  const text = buildDigest({
    team,
    week: '2026-W48',
    cards: [card({ status: 'done', acceptanceCriteria: '  ' })],
  });
  assert.ok(!text.includes('完成标准：'));
});

test('清单：进行中会给下周计划补一句顺延提示', () => {
  const text = buildDigest({
    team,
    week: '2026-W48',
    cards: [card({ id: '1', status: 'in_progress' }), card({ id: '2', status: 'todo' })],
  });
  assert.match(text, /进行中的 1 项会顺延继续/);
});
