// 卡片上计划周期（月.日）的格式化回归。

import { test } from 'node:test';
import assert from 'node:assert/strict';

// ui.js 顶层不碰 document（Esc 绑定是惰性的），但 module 里有 toast 等函数引用 document，
// 只要不调用就不会触发。这里给个最小壳以防将来加东西。
globalThis.document = {
  createElement: () => ({ style: {}, setAttribute() {}, addEventListener() {}, append() {} }),
  createTextNode: (t) => String(t),
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
};

const { mdRange } = await import('../../web/js/ui.js');

test('同期：显示 月.日-月.日，省略年份', () => {
  assert.equal(mdRange('2026-11-24', '2026-11-28'), '11.24-11.28');
});

test('前导零去掉', () => {
  assert.equal(mdRange('2026-11-04', '2026-11-08'), '11.4-11.8');
});

test('跨年：两端都带年份，避免 12.29-1.4 分不清哪一年', () => {
  assert.equal(mdRange('2026-12-29', '2027-01-04'), '2026.12.29-2027.01.04');
});

test('只有截止日：显示「截止 M.D」', () => {
  assert.equal(mdRange(null, '2026-12-01'), '截止 12.1');
});

test('只有开始日：显示「M.D 起」', () => {
  assert.equal(mdRange('2026-12-01', null), '12.1 起');
});

test('两端都空：返回空串（调用方据此不占位）', () => {
  assert.equal(mdRange(null, null), '');
  assert.equal(mdRange(undefined, undefined), '');
});

test('同一天：仍显示成区间，不猜测意图', () => {
  assert.equal(mdRange('2026-11-24', '2026-11-24'), '11.24-11.24');
});
