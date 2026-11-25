import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateCard, validateAcceptanceCriteria, assertEditable, applyStatusChange,
  minutesInRange, cardSpanMinutes, isOverdue, onTime,
  memberSummary, weekSummary, DomainError, coveredDays, minutesByCard,
} from '../lib/domain.js';

const members = new Set(['m-a', 'm-b']);

const card = (over = {}) => ({
  id: 'c1', title: 'T', acceptanceCriteria: 'AC', owner: 'm-a',
  status: 'todo', priority: 'normal',
  plannedStart: null, plannedEnd: null,
  createdAt: '2026-11-20T09:00:00+08:00',
  updatedAt: '2026-11-20T09:00:00+08:00',
  startedAt: null, completedAt: null,
  carryOverFrom: null, deletedAt: null, deletedBy: null,
  ...over,
});

test('创建时完成标准必填', () => {
  assert.throws(
    () => validateCard({ title: 'T', acceptanceCriteria: '   ', owner: 'm-a' }, members),
    (e) => e instanceof DomainError && e.status === 422,
  );
  assert.equal(validateCard({ title: 'T', acceptanceCriteria: 'AC', owner: 'm-a' }, members), true);
});

test('负责人必须是成员', () => {
  assert.throws(
    () => validateCard({ title: 'T', acceptanceCriteria: 'AC', owner: 'm-x' }, members),
    DomainError,
  );
});

test('计划周期起止顺序', () => {
  assert.throws(
    () => validateCard({
      title: 'T', acceptanceCriteria: 'AC', owner: 'm-a',
      plannedStart: '2026-11-28', plannedEnd: '2026-11-24',
    }, members),
    DomainError,
  );
});

test('完成标准不能清空', () => {
  assert.throws(() => validateAcceptanceCriteria(''), DomainError);
  assert.equal(validateAcceptanceCriteria('新的标准'), '新的标准');
});

test('已完成卡片不可改完成标准', () => {
  const done = card({ status: 'done', completedAt: '2026-11-24T10:00:00+08:00' });
  assert.throws(() => assertEditable(done, { acceptanceCriteria: 'x' }), (e) => e.status === 409);
  assert.doesNotThrow(() => assertEditable(done, { title: '新标题' }));
  assert.doesNotThrow(() => assertEditable(card({ status: 'in_progress' }), { acceptanceCriteria: 'x' }));
});

test('点"开始"进入进行中时记录实际开始', () => {
  const c = card();
  applyStatusChange(c, 'in_progress', '2026-11-24T09:00:00+08:00');
  assert.equal(c.startedAt, '2026-11-24T09:00:00+08:00');
  assert.equal(c.completedAt, null);
});

test('开始时间只记首次，不会被后续流转覆盖', () => {
  const c = card();
  applyStatusChange(c, 'in_progress', '2026-11-24T09:00:00+08:00');
  applyStatusChange(c, 'in_review', '2026-11-25T09:00:00+08:00');
  applyStatusChange(c, 'in_progress', '2026-11-26T09:00:00+08:00');
  assert.equal(c.startedAt, '2026-11-24T09:00:00+08:00');
});

test('点"完成"记录实际完成', () => {
  const c = card({ status: 'in_progress', startedAt: '2026-11-24T09:00:00+08:00' });
  applyStatusChange(c, 'done', '2026-11-26T18:00:00+08:00');
  assert.equal(c.completedAt, '2026-11-26T18:00:00+08:00');
  assert.equal(c.startedAt, '2026-11-24T09:00:00+08:00');
});

test('从未开始的卡片直接完成时，开始时间补为完成时刻', () => {
  const c = card();
  applyStatusChange(c, 'done', '2026-11-26T18:00:00+08:00');
  assert.equal(c.startedAt, '2026-11-26T18:00:00+08:00');
  assert.equal(c.completedAt, '2026-11-26T18:00:00+08:00');
});

test('从已完成拖回，清空实际完成但保留实际开始', () => {
  const c = card({ status: 'done', startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-26T18:00:00+08:00' });
  applyStatusChange(c, 'in_progress', '2026-11-27T09:00:00+08:00');
  assert.equal(c.completedAt, null);
  assert.equal(c.startedAt, '2026-11-24T09:00:00+08:00');
});

test('未开始的卡片没有用时', () => {
  assert.equal(minutesInRange(card(), '2026-11-23', '2026-11-29'), 0);
  assert.equal(cardSpanMinutes(card()), 0);
});

test('用时按"实际开始→实际完成"算，跨周不重复全额计数', () => {
  // 11-24 开始，11-27 完成：4 个自然日
  const c = card({ startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-27T18:00:00+08:00' });
  assert.equal(cardSpanMinutes(c), 4 * 480);
  // 本周（11-23~11-29）全部 4 天
  assert.equal(minutesInRange(c, '2026-11-23', '2026-11-29'), 4 * 480);
  // 上一周（11-16~11-22）没有任何重叠
  assert.equal(minutesInRange(c, '2026-11-16', '2026-11-22'), 0);
});

test('跨周的卡片在两周各自只算重叠部分', () => {
  // 从 11-21（上周末）做到 11-25（本周）
  const c = card({ startedAt: '2026-11-21T09:00:00+08:00', completedAt: '2026-11-25T18:00:00+08:00' });
  // 上周 11-21、11-22 = 2 天
  assert.equal(minutesInRange(c, '2026-11-16', '2026-11-22'), 2 * 480);
  // 本周 11-23~11-25 = 3 天
  assert.equal(minutesInRange(c, '2026-11-23', '2026-11-29'), 3 * 480);
});

test('未完成的卡片按到今天计', () => {
  const c = card({ status: 'in_progress', startedAt: '2026-11-24T09:00:00+08:00' });
  assert.equal(minutesInRange(c, '2026-11-23', '2026-11-29', '2026-11-26'), 3 * 480);
});

// ---------- 人天折算 ----------

test('coveredDays：区间内覆盖的每一天', () => {
  const c = card({ startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-26T18:00:00+08:00' });
  assert.deepEqual(coveredDays(c, '2026-11-23', '2026-11-29'),
    ['2026-11-24', '2026-11-25', '2026-11-26']);
  assert.deepEqual(coveredDays(c, '2026-11-16', '2026-11-22'), []);
  assert.deepEqual(coveredDays(c, '2026-11-25', '2026-11-29'),
    ['2026-11-25', '2026-11-26']);
  assert.deepEqual(coveredDays(card(), '2026-11-23', '2026-11-29'), []);
});

test('人天折算：同一天做两张卡，各得 4 小时', () => {
  const a = card({ id: 'a', startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-24T18:00:00+08:00' });
  const b = card({ id: 'b', startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-24T18:00:00+08:00' });
  const m = minutesByCard([a, b], '2026-11-23', '2026-11-29');
  assert.equal(m.get('a'), 240);
  assert.equal(m.get('b'), 240);
});

test('人天折算：同一天做三张卡，各得 1/3 天', () => {
  const mk = (id) => card({ id, startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-24T18:00:00+08:00' });
  const m = minutesByCard([mk('a'), mk('b'), mk('c')], '2026-11-23', '2026-11-29');
  assert.equal(m.get('a'), 160);
  assert.equal(m.get('b'), 160);
  assert.equal(m.get('c'), 160);
  // 当天合计恰好 = 8 小时
  assert.equal([...m.values()].reduce((s, v) => s + v, 0), 480);
});

test('人天折算：不同人的卡互不挤占', () => {
  const a = card({ id: 'a', owner: 'm-a', startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-24T18:00:00+08:00' });
  const b = card({ id: 'b', owner: 'm-b', startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-24T18:00:00+08:00' });
  const m = minutesByCard([a, b], '2026-11-23', '2026-11-29');
  assert.equal(m.get('a'), 480);
  assert.equal(m.get('b'), 480);
});

test('人天折算：多天卡按天分摊，不超额', () => {
  // 一张 3 天的卡 + 一张只在第 2 天的卡
  const a = card({ id: 'a', startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-26T18:00:00+08:00' });
  const b = card({ id: 'b', startedAt: '2026-11-25T09:00:00+08:00', completedAt: '2026-11-25T18:00:00+08:00' });
  const m = minutesByCard([a, b], '2026-11-23', '2026-11-29');
  // a：11-24 独占 8h，11-25 与 b 各 4h，11-26 独占 8h = 20h
  assert.equal(m.get('a'), 20 * 60);
  // b：11-25 一半 = 4h
  assert.equal(m.get('b'), 4 * 60);
  // 合计 24h ≤ 3 天 × 8h
  assert.ok([...m.values()].reduce((s, v) => s + v, 0) <= 3 * 480);
});

test('人天折算：单人合计不超过区间天数 × 8h', () => {
  // 一周内一个人开 5 张卡，全都覆盖整周
  const cards = Array.from({ length: 5 }, (_, i) => card({
    id: `k${i}`, startedAt: '2026-11-23T09:00:00+08:00', completedAt: '2026-11-29T18:00:00+08:00',
  }));
  const m = minutesByCard(cards, '2026-11-23', '2026-11-29');
  const total = [...m.values()].reduce((s, v) => s + v, 0);
  assert.equal(total, 7 * 480, `实际 ${total / 60}h，应恰好 56h`);
});

test('memberSummary 与明细同口径：各行相加等于汇总', () => {
  const cards = [
    card({ id: 'a', owner: 'm-a', startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-26T18:00:00+08:00' }),
    card({ id: 'b', owner: 'm-a', startedAt: '2026-11-25T09:00:00+08:00' }),
  ];
  const s = memberSummary(cards, 'm-a', '2026-11-23', '2026-11-29', '2026-11-25');
  const perCard = minutesByCard(cards, '2026-11-23', '2026-11-29', '2026-11-25');
  const sum = [...perCard.values()].reduce((x, v) => x + v, 0);
  assert.equal(s.minutes, sum);
});

test('逾期：无 plannedEnd 恒否', () => {
  assert.equal(isOverdue(card({ plannedEnd: null }), '2026-11-25'), false);
  assert.equal(isOverdue(card({ plannedEnd: '2026-11-24' }), '2026-11-25'), true);
  assert.equal(isOverdue(card({ plannedEnd: '2026-11-24', completedAt: '2026-11-24T10:00:00+08:00' }), '2026-11-25'), false);
});

test('按期：无 plannedEnd 返回 null', () => {
  assert.equal(onTime(card({ completedAt: null })), null);
  assert.equal(onTime(card({ completedAt: '2026-11-24T10:00:00+08:00', plannedEnd: null })), null);
  assert.equal(onTime(card({ completedAt: '2026-11-24T10:00:00+08:00', plannedEnd: '2026-11-24' })), true);
  assert.equal(onTime(card({ completedAt: '2026-11-25T10:00:00+08:00', plannedEnd: '2026-11-24' })), false);
});

test('memberSummary：按完成状态与区间统计', () => {
  const cards = [
    card({ id: 'c1', owner: 'm-a', status: 'done',
      startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-25T10:00:00+08:00',
      plannedEnd: '2026-11-25' }),
    card({ id: 'c2', owner: 'm-a', status: 'in_progress', startedAt: '2026-11-24T09:00:00+08:00' }),
  ];
  const s = memberSummary(cards, 'm-a', '2026-11-23', '2026-11-29', '2026-11-25');
  assert.equal(s.completed, 1);
  assert.equal(s.inProgress, 1);
  assert.equal(s.onTimeSample, 1);
  assert.equal(s.onTimeHit, 1);
  assert.ok(s.minutes > 0);
});

test('weekSummary：顺延与分人统计', () => {
  const cards = [
    card({ id: 'c1', owner: 'm-a', status: 'done',
      startedAt: '2026-11-24T09:00:00+08:00', completedAt: '2026-11-24T18:00:00+08:00' }),
    card({ id: 'c2', owner: 'm-b', status: 'in_progress', startedAt: '2026-11-25T09:00:00+08:00' }),
    card({ id: 'c3', owner: 'm-a', status: 'todo', carryOverFrom: '2026-W47' }),
  ];
  const s = weekSummary(cards, '2026-W48', '2026-11-23', '2026-11-29', '2026-11-25');
  assert.equal(s.completed, 1);
  assert.equal(s.carriedOver, 2);
  assert.ok(s.totalMinutes > 0);
  assert.ok(s.byMember['m-a'].minutes > 0);
  assert.ok(s.byMember['m-b'].minutes > 0);
});