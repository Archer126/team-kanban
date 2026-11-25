// 前端周/月展示口径的回归测试。
// 重点是侧栏窗口：只显示最近 3 个自然月，跨年时月份回绕并补上年份。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  weekStart, weekRange, weekOfMonth, weekLabel, weekLabelWithRange,
  monthOfWeek, recentMonths, monthLabel,
} from '../../web/js/period.js';

test('周信息：ISO 周 → 周一、区间、月内周序', () => {
  assert.equal(weekStart('2026-W48'), '2026-11-23');
  assert.deepEqual(weekRange('2026-W48'), { start: '2026-11-23', end: '2026-11-29' });
  assert.deepEqual(weekOfMonth('2026-W48'), { month: 11, index: 4 });
  assert.equal(weekLabel('2026-W48'), '11月第4周');
  assert.equal(weekLabelWithRange('2026-W48'), '11月第4周(2026.11.23 - 2026.11.29)');
});

test('周一落在上月末的周，归属上月', () => {
  // 2026-W48 的周一在 11 月；W49 的周一在 11/30，仍是 11 月
  assert.equal(monthOfWeek('2026-W49'), '2026-11');
  assert.equal(weekOfMonth('2026-W49').month, 11);
});

test('recentMonths：默认 3 个自然月，升序且以当月结尾', () => {
  assert.deepEqual(recentMonths('2026-11'), ['2026-09', '2026-10', '2026-11']);
  assert.deepEqual(recentMonths('2026-11', 1), ['2026-11']);
  assert.deepEqual(recentMonths('2026-11', 6), [
    '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11',
  ]);
});

test('recentMonths：跨年向前回绕', () => {
  assert.deepEqual(recentMonths('2026-01'), ['2025-11', '2025-12', '2026-01']);
  assert.deepEqual(recentMonths('2026-02'), ['2025-12', '2026-01', '2026-02']);
  assert.deepEqual(recentMonths('2025-01', 3), ['2024-11', '2024-12', '2025-01']);
});

test('monthLabel：当年只写月份，跨年补年份', () => {
  assert.equal(monthLabel('2026-03', '2026'), '3 月');
  assert.equal(monthLabel('2025-12', '2026'), '2025 年 12 月');
  assert.equal(monthLabel('2025-11', '2026'), '2025 年 11 月');
});

test('窗口内不会出现重复月份（跨年边界）', () => {
  for (const ym of ['2026-01', '2026-12', '2027-01']) {
    const ms = recentMonths(ym, 3);
    assert.equal(new Set(ms).size, ms.length, `${ym} 出现了重复月份：${ms}`);
    assert.equal(ms.at(-1), ym);
  }
});
