// API 层：把 HTTP 请求翻译成对 Store 的领域操作。
// 这里做参数校验、身份（自称的成员）、乐观锁、以及归档只读的强制。

import * as t from './lib/time.js';
import {
  DomainError, STATUSES, PRIORITIES,
  validateCard, validateAcceptanceCriteria, assertEditable, applyStatusChange,
  visibleCards, memberSummary, isOverdue, minutesByCard,
} from './lib/domain.js';
import { pushLog } from './store/store.js';

export function createApi(store) {
  const api = {};

  // ---------- 基础 ----------

  api.getBootstrap = async () => {
    const team = store.teamView();
    const state = store.snapshot();
    const cur = t.currentWeek();
    return {
      team,
      week: state.week,
      weekStartsOn: state.weekStartsOn,
      weekRange: t.weekRange(state.week),
      version: state.version,
      lagWeeks: weekLag(state.week, cur),
      cards: decorateCards(state.cards, team),
      log: state.log,
    };
  };

  api.getBoard = async () => api.getBootstrap();

  // ---------- 卡片 ----------

  api.createCard = async (input, actor) => {
    requireMember(store, actor);
    try {
      validateCard(input, store.memberIds);
    } catch (err) {
      if (Array.isArray(err.detail)) err.message = err.detail.map((d) => d.message).join('；');
      throw err;
    }

    return store.transact((state, { now, uuid }) => {
      const at = now();
      const status = input.status ?? 'todo';
      const card = {
        id: uuid('c'),
        title: input.title.trim(),
        description: input.description ?? '',
        acceptanceCriteria: input.acceptanceCriteria.trim(),
        owner: input.owner ?? actor,
        status,
        priority: input.priority ?? 'normal',
        order: nextOrder(state.cards, status),
        plannedStart: input.plannedStart ?? null,
        plannedEnd: input.plannedEnd ?? null,
        createdBy: actor,
        createdAt: at,
        updatedAt: at,
        startedAt: status === 'in_progress' || status === 'done' ? at : null,
        completedAt: status === 'done' ? at : null,
        carryOverFrom: null,
        deletedAt: null,
        deletedBy: null,
      };
      state.cards.push(card);
      pushLog(state, { at, by: actor, action: 'create', cardId: card.id });
      return { card, version: state.version + 1 };
    });
  };

  api.updateCard = async (id, patch, actor) => {
    requireMember(store, actor);
    return store.transact((state, { now }) => {
      const card = mustFind(state.cards, id);
      const at = now();

      if ('acceptanceCriteria' in patch) {
        // 先判锁定再判非空：已完成的卡"任何写入"都是 409，
        // 不该因为它恰好落在同一次请求里而被报成内容校验错误。
        assertEditable(card, patch);
        validateAcceptanceCriteria(patch.acceptanceCriteria);
      }
      if (patch.status !== undefined) {
        if (!STATUSES.includes(patch.status)) throw new DomainError('bad_status', '未知状态。');
        if (patch.status !== card.status) {
          applyStatusChange(card, patch.status, at);
        }
      }
      if (patch.priority !== undefined && !PRIORITIES.includes(patch.priority)) {
        throw new DomainError('bad_priority', '未知优先级。');
      }

      for (const key of ['title', 'description', 'acceptanceCriteria', 'priority', 'plannedStart', 'plannedEnd', 'order']) {
        if (patch[key] !== undefined) card[key] = key === 'title' ? String(patch[key]).trim() : patch[key];
      }
      if (patch.owner !== undefined) {
        if (!store.memberIds.has(patch.owner)) throw new DomainError('bad_owner', '负责人必须是团队成员。');
        card.owner = patch.owner;
      }

      card.updatedAt = at;
      pushLog(state, { at, by: actor, action: 'update', cardId: id });
      return { card, version: state.version + 1 };
    });
  };

  api.deleteCard = async (id, actor) => {
    requireMember(store, actor);
    return store.transact((state, { now }) => {
      const card = mustFind(state.cards, id);
      const at = now();
      card.deletedAt = at;
      card.deletedBy = actor;
      card.updatedAt = at;
      pushLog(state, { at, by: actor, action: 'delete', cardId: id });
      return { card, version: state.version + 1 };
    });
  };

  // ---------- 归档 ----------

  api.archive = async ({ report }, actor) => {
    requireMember(store, actor);
    return store.archive({ by: actor, report });
  };

  api.listArchives = async () => store.listArchives();

  api.readArchive = async (week) => {
    const arc = await store.readArchive(week);
    if (!arc) throw new DomainError('no_archive', '找不到该周的归档。', 404);
    return decorateArchive(arc, store.teamView());
  };

  // ---------- 个人汇总 ----------

  api.memberSummary = async (memberId, { start, end } = {}) => {
    if (!store.memberIds.has(memberId)) throw new DomainError('bad_member', '未知成员。', 404);
    const cards = await store.allCards();
    const range = resolveRange(start, end);
    const summary = memberSummary(cards, memberId, range.start, range.end);

    // 明细必须与汇总同口径，否则各行相加对不上总数
    const own = cards.filter((c) => c.owner === memberId);
    const perCard = minutesByCard(own, range.start, range.end);

    const detail = own
      .map((c) => ({
        id: c.id,
        title: c.title,
        description: c.description,
        acceptanceCriteria: c.acceptanceCriteria,
        status: c.status,
        owner: c.owner,
        priority: c.priority,
        deleted: Boolean(c.deletedAt),
        plannedStart: c.plannedStart,
        plannedEnd: c.plannedEnd,
        startedAt: c.startedAt,
        completedAt: c.completedAt,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        deletedAt: c.deletedAt,
        minutes: perCard.get(c.id) || 0,
        overdue: isOverdue(c),
        onTime: c.completedAt && c.plannedEnd ? c.completedAt.slice(0, 10) <= c.plannedEnd : null,
        carryOverFrom: c.carryOverFrom,
      }))
      .filter((c) => {
        const inRange = (iso) => iso && iso.slice(0, 10) >= range.start && iso.slice(0, 10) <= range.end;
        if (c.minutes > 0) return true;
        if (inRange(c.completedAt)) return true;
        // 已删除的卡：只要它在这个区间里留下过痕迹就返回，
        // 前端默认折叠，用户点「显示已删除」时才展开（见 data-model）。
        if (c.deleted) return inRange(c.deletedAt) || inRange(c.createdAt) || inRange(c.startedAt);
        if (inRange(c.startedAt)) return true;
        return c.status !== 'done';
      })
      .sort((a, b) => b.minutes - a.minutes);

    const trend = weeklyTrend(cards, memberId, range.start, range.end);

    return { member: memberId, range, summary, detail, trend };
  };

  api.exportAll = async () => {
    const file = await store.backup();
    return { file, at: t.nowIso() };
  };

  return api;
}

// ---------- 辅助 ----------

function requireMember(store, actor) {
  if (!actor) throw new DomainError('no_actor', '请先选择你是谁。', 401);
  if (!store.memberIds.has(actor)) throw new DomainError('bad_actor', '未知成员。', 401);
}

function mustFind(cards, id) {
  const c = cards.find((x) => x.id === id);
  if (!c) throw new DomainError('not_found', '卡片不存在。', 404);
  return c;
}

function nextOrder(cards, status) {
  const inCol = cards.filter((c) => c.status === status && !c.deletedAt);
  return inCol.length ? Math.max(...inCol.map((c) => c.order ?? 0)) + 1 : 0;
}

function weekLag(boardWeek, currentWeekStr) {
  let lag = 0; let w = boardWeek; let guard = 0;
  while (w !== currentWeekStr && guard++ < 520) {
    w = t.nextWeek(w);
    if (w > currentWeekStr) return 0;
    lag += 1;
    if (w === currentWeekStr) break;
  }
  return lag;
}

/**
 * 卡片上的用时数字必须与个人看板对得上，所以这里用同一套人天折算：
 * 以"卡片自己所在的周"为区间，算出它在那一周占的份额。
 */
function cardMinutes(cards, card) {
  if (!card.startedAt) return 0;
  const { start, end } = t.weekRange(t.weekId(card.startedAt.slice(0, 10)));
  const sameOwner = cards.filter((c) => c.owner === card.owner);
  return minutesByCard(sameOwner, start, end).get(card.id) || 0;
}

function decorateCards(cards, team) {
  const nameOf = (id) => team.members.find((m) => m.id === id)?.name ?? id;
  return cards
    .filter((c) => !c.deletedAt)
    .map((c) => ({
      ...c,
      ownerName: nameOf(c.owner),
      totalMinutes: cardMinutes(cards, c),
      overdue: isOverdue(c),
    }))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function decorateArchive(arc, team) {
  const nameOf = (id) => team.members.find((m) => m.id === id)?.name ?? id;
  const cards = arc.cards || [];
  // 归档里同一个人当周可能有多张卡，折算时要把它们放在一起算
  const perCard = minutesByCard(cards, arc.weekStartsOn, t.weekRange(arc.week).end);
  return {
    ...arc,
    cards: cards.map((c) => ({
      ...c,
      ownerName: nameOf(c.owner),
      totalMinutes: perCard.get(c.id) || 0,
    })),
  };
}

function resolveRange(start, end) {
  if (start && end) return { start, end };
  return t.weekRange(t.currentWeek());
}

function weeklyTrend(cards, memberId, start, end) {
  // 区间内的每一周都产出一个点（0 也保留），否则空档周会被悄悄抹掉，
  // 三个月的曲线看起来像连续在干活。
  const mine = cards.filter((c) => c.owner === memberId);
  const out = [];
  let week = t.weekId(start);
  const endWeek = t.weekId(end);
  let guard = 0;
  while (week <= endWeek && guard++ < 520) {
    const { start: ws, end: we } = t.weekRange(week);
    const lo = ws > start ? ws : start;
    const hi = we < end ? we : end;
    let minutes = 0;
    if (lo <= hi) {
      // 每一周单独折算：同一周内的并发按天均分
      for (const v of minutesByCard(mine, lo, hi).values()) minutes += v;
    }
    out.push({ week, minutes });
    week = t.nextWeek(week);
  }
  return out;
}