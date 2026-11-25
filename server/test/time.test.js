import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  today, nowIso, addDays, diffDays, isoWeekOf, weekId,
  weekStart, weekRange, nextWeek, prevWeek, weekLabel, withinRange,
  weekOfMonth, weekOfMonthLabel, weekOfMonthLabelWithRange,
} from '../lib/time.js';

test('today / nowIso 用 +08:00 墙钟', () => {
  // UTC 2026-11-23T17:30Z == 上海 2026-11-24T01:30
  const d = new Date('2026-11-23T17:30:00Z');
  assert.equal(today(d), '2026-11-24');
  assert.equal(nowIso(d), '2026-11-24T01:30:00+08:00');
});

test('addDays 跨月跨年', () => {
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2024-03-01', -1), '2024-02-29'); // 闰年
});

test('diffDays', () => {
  assert.equal(diffDays('2026-11-29', '2026-11-23'), 6);
  assert.equal(diffDays('2026-11-23', '2026-11-29'), -6);
});

test('ISO 周边界', () => {
  // 2026-11-23 是周一，属 W48
  assert.deepEqual(isoWeekOf('2026-11-23'), { year: 2026, week: 48 });
  assert.equal(weekId('2026-11-23'), '2026-W48');
  assert.equal(weekId('2026-11-29'), '2026-W48'); // 周日仍属同一周
  assert.equal(weekId('2026-11-30'), '2026-W49');
});

test('跨年 ISO 周', () => {
  // 2026 是 53 周的 ISO 年
  assert.equal(weekId('2026-12-31'), '2026-W53');
  assert.equal(weekId('2027-01-01'), '2026-W53'); // 仍在 2026 的第 53 周
  assert.equal(weekId('2027-01-04'), '2027-W01');
  // 2026-01-01 是周四，按 ISO 规则属 2026-W01
  assert.equal(weekId('2026-01-01'), '2026-W01');
  assert.equal(weekId('2025-12-29'), '2026-W01'); // 该周的周一是 2025-12-29
});

test('weekStart / weekRange / next / prev', () => {
  assert.equal(weekStart('2026-W48'), '2026-11-23');
  assert.deepEqual(weekRange('2026-W48'), { start: '2026-11-23', end: '2026-11-29' });
  assert.equal(nextWeek('2026-W48'), '2026-W49');
  assert.equal(prevWeek('2026-W48'), '2026-W47');
  assert.equal(nextWeek('2026-W52'), '2026-W53');
});

test('weekLabel', () => {
  assert.equal(weekLabel('2026-W48'), '第 48 周');
  assert.equal(weekLabel('2026-W05'), '第 5 周');
});

test('withinRange 闭区间', () => {
  assert.equal(withinRange('2026-11-23', '2026-11-23', '2026-11-29'), true);
  assert.equal(withinRange('2026-11-29', '2026-11-23', '2026-11-29'), true);
  assert.equal(withinRange('2026-11-30', '2026-11-23', '2026-11-29'), false);
});
test('月内周序从 1 开始，按周一所在月归属', () => {
  // 2026-11-02 是 11 月第 1 个周一
  assert.deepEqual(weekOfMonth('2026-W45'), { year: 2026, month: 11, index: 1 });
  assert.equal(weekOfMonthLabel('2026-W45'), '11月第1周');
  assert.equal(weekOfMonthLabel('2026-W48'), '11月第4周');
  // 10 月的周一：2026-10-05 / 12 / 19 / 26，11-02 属 11 月
  assert.equal(weekOfMonthLabel('2026-W41'), '10月第1周');
  assert.equal(weekOfMonthLabel('2026-W44'), '10月第4周');
});

test('月内周序：周一跨月时归到周一所在月', () => {
  // 2026-11-30 是周一 → 12 月？不，11-30 仍是 11 月
  assert.equal(weekOfMonthLabel('2026-W49'), '11月第5周');
  // 2026-12-07 是 12 月第 1 个周一
  assert.equal(weekOfMonthLabel('2026-W50'), '12月第1周');
});

test('带日期范围的标签', () => {
  assert.equal(weekOfMonthLabelWithRange('2026-W48'), '11月第4周(2026.11.23 - 2026.11.29)');
});
