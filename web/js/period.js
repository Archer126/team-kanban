// 周与月份的展示口径（前端）。与 server/lib/time.js 的 weekOfMonth 一致。

const pad = (n) => String(n).padStart(2, '0');

/** 某 ISO 周的周一日期 'YYYY-MM-DD' */
export function weekStart(weekStr) {
  const [y, w] = weekStr.split('-W').map(Number);
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const dow = jan4.getUTCDay() || 7;
  const monday = new Date(Date.UTC(y, 0, 4 - (dow - 1) + (w - 1) * 7));
  return `${monday.getUTCFullYear()}-${pad(monday.getUTCMonth() + 1)}-${pad(monday.getUTCDate())}`;
}

export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + days * 86400000);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function weekRange(weekStr) {
  const start = weekStart(weekStr);
  return { start, end: addDays(start, 6) };
}

/** 该周在周一所属月份里的序号，从 1 起 */
export function weekOfMonth(weekStr) {
  const monday = weekStart(weekStr);
  const month = Number(monday.slice(5, 7));
  const day = Number(monday.slice(8, 10));
  return { month, index: Math.floor((day - 1) / 7) + 1 };
}

/** '11月第4周' */
export function weekLabel(weekStr) {
  const { month, index } = weekOfMonth(weekStr);
  return `${month}月第${index}周`;
}

/** '11月第4周(2026.11.23 - 2026.11.29)' */
export function weekLabelWithRange(weekStr) {
  const { start, end } = weekRange(weekStr);
  const dot = (d) => d.replaceAll('-', '.');
  return `${weekLabel(weekStr)}(${dot(start)} - ${dot(end)})`;
}

/** '顺延自11月第3周' —— 用来源周的月内周序 */
export function carryOverText(carryOverFrom) {
  if (!carryOverFrom) return '';
  return `顺延自${weekLabel(carryOverFrom)}`;
}

/** ISO 周 → 它周一所属的月份 'YYYY-MM' */
export function monthOfWeek(weekStr) {
  return weekStart(weekStr).slice(0, 7);
}

/**
 * 最近 count 个自然月（含当月），升序。
 * 侧栏只用它取一小段窗口，跨年由 Date 的负数月回绕自然处理。
 */
export function recentMonths(currentMonthKey, count = 3) {
  const [y, m] = currentMonthKey.split('-').map(Number);
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}`);
  }
  return out;
}

/** 跨年的月份补上年份，同年只写 '3 月' */
export function monthLabel(monthKey, currentYear) {
  const [y, m] = monthKey.split('-');
  return Number(y) === Number(currentYear) ? `${Number(m)} 月` : `${y} 年 ${Number(m)} 月`;
}