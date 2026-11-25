// 事项清单：把一周的卡片按「本周完成 / 进行中 / 下周计划」三类罗列成文本，
// 供人复制到大模型里提炼。
//
// 这里刻意只做确定性的分组与排版，不生成叙述性总结 —— "提炼"需要大模型，
// 而本项目不出网、不加依赖。用模板硬凑出来的"总结"只是把标题换个说法，
// 读起来像总结、实际不含新信息，反而会污染周报。

import { weekLabel, weekRange, carryOverText } from './period.js';
import { fmtMinutes } from './ui.js';

const PRIORITY_RANK = { high: 0, normal: 1, low: 2 };
const PRIORITY_LABEL = { high: '高', normal: '中', low: '低' };

const pad = (n) => String(n).padStart(2, '0');

/** 本地日期 'YYYY-MM-DD'（团队时区即使用者所在时区） */
export function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 分类：done → 本周完成；in_progress / in_review → 进行中；todo → 下周计划。 */
export function groupCards(cards) {
  const live = cards.filter((c) => !c.deletedAt);
  return {
    done: live.filter((c) => c.status === 'done'),
    doing: live.filter((c) => c.status === 'in_progress' || c.status === 'in_review'),
    next: live.filter((c) => c.status === 'todo'),
  };
}

/**
 * 生成可复制的 Markdown 清单。
 *
 * @param {object} opts
 * @param {object} opts.team     { members: [{ id, name }] }
 * @param {string} opts.week     ISO 周，如 '2026-W48'
 * @param {Array}  opts.cards    卡片（可含已删除，内部会过滤）
 * @param {string} [opts.asOf]   判定"逾期"的基准日；默认取该周周日。
 *                               归档周用周日（当时的真相），当前周用今天。
 */
export function buildDigest({ team, week, cards, asOf }) {
  const range = weekRange(week);
  const asOfDay = asOf ?? range.end;
  const { done, doing, next } = groupCards(cards);
  const teamName = team?.teamName ?? '团队';
  const nameOf = (id) => team?.members?.find((m) => m.id === id)?.name ?? id;
  const memberOrder = new Map((team?.members ?? []).map((m, i) => [m.id, i]));
  const orderOf = (card) => memberOrder.get(card.owner) ?? Number.MAX_SAFE_INTEGER;

  const totalMinutes = [...done, ...doing, ...next]
    .reduce((sum, c) => sum + (c.totalMinutes || 0), 0);

  const lines = [];
  lines.push(`# ${teamName} · ${weekLabel(week)}（${dot(range.start)} - ${dot(range.end)}）`);
  lines.push('');
  lines.push(`统计：完成 ${done.length} · 进行中 ${doing.length} · 下周计划 ${next.length} · 用时合计 ${fmtMinutes(totalMinutes)}`);
  lines.push('');
  lines.push('下面按三类罗列。请据此提炼：本周完成了什么、还在推进什么、下周计划做什么。');
  lines.push('');

  section('一、本周完成', done, { empty: '本周没有完成的卡片。' });
  section('二、进行中', doing, { empty: '本周没有在推进的卡片。', overdue: true });
  section('三、下周计划', next, {
    empty: '没有待开始的卡片。',
    overdue: true,
    note: doing.length ? `（进行中的 ${doing.length} 项会顺延继续）` : null,
  });

  return lines.join('\n');

  function section(title, list, { empty, overdue, note }) {
    lines.push(`## ${title}（${list.length}）`);
    if (note) lines.push(note);
    lines.push('');
    if (!list.length) {
      lines.push(`（${empty}）`);
      lines.push('');
      return;
    }
    const groups = new Map();
    for (const card of list) {
      const key = card.owner;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(card);
    }
    const owners = [...groups.keys()].sort((a, b) => orderOf({ owner: a }) - orderOf({ owner: b }));
    for (const owner of owners) {
      lines.push(`### ${nameOf(owner)}`);
      const items = groups.get(owner).sort((a, b) => {
        const p = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
        if (p !== 0) return p;
        const o = (a.order ?? 0) - (b.order ?? 0);
        return o !== 0 ? o : String(a.title).localeCompare(String(b.title), 'zh');
      });
      for (const card of items) {
        lines.push(`- ${oneLine(card.title)}${suffixOf(card, { overdue })}`);
        if (card.acceptanceCriteria?.trim()) {
          lines.push(`  - 完成标准：${oneLine(card.acceptanceCriteria)}`);
        }
        if (card.description?.trim()) {
          lines.push(`  - 说明：${oneLine(card.description)}`);
        }
      }
      lines.push('');
    }
  }

  function suffixOf(card, { overdue }) {
    const bits = [];
    const prio = PRIORITY_LABEL[card.priority];
    if (prio && card.priority !== 'normal') bits.push(`优先级${prio}`);
    if (card.totalMinutes) bits.push(fmtMinutes(card.totalMinutes));
    if (card.carryOverFrom) bits.push(carryOverText(card.carryOverFrom));
    if (overdue && isOverdueOn(card, asOfDay)) bits.push('已逾期');
    if (card.plannedEnd) bits.push(`计划截止 ${dot(card.plannedEnd)}`);
    return bits.length ? `（${bits.join(' · ')}）` : '';
  }

  function isOverdueOn(card, day) {
    return !card.completedAt && Boolean(card.plannedEnd) && card.plannedEnd < day;
  }
}

/** 多行文本压成一行：清单里换行会打断条目结构 */
function oneLine(text) {
  return String(text).replace(/\s*\n\s*/g, ' / ').trim();
}

function dot(day) {
  return day.replaceAll('-', '.');
}
