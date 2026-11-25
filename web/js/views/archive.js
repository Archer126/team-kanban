// 归档：周册列表 + 只读周册详情。

import { api } from '../api.js';
import { el, clear, fmtMinutes, md, mdRange, fmtTime, toast } from '../ui.js';
import { navigate } from '../main.js';
import { weekLabel, weekLabelWithRange, carryOverText } from '../period.js';
import { openCardDetail } from './cardDetail.js';
import { openDigestDialog } from './digest.js';

const STATUS_LABELS = { todo: '未开始', in_progress: '进行中', in_review: '待讨论', done: '已完成' };
const PRIORITY_LABELS = { high: '高', normal: '中', low: '低' };

export async function renderArchive(root, boot) {
  root.append(el('div', { class: 'page-head' },
    el('h1', {}, '历史归档'),
    el('span', { class: 'muted mini' }, '每周一份只读快照'),
  ));

  let list;
  try { list = await api.archives(); }
  catch (err) { root.append(el('div', { class: 'empty-state' }, `读取失败：${err.message}`)); return; }

  if (!list.length) {
    root.append(el('div', { class: 'empty-state' }, '还没有归档。本周结束后在看板上归档即可。'));
    return;
  }

  const shelf = el('div', { class: 'shelf' });
  for (const arc of list) {
    const s = arc.summary || {};
    shelf.append(el('button', {
      class: 'shelf-row',
      onClick: () => navigate(`#/archive/${arc.week}`),
    },
      el('span', { class: 'shelf-week' }, weekLabelWithRange(arc.week)),
      el('span', { class: 'shelf-sum' }, `完成 ${s.completed ?? 0} · 顺延 ${s.carriedOver ?? 0} · 合计 ${fmtMinutes(s.totalMinutes ?? 0)}`),
      el('span', { class: 'shelf-sum' }, fmtTime(arc.archivedAt)),
    ));
  }
  root.append(shelf);
}

export async function renderArchiveDetail(root, boot, route) {
  const week = route.week;
  let arc;
  try { arc = await api.readArchive(week); }
  catch (err) { root.append(el('div', { class: 'empty-state' }, `读取失败：${err.message}`)); return; }

  root.append(el('div', { class: 'page-head' },
    el('h1', {}, weekLabelWithRange(week)),
    el('span', { class: 'muted mini' }, `归档于 ${fmtTime(arc.archivedAt)}${arc.archivedBy ? ' · ' + nameOf(boot, arc.archivedBy) : ''} · 只读`),
    el('div', { style: 'margin-left:auto;display:flex;gap:8px' },
      el('button', {
        class: 'btn',
        onClick: () => openDigestDialog({
          team: boot.team, week, cards: arc.cards,
          subtitle: '这一周的事项清单，复制去大模型提炼',
        }),
      }, '事项清单'),
    ),
  ));

  const s = arc.summary || {};
  root.append(el('div', { class: 'report-stats' },
    el('span', {}, '完成 ', el('b', {}, String(s.completed ?? 0))),
    el('span', {}, '顺延 ', el('b', {}, String(s.carriedOver ?? 0))),
    el('span', {}, '合计 ', el('b', {}, fmtMinutes(s.totalMinutes ?? 0))),
  ));

  // 只读看板四列
  const COLUMNS = [
    { key: 'todo', label: '未开始', color: 'var(--s-todo)' },
    { key: 'in_progress', label: '进行中', color: 'var(--s-progress)' },
    { key: 'in_review', label: '待讨论', color: 'var(--s-review)' },
    { key: 'done', label: '已完成', color: 'var(--s-done)' },
  ];
  const board = el('div', { class: 'board' });
  for (const col of COLUMNS) {
    const cards = (arc.cards || []).filter((c) => c.status === col.key && !c.deletedAt);
    const list = el('div', { class: 'col-list' },
      cards.length ? cards.map((c) => readOnlyCard(c)) : el('div', { class: 'muted mini', style: 'padding:8px 2px' }, '无'),
    );
    board.append(el('section', { class: 'column' },
      el('div', { class: 'col-head' },
        el('span', { class: 'dot', style: `background:${col.color}` }),
        el('h2', {}, col.label),
        el('span', { class: 'count' }, String(cards.length)),
      ),
      list,
    ));
  }
  root.append(board);
}

function readOnlyCard(card) {
  return el('article', {
    class: 'card readonly',
    dataset: { status: card.status },
    tabindex: '0',
    'aria-label': `卡片：${card.title}`,
    onClick: () => openCardDetail(card, { reason: '归档数据只读，不可修改' }),
    onKeydown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openCardDetail(card, { reason: '归档数据只读，不可修改' });
      }
    },
  },
    el('h3', { class: 'card-title' }, card.title),
    el('div', { class: 'card-meta' },
      el('span', { class: 'owner' }, card.ownerName || card.owner),
      // 与本周看板同一位置显示计划周期
      (() => {
        const text = mdRange(card.plannedStart, card.plannedEnd);
        return text ? el('span', { class: 'plan-window' }, text) : null;
      })(),
    ),
    card.carryOverFrom ? el('div', { class: 'card-flags' },
      el('span', { class: 'flag-carry' }, carryOverText(card.carryOverFrom))) : null,
    // 与本周看板同一套底部布局：优先级在左，用时在右（只读，没有按钮）
    el('div', { class: 'card-foot' },
      el('span', { class: `prio prio-${card.priority ?? 'normal'}` }, PRIORITY_LABELS[card.priority] ?? '中'),
      el('span', { class: 'time' }, card.totalMinutes ? fmtMinutes(card.totalMinutes) : '—'),
    ),
  );
}

function nameOf(boot, id) {
  return boot.team.members.find((m) => m.id === id)?.name ?? id;
}