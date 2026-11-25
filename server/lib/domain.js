// 领域规则：卡片的校验、状态流转、以及所有派生统计。
// 这里不碰文件、不碰 HTTP；纯函数为主，便于测试。

import { today, withinRange, diffDays, addDays } from './time.js';

export const STATUSES = ['todo', 'in_progress', 'in_review', 'done'];
export const PRIORITIES = ['high', 'normal', 'low'];
export const STATUS_LABELS = {
  todo: '未开始',
  in_progress: '进行中',
  in_review: '待讨论',
  done: '已完成',
};

const MINUTES_PER_DAY = 8 * 60; // 一个"工作日"折算的分钟数，用于区间用时

export class DomainError extends Error {
  constructor(code, message, status = 422) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const trim = (v) => (typeof v === 'string' ? v.trim() : '');

/** 新建或更新时对完成标准的校验（必填规则）。 */
export function validateAcceptanceCriteria(value, { partial = false } = {}) {
  if (value === undefined && partial) return undefined;
  if (trim(value) === '') {
    throw new DomainError('criteria_required', '完成标准不能为空。', 422);
  }
  return value;
}

/** 校验一张卡片的整体形状，返回错误列表（用于创建）。 */
export function validateCard(input, memberIds) {
  const errors = [];
  if (trim(input.title) === '') errors.push({ field: 'title', message: '标题不能为空。' });
  if (trim(input.acceptanceCriteria) === '') {
    errors.push({ field: 'acceptanceCriteria', message: '完成标准不能为空。' });
  }
  if (input.status !== undefined && !STATUSES.includes(input.status)) {
    errors.push({ field: 'status', message: `状态只能是 ${STATUSES.join(' / ')}。` });
  }
  if (input.priority !== undefined && !PRIORITIES.includes(input.priority)) {
    errors.push({ field: 'priority', message: `优先级只能是 ${PRIORITIES.join(' / ')}。` });
  }
  if (input.owner !== undefined && !memberIds.has(input.owner)) {
    errors.push({ field: 'owner', message: '负责人必须是团队成员。' });
  }
  if (input.plannedStart && input.plannedEnd && input.plannedStart > input.plannedEnd) {
    errors.push({ field: 'plannedEnd', message: '计划截止不能早于计划开始。' });
  }
  if (errors.length) throw new DomainError('invalid_card', errors, 422);
  return true;
}

/**
 * 判断某字段在给定状态下是否可写。
 * 完成标准：任何状态可改，但"已完成"时不可改；任何状态都不可清空。
 */
export function assertEditable(card, patch) {
  if ('acceptanceCriteria' in patch) {
    if (card.status === 'done') {
      throw new DomainError(
        'criteria_locked',
        '已完成的卡片不能修改完成标准。如需修改，请先拖回"进行中"。',
        409,
      );
    }
  }
}

/**
 * 状态流转，维护实际开始 / 实际完成。
 * - 进入"进行中"：若无实际开始，记为此刻
 * - 进入"已完成"：记实际完成
 * - 离开"已完成"（拖回）：清空实际完成
 */
export function applyStatusChange(card, nextStatus, at) {
  if (!STATUSES.includes(nextStatus)) {
    throw new DomainError('bad_status', '未知状态。', 422);
  }
  const wasDone = card.status === 'done';
  const nowDone = nextStatus === 'done';

  if (nextStatus === 'in_progress' && !card.startedAt) {
    card.startedAt = at;
  }
  if (nowDone && !wasDone) {
    card.completedAt = at;
    if (!card.startedAt) card.startedAt = at;
  } else if (!nowDone && wasDone) {
    card.completedAt = null;
  }
  card.status = nextStatus;
}

// ---------- 派生统计 ----------

/** 一张卡在区间内覆盖的每一天（'YYYY-MM-DD'），空数组表示完全不重叠。 */
export function coveredDays(card, start, end, todayStr = today()) {
  if (!card.startedAt) return [];
  const fromDay = card.startedAt.slice(0, 10);
  const toDay = (card.completedAt || `${todayStr}T23:59:59`).slice(0, 10);

  const lo = fromDay > start ? fromDay : start;
  const hi = toDay < end ? toDay : end;
  if (lo > hi) return [];

  const out = [];
  for (let d = lo; d <= hi; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * 一组卡片按人按天折算后的分钟数（**推荐口径**）。
 *
 * 同一个人同一天最多计 8 小时；当天并发的 n 张卡均分这 8 小时。
 * 于是「一个人的用时合计 ≤ 区间天数 × 8h」，与「一周 40h」的直觉一致，
 * 而每张卡的明细加起来恰好等于汇总，不会出现明细求和 ≠ 总计。
 *
 * @returns {Map<string, number>} cardId → 分钟数
 */
export function minutesByCard(cards, start, end, todayStr = today()) {
  // 先按"人 + 天"收集当天活跃的卡片
  const perOwnerDay = new Map(); // 'owner|day' → Set<cardId>
  const ownerOf = new Map();
  for (const c of cards) {
    ownerOf.set(c.id, c.owner);
    for (const day of coveredDays(c, start, end, todayStr)) {
      const key = `${c.owner}|${day}`;
      if (!perOwnerDay.has(key)) perOwnerDay.set(key, new Set());
      perOwnerDay.get(key).add(c.id);
    }
  }

  // 每天 8 小时按当天并发卡数均分
  const out = new Map();
  for (const [key, ids] of perOwnerDay) {
    const share = MINUTES_PER_DAY / ids.size;
    for (const id of ids) out.set(id, (out.get(id) || 0) + share);
  }
  for (const [id, m] of out) out.set(id, Math.round(m));
  return out;
}

/**
 * 单张卡在区间内的分钟数——沿用旧的"重叠天数 × 480"，不做人天折算。
 *
 * 它只适合回答「这张卡占了多久」，不能用来求和：
 * 同一个人同一天做三张卡会得到 24 小时。需要可求和的数字请用 minutesByCard。
 */
export function minutesInRange(card, start, end, todayStr = today()) {
  const days = coveredDays(card, start, end, todayStr).length;
  return days ? Math.round(days * MINUTES_PER_DAY) : 0;
}

/** 卡片从开始到结束的总跨度分钟数（不看区间，供展示）。 */
export function cardSpanMinutes(card, todayStr = today()) {
  if (!card.startedAt) return 0;
  const fromDay = card.startedAt.slice(0, 10);
  const toDay = (card.completedAt || `${todayStr}T23:59:59`).slice(0, 10);
  return Math.round((diffDays(toDay, fromDay) + 1) * MINUTES_PER_DAY);
}

export function isOverdue(card, todayStr = today()) {
  if (card.completedAt || !card.plannedEnd) return false;
  return todayStr > card.plannedEnd;
}

/** 按期：无 plannedEnd 返回 null（不进分母）。 */
export function onTime(card) {
  if (!card.completedAt || !card.plannedEnd) return null;
  return card.completedAt.slice(0, 10) <= card.plannedEnd;
}

export function isDeleted(card) {
  return Boolean(card.deletedAt);
}

/** 看板上可见的卡片。 */
export function visibleCards(cards) {
  return cards.filter((c) => !isDeleted(c));
}

/** 一个成员的汇总，用于个人页与周报分人统计。 */
export function memberSummary(cards, memberId, start, end, todayStr = today()) {
  const own = cards.filter((c) => c.owner === memberId);
  const completedIn = own.filter(
    (c) => c.completedAt && withinRange(c.completedAt.slice(0, 10), start, end),
  );
  const inProgress = visibleCards(own).filter((c) => c.status === 'in_progress');
  // 按人天折算：同一天并发多张卡时均分 8 小时，合计不超过"天数 × 8h"
  const minutes = sumValues(minutesByCard(own, start, end, todayStr));

  const judged = completedIn.map(onTime).filter((v) => v !== null);

  return {
    member: memberId,
    completed: completedIn.length,
    inProgress: inProgress.length,
    minutes,
    onTimeHit: judged.filter(Boolean).length,
    onTimeSample: judged.length,
  };
}

/** 针对某个 ISO 周的汇总（归档时计算并固化）。 */
export function weekSummary(cards, weekStr, start, end, todayStr = today()) {
  const inWeek = cards.filter((c) => !isDeleted(c));
  const completed = cards.filter(
    (c) => c.completedAt && withinRange(c.completedAt.slice(0, 10), start, end),
  );
  const carriedOver = inWeek.filter((c) => c.status !== 'done').length;

  // 一次算出全部卡的折算分钟数，再按人归集；
  // "按人天折算"要求跨卡聚合，单卡算不出正确份额
  const perCard = minutesByCard(inWeek, start, end, todayStr);
  const byMember = {};
  let totalMinutes = 0;
  for (const card of inWeek) {
    const m = perCard.get(card.id) || 0;
    totalMinutes += m;
    const slot = (byMember[card.owner] ||= { completed: 0, inProgress: 0, minutes: 0 });
    slot.minutes += m;
    if (card.completedAt && withinRange(card.completedAt.slice(0, 10), start, end)) slot.completed += 1;
    if (card.status === 'in_progress') slot.inProgress += 1;
  }

  return { completed: completed.length, carriedOver, totalMinutes, byMember };
}

function sumValues(map) {
  let s = 0;
  for (const v of map.values()) s += v;
  return s;
}