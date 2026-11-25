import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../store/store.js';

const team = {
  teamName: '测试组',
  timezone: 'Asia/Shanghai',
  members: [
    { id: 'm-a', name: '甲' },
    { id: 'm-b', name: '乙' },
  ],
};

async function freshStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kb-'));
  const store = await new Store(dir).init({ seedTeam: team });
  return { store, dir };
}

function addCard(state, over = {}) {
  const now = '2026-11-24T09:00:00+08:00';
  const card = {
    id: 'c-' + Math.random().toString(36).slice(2, 7),
    title: 'T', description: '', acceptanceCriteria: 'AC',
    owner: 'm-a',
    status: 'todo', priority: 'normal', order: 0,
    plannedStart: null, plannedEnd: null,
    createdBy: 'm-a', createdAt: now, updatedAt: now,
    startedAt: null, completedAt: null,
    carryOverFrom: null, deletedAt: null, deletedBy: null,
    ...over,
  };
  state.cards.push(card);
  return card;
}

test('init 建出初始 state 与 team 文件', async () => {
  const { store, dir } = await freshStore();
  assert.ok(store.state.week.match(/^\d{4}-W\d{2}$/));
  assert.equal(store.state.version, 1);
  const raw = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'));
  assert.equal(raw.version, 1);
});

test('transact 递增版本并原子落盘', async () => {
  const { store, dir } = await freshStore();
  await store.transact((s) => { addCard(s); });
  assert.equal(store.state.version, 2);
  const raw = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'));
  assert.equal(raw.version, 2);
  assert.equal(raw.cards.length, 1);
});

test('并发 transact 串行执行，不丢写', async () => {
  const { store } = await freshStore();
  await Promise.all(Array.from({ length: 20 }, () => store.transact((s) => addCard(s))));
  assert.equal(store.state.cards.length, 20);
  assert.equal(store.state.version, 21);
});

test('乐观锁拒绝旧版本', async () => {
  const { store } = await freshStore();
  await store.transact(() => {});
  assert.throws(() => store.checkVersion(1), (e) => e.status === 409);
  assert.doesNotThrow(() => store.checkVersion(2));
  assert.doesNotThrow(() => store.checkVersion(undefined));
});

test('归档：完成卡留在归档、未完成卡顺延、carryOverFrom 只写一次', async () => {
  const { store, dir } = await freshStore();
  const week = store.state.week;

  await store.transact((s) => {
    addCard(s, { id: 'done1', status: 'done', completedAt: '2026-11-24T10:00:00+08:00' });
    addCard(s, { id: 'todo1', status: 'in_progress' });
    addCard(s, { id: 'dele1', deletedAt: '2026-11-24T11:00:00+08:00' });
    addCard(s, { id: 'old', status: 'todo', carryOverFrom: '2026-W40' });
  });

  const res = await store.archive({ by: 'm-a', report: { body: '本周小结' } });
  assert.equal(res.archivedWeek, week);

  // 归档文件
  const arc = JSON.parse(await fs.readFile(path.join(dir, 'archive', `${week}.json`), 'utf8'));
  assert.equal(arc.cards.length, 4);
  assert.equal(arc.report.body, '本周小结');

  // 新 state 只保留未完成且未删的卡
  const ids = store.state.cards.map((c) => c.id).sort();
  assert.deepEqual(ids, ['old', 'todo1']);
  // 首次顺延写入来源
  assert.equal(store.state.cards.find((c) => c.id === 'todo1').carryOverFrom, week);
  // 已有来源不被覆盖（R6）
  assert.equal(store.state.cards.find((c) => c.id === 'old').carryOverFrom, '2026-W40');
  // 周已推进
  assert.notEqual(store.state.week, week);
});

test('归档 summary 按区间与卡片跨度的重叠统计用时', async () => {
  const { store } = await freshStore();
  const week = store.state.week;
  const { weekRange } = await import('../lib/time.js');
  const { start } = weekRange(week);

  await store.transact((s) => {
    addCard(s, {
      id: 'c', owner: 'm-a', status: 'done',
      startedAt: start + 'T09:00:00+08:00',
      completedAt: start + 'T18:00:00+08:00',
    });
    // 上一周就结束的卡，不应计入本周
    addCard(s, {
      id: 'old', owner: 'm-a', status: 'done',
      startedAt: '2026-11-10T09:00:00+08:00',
      completedAt: '2026-11-11T18:00:00+08:00',
    });
  });
  const res = await store.archive({ by: 'm-a', report: {} });
  assert.equal(res.summary.totalMinutes, 480);
});

test('listArchives 与 readArchive', async () => {
  const { store } = await freshStore();
  const week = store.state.week;
  await store.archive({ by: 'm-a', report: { body: 'x' } });
  const list = await store.listArchives();
  assert.equal(list.length, 1);
  assert.equal(list[0].week, week);
  const arc = await store.readArchive(week);
  assert.equal(arc.report.body, 'x');
});

test('allCards 合并当前与归档并去重', async () => {
  const { store } = await freshStore();
  await store.transact((s) => {
    addCard(s, { id: 'keep', status: 'in_progress', updatedAt: '2026-11-24T09:00:00+08:00' });
    addCard(s, { id: 'gone', status: 'done', completedAt: '2026-11-24T10:00:00+08:00' });
  });
  await store.archive({ by: 'm-a', report: {} });
  const all = await store.allCards();
  const ids = all.map((c) => c.id).sort();
  assert.deepEqual(ids, ['gone', 'keep']);
});