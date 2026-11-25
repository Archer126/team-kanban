// 时间与 ISO 周。全系统只用 Asia/Shanghai（固定 UTC+8，无夏令时）。
// 所有"日期"都是 'YYYY-MM-DD' 字符串，所有"时刻"都是带 +08:00 的 ISO 字符串。

const OFFSET_MINUTES = 8 * 60;
const OFFSET_MS = OFFSET_MINUTES * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** 把任意 Date 转成 +08:00 墙钟的各部分。 */
export function localParts(date = new Date()) {
  const shifted = new Date(date.getTime() + OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    weekday: shifted.getUTCDay() || 7, // 1=周一 … 7=周日
  };
}

/** 当前时刻，如 '2026-11-24T09:31:00+08:00'。 */
export function nowIso(date = new Date()) {
  const p = localParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}+08:00`;
}

/** 当前日期，如 '2026-11-24'。 */
export function today(date = new Date()) {
  const p = localParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** 'YYYY-MM-DD' 加减若干天，返回同格式。 */
export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d) + days * DAY_MS;
  const dt = new Date(t);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** 两个日期相差的天数（a - b）。 */
export function diffDays(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return (Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / DAY_MS;
}

/** 该日期所在 ISO 周，如 { year: 2026, week: 48 }。 */
export function isoWeekOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dow = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dow); // 挪到本周四，决定所属年份
  const isoYear = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((date - yearStart) / DAY_MS + 1) / 7);
  return { year: isoYear, week };
}

/** ISO 周标识，如 '2026-W48'。 */
export function weekId(dateStr) {
  const { year, week } = isoWeekOf(dateStr);
  return `${year}-W${pad(week)}`;
}

/** 某 ISO 周的周一日期。 */
export function weekStart(weekStr) {
  const [y, w] = weekStr.split('-W').map(Number);
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const dow = jan4.getUTCDay() || 7;
  const monday = new Date(Date.UTC(y, 0, 4 - (dow - 1) + (w - 1) * 7));
  return `${monday.getUTCFullYear()}-${pad(monday.getUTCMonth() + 1)}-${pad(monday.getUTCDate())}`;
}

/** 该 ISO 周的完整日期范围（含首尾），如 { start:'2026-11-23', end:'2026-11-29' }。 */
export function weekRange(weekStr) {
  const start = weekStart(weekStr);
  return { start, end: addDays(start, 6) };
}

/** 下一 ISO 周。 */
export function nextWeek(weekStr) {
  return weekId(addDays(weekStart(weekStr), 7));
}

/** 上一 ISO 周。 */
export function prevWeek(weekStr) {
  return weekId(addDays(weekStart(weekStr), -7));
}

/** 第 N 周用于展示的短标签，如 '第 48 周'（ISO 周序，仅内部用）。 */
export function weekLabel(weekStr) {
  return `第 ${Number(weekStr.split('-W')[1])} 周`;
}

/**
 * 该周在它所属月份里的序号，从 1 开始。
 * 归属月份取该周周一所在的月；序号 = 该月内第几个周一。
 * 例：2026-11-23 是 11 月第 4 个周一 → { year: 2026, month: 11, index: 4 }
 */
export function weekOfMonth(weekStr) {
  const monday = weekStart(weekStr);
  const [year, month, day] = monday.split('-').map(Number);
  return { year, month, index: Math.floor((day - 1) / 7) + 1 };
}

/** 如 '11月第4周'。 */
export function weekOfMonthLabel(weekStr) {
  const { month, index } = weekOfMonth(weekStr);
  return `${month}月第${index}周`;
}

/** 如 '11月第4周(2026.11.23 - 2026.11.29)'。 */
export function weekOfMonthLabelWithRange(weekStr) {
  const { start, end } = weekRange(weekStr);
  const dot = (d) => d.replaceAll('-', '.');
  return `${weekOfMonthLabel(weekStr)}(${dot(start)} - ${dot(end)})`;
}

/** dateStr 是否落在 [start, end] 闭区间内。 */
export function withinRange(dateStr, start, end) {
  return dateStr >= start && dateStr <= end;
}

/** 当前自然周（用于判断看板是否落后）。 */
export function currentWeek(date = new Date()) {
  return weekId(today(date));
}