import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../store/store.js';
import { createApi } from '../api.js';

const team = {
  teamName: '测试组', timezone: 'Asia/Shanghai',
  members: [{ id: 'm-a', name: '甲' }, { id: 'm-b', name: '乙' }],
};

async function setup() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kb-api-'));
  const store = await new Store(dir).init({ seedTeam: team });
  return { api: createApi(store), store, dir };
}

const base = { title: '写脚本', acceptanceCriteria: '能跑通' };

test('创建卡片需要身份', async () => {
  const { api } = await setup();
  await assert.rejects(() => api.createCard(base, null), (e) => e.status === 401);
  await assert.rejects(() => api.createCard(base, 'm-x'), (e) => e.status === 401);
});

test('创建卡片校验完成标准', async () => {
  const { api } = await setup();
  await assert.rejects(
    () => api.createCard({ title: 'x', acceptanceCriteria: ' ' }, 'm-a'),
    (e) => e.status === 422,
  );
  const { card } = await api.createCard(base, 'm-a');
  assert.equal(card.owner, 'm-a');
  assert.equal(card.status, 'todo');
  assert.equal(card.priority, 'normal');
  assert.equal(card.startedAt, null);
});

test('编辑卡片可以修改优先级', async () => {
  const { api, store } = await setup();
  const { card } = await api.createCard({ ...base, priority: 'low' }, 'm-a');
  assert.equal(card.priority, 'low');

  const high = await api.updateCard(card.id, { priority: 'high' }, 'm-a');
  assert.equal(high.card.priority, 'high');
  // 返回值还不够，必须确认真的落盘了
  assert.equal(store.snapshot().cards[0].priority, 'high');

  const normal = await api.updateCard(card.id, { priority: 'normal' }, 'm-a');
  assert.equal(normal.card.priority, 'normal');
  assert.equal(store.snapshot().cards[0].priority, 'normal');
});

test('卡片不再有标签、阻塞、用时流水字段', async () => {
  const { api } = await setup();
  const { card } = await api.createCard({ ...base, tags: ['x'], blocked: true }, 'm-a');
  assert.equal(card.tags, undefined);
  assert.equal(card.blocked, undefined);
  assert.equal(card.timeEntries, undefined);
});

test('开始：状态转进行中并记下实际开始', async () => {
  const { api } = await setup();
  const { card } = await api.createCard(base, 'm-a');
  assert.equal(card.startedAt, null);
  const r = await api.updateCard(card.id, { status: 'in_progress' }, 'm-a');
  assert.equal(r.card.status, 'in_progress');
  assert.ok(r.card.startedAt);
});

test('完成：记录实际完成，可算出用时跨度', async () => {
  const { api } = await setup();
  const { card } = await api.createCard(base, 'm-a');
  await api.updateCard(card.id, { status: 'in_progress' }, 'm-a');
  const done = await api.updateCard(card.id, { status: 'done' }, 'm-a');
  assert.ok(done.card.completedAt);
  assert.ok(done.card.startedAt);
  const board = await api.getBoard();
  const c = board.cards.find((x) => x.id === card.id);
  assert.ok(c.totalMinutes >= 480);
});

test('更新已完成卡片的完成标准被拒绝（409）', async () => {
  const { api } = await setup();
  const { card } = await api.createCard(base, 'm-a');
  await api.updateCard(card.id, { status: 'done' }, 'm-a');
  await assert.rejects(
    () => api.updateCard(card.id, { acceptanceCriteria: '新标准' }, 'm-a'),
    (e) => e.status === 409,
  );
  await api.updateCard(card.id, { status: 'in_progress' }, 'm-a');
  const r = await api.updateCard(card.id, { acceptanceCriteria: '新标准' }, 'm-a');
  assert.equal(r.card.acceptanceCriteria, '新标准');
  assert.equal(r.card.completedAt, null);
});

test('完成标准不能清空', async () => {
  const { api } = await setup();
  const { card } = await api.createCard(base, 'm-a');
  await assert.rejects(
    () => api.updateCard(card.id, { acceptanceCriteria: '' }, 'm-a'),
    (e) => e.status === 422,
  );
});

test('删除卡片后从看板隐藏，但保留在归档', async () => {
  const { api, store } = await setup();
  const week = store.state.week;
  const { card } = await api.createCard(base, 'm-a');
  await api.deleteCard(card.id, 'm-a');
  const board = await api.getBoard();
  assert.equal(board.cards.find((x) => x.id === card.id), undefined);

  await api.archive({ report: {} }, 'm-a');
  const arc = await api.readArchive(week);
  assert.ok(arc.cards.find((c) => c.id === card.id));
});

test('归档后未完成卡顺延，已完成卡留在归档', async () => {
  const { api, store } = await setup();
  const week = store.state.week;
  const { card: c1 } = await api.createCard({ title: '完成', acceptanceCriteria: 'ok' }, 'm-a');
  await api.updateCard(c1.id, { status: 'done' }, 'm-a');
  const { card: c2 } = await api.createCard({ title: '没做完', acceptanceCriteria: 'ok' }, 'm-a');

  const res = await api.archive({ report: { body: '周报' } }, 'm-a');
  assert.equal(res.archivedWeek, week);

  const board = await api.getBoard();
  const ids = board.cards.map((c) => c.id);
  assert.deepEqual(ids, [c2.id]);
  assert.equal(board.cards[0].carryOverFrom, week);
});

test('memberSummary 区间统计与按期率', async () => {
  const { api } = await setup();
  const { card } = await api.createCard({ ...base, plannedEnd: '2099-01-01' }, 'm-a');
  await api.updateCard(card.id, { status: 'in_progress' }, 'm-a');
  await api.updateCard(card.id, { status: 'done' }, 'm-a');

  const m = await api.memberSummary('m-a');
  assert.ok(m.summary.completed >= 1);
  assert.equal(m.summary.onTimeSample, 1);
  assert.equal(m.summary.onTimeHit, 1);
  assert.ok(m.detail.length >= 1);
});

test('memberSummary 趋势按周补零，空档周不被抹掉', async () => {
  const { api } = await setup();
  // 三个月区间：应产出区间内每一周，而不是只产出有工时的那几周
  const m = await api.memberSummary('m-a', { start: '2026-09-01', end: '2026-11-30' });
  assert.ok(m.trend.length >= 13, `趋势点数偏少：${m.trend.length}`);
  assert.deepEqual(m.trend.map((t) => t.week), m.trend.map((t) => t.week).slice().sort());
  assert.equal(new Set(m.trend.map((t) => t.week)).size, m.trend.length, '出现重复周');
  // 单周区间只有 1 个点
  const one = await api.memberSummary('m-a', { start: '2026-11-23', end: '2026-11-29' });
  assert.equal(one.trend.length, 1);
});

test('乐观锁拒绝旧版本', async () => {
  const { store } = await setup();
  const v = store.state.version;
  await store.transact(() => {});
  assert.throws(() => store.checkVersion(v), (e) => e.status === 409);
});

test('成员名单为指定八人', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kb-team-'));
  const real = JSON.parse(await fs.readFile('data/team.json', 'utf8'));
  assert.equal(real.members.length, 8);
  assert.deepEqual(real.members.map((m) => m.name),
    ['张三', '李四', '王五', '赵六', '孙七', '周八', '吴九', '郑十']);
});