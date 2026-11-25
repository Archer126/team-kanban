// 本周看板：四列 + 拖拽/按钮/方向键流转 + 卡片弹窗 + 归档入口。

import { api, identity } from '../api.js';
import { el, clear, toast, showModal, closeModal, confirmDialog, fmtMinutes, fmtTime, md, mdRange, segmented, autoGrow, dateField } from '../ui.js';
import { reload } from '../main.js';
import { weekLabel, weekLabelWithRange, carryOverText } from '../period.js';
import { digestPreview } from './digestPreview.js';

const COLUMNS = [
  { key: 'todo', label: '未开始', color: 'var(--s-todo)' },
  { key: 'in_progress', label: '进行中', color: 'var(--s-progress)' },
  { key: 'in_review', label: '待讨论', color: 'var(--s-review)' },
  { key: 'done', label: '已完成', color: 'var(--s-done)' },
];

const STATUS_LABELS = Object.fromEntries(COLUMNS.map((c) => [c.key, c.label]));
const PRIORITY_LABELS = { high: '高', normal: '中', low: '低' };

// 成员过滤：null = 全部
let ownerFilter = null;

export async function renderBoard(root, boot) {
  const me = identity.get();
  const mine = boot.cards.filter((c) => c.owner === me);

  root.append(topbar(boot, me, mine));
  if (boot.lagWeeks > 0) root.append(lagBanner(boot));

  const board = el('div', { class: 'board' });
  root.append(board);
  renderColumns(board, boot, me);
}

/** 按当前 ownerFilter 重建四列。 */
function renderColumns(board, boot, me) {
  clear(board);
  for (const col of COLUMNS) board.append(column(col, boot, me));
}

function setOwnerFilter(id, boot, me) {
  ownerFilter = id;
  const board = document.querySelector('.board');
  if (board) renderColumns(board, boot, me);
  // 同步顶部分段单选的选中态
  const v = id ?? '';
  for (const b of document.querySelectorAll('.topbar .seg button')) {
    const on = b.dataset.value === v;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  }
}

function topbar(boot, me, mine) {
  const nameOf = (id) => boot.team.members.find((m) => m.id === id)?.name ?? id;
  const running = mine.filter((c) => c.status === 'in_progress').length;

  return el('div', { class: 'topbar' },
    el('div', {},
      el('h1', { class: 'week-title' }, weekLabel(boot.week)),
      el('div', { class: 'week-sub' }, `${md(boot.weekRange.start)} - ${md(boot.weekRange.end)} · 我：${nameOf(me)} · 手头 ${running} 项`),
    ),
    el('div', { class: 'spacer' }),
    ownerFilterBar(boot, me),
    el('div', { class: 'week-actions' },
      el('button', { class: 'btn', onClick: () => openCardDialog({ boot }) }, '新建卡片'),
      el('button', { class: 'btn btn-primary', onClick: () => openArchiveDialog(boot) }, '归档本周'),
      el('button', {
        class: 'identity-chip',
        title: '切换身份',
        onClick: async () => { (await import('../main.js')).switchIdentity(); },
      }, nameOf(me), ' ▾'),
    ),
  );
}

function ownerFilterBar(boot, me) {
  return segmented({
    ariaLabel: '按成员过滤',
    wrap: true,
    value: ownerFilter ?? '',
    items: [
      { value: '', label: '全部', title: '显示全部成员' },
      ...boot.team.members.map((m) => ({
        value: m.id,
        label: m.name,
        title: `只看 ${m.name}`,
        strong: m.id === me,
      })),
    ],
    onChange: (v) => setOwnerFilter(v || null, boot, me),
  });
}

function lagBanner(boot) {
  return el('div', { class: 'lag-banner' },
    el('span', {}, `看板已落后 ${boot.lagWeeks} 周，请归档。`),
    el('button', { onClick: () => openArchiveDialog(boot) }, '去归档'),
  );
}

function column(col, boot, me) {
  const cards = boot.cards
    .filter((c) => c.status === col.key)
    .filter((c) => !ownerFilter || c.owner === ownerFilter)
    .sort(sortCards);

  const head = el('div', { class: 'col-head' },
    el('span', { class: 'dot', style: `background:${col.color}` }),
    el('h2', {}, col.label),
    el('span', { class: 'count' }, String(cards.length)),
  );

  const list = el('div', { class: 'col-list', dataset: { status: col.key } });
  for (const card of cards) list.append(cardNode(card, boot, me));

  // 整列都是投放区：卡片之间的空白也能接住
  list.addEventListener('dragover', (e) => {
    if (!dragging) return;
    e.preventDefault();                 // 不阻止就收不到 drop
    e.dataTransfer.dropEffect = 'move';
    markDropTarget(list);
  });
  list.addEventListener('dragleave', (e) => {
    // 在子元素之间移动也会触发 dragleave，只有真正离开本列才清除
    if (e.relatedTarget && list.contains(e.relatedTarget)) return;
    list.classList.remove('drop-target');
  });
  list.addEventListener('drop', (e) => {
    // 优先读 dataTransfer：拖拽过程中若有人 reload 重建了 DOM，
    // 模块变量可能已被 dragend 提前清空，但拖动载荷还在。
    const id = dragging || e.dataTransfer?.getData('text/plain');
    if (!id) return;
    e.preventDefault();
    // drop 先于 dragend：这里清掉状态，dragend 再清一次也无害
    dragging = null;
    clearDropMarks();
    const card = boot.cards.find((c) => c.id === id);
    if (card) moveTo(card, col.key);
  });

  return el('section', { class: 'column' }, head, list);
}

/** 拖拽中的卡片 id（模块级，因为 drag 事件不跨元素共享状态）。 */
let dragging = null;

function markDropTarget(list) {
  for (const n of document.querySelectorAll('.col-list.drop-target')) n.classList.remove('drop-target');
  list.classList.add('drop-target');
}

function clearDropMarks() {
  for (const n of document.querySelectorAll('.col-list.drop-target')) n.classList.remove('drop-target');
}

function sortCards(a, b) {
  const rank = { high: 0, normal: 1, low: 2 };
  const r = (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1);
  return r !== 0 ? r : (a.order ?? 0) - (b.order ?? 0);
}

function cardNode(card, boot, me) {
  const isMine = card.owner === me;

  const node = el('article', {
    class: `card${isMine ? ' mine' : ''}${card.overdue ? ' overdue' : ''}`,
    dataset: { id: card.id, status: card.status },
    tabindex: '0',
    draggable: 'true',
    'aria-label': `卡片：${card.title}，${STATUS_LABELS[card.status] ?? card.status}`,
    onClick: () => openCardDialog({ boot, card }),
    onKeydown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCardDialog({ boot, card }); }
      // 键盘也能流转：方向键左右移一列
      const order = COLUMNS.map((c) => c.key);
      const at = order.indexOf(card.status);
      let next = null;
      if (e.key === 'ArrowRight') next = order[at + 1] ?? null;
      if (e.key === 'ArrowLeft') next = order[at - 1] ?? null;
      if (next) { e.preventDefault(); moveTo(card, next); }
    },
    onDragstart: (e) => {
      dragging = card.id;
      node.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      // Firefox 需要设置数据才会真正开始拖动
      e.dataTransfer.setData('text/plain', card.id);
    },
    onDragend: () => {
      dragging = null;
      node.classList.remove('dragging');
      clearDropMarks();
    },
  },
    el('h3', { class: 'card-title' },
      card.priority === 'high' ? el('span', { class: 'title-strong' }, card.title) : card.title,
    ),
    el('div', { class: 'card-meta' },
      el('span', { class: 'owner' }, card.ownerName),
      cardWindow(card),
    ),
    (card.overdue || card.carryOverFrom) ? el('div', { class: 'card-flags' },
      card.overdue ? el('span', { class: 'flag-overdue' }, '逾期') : null,
      card.carryOverFrom ? el('span', { class: 'flag-carry' }, carryOverText(card.carryOverFrom)) : null,
    ) : null,
    cardFoot(card),
  );
  return node;
}

/**
 * 姓名行右侧的计划周期（月.日）。没填计划日期就不占位——
 * 空着一格比显示一个没有意义的破折号更安静。
 */
function cardWindow(card) {
  const text = mdRange(card.plannedStart, card.plannedEnd);
  if (!text) return null;
  return el('span', {
    class: 'plan-window',
    title: `计划周期：${card.plannedStart ?? '未定'} → ${card.plannedEnd ?? '未定'}`,
  }, text);
}

/**
 * 卡片底部一行：左侧优先级（高/中/低），右侧用时与流转按钮。
 * 优先级三种都写出来——中档省略会让人以为是没填。
 */
function cardFoot(card) {
  const prio = PRIORITY_LABELS[card.priority] ?? '中';
  const foot = el('div', { class: 'card-foot' },
    el('span', { class: `prio prio-${card.priority ?? 'normal'}` }, prio),
    el('span', { class: 'time' }, card.totalMinutes ? fmtMinutes(card.totalMinutes) : '—'),
  );

  const next = card.status === 'todo' ? 'in_progress'
    : card.status === 'in_progress' ? 'done' : null;
  if (next) {
    foot.append(el('button', {
      class: `btn btn-sm${next === 'done' ? ' btn-primary' : ''}`,
      onClick: (e) => { e.stopPropagation(); moveTo(card, next); },
    }, next === 'done' ? '完成' : '开始'));
  }
  return foot;
}

/** 把卡片移到目标状态（拖拽、按钮、方向键共用这一条路径）。 */
async function moveTo(card, status) {
  if (status === card.status) return;
  try {
    await api.updateCard(card.id, { status });
    await reload();
    toast(`已移到「${STATUS_LABELS[status] ?? status}」`);
  } catch (err) {
    if (err.code === 'version_conflict') {
      toast('有人刚改过看板，已为你刷新。', true);
      await reload();
    } else {
      toast(err.message, true);
    }
  }
}

// ---------- 卡片弹窗 ----------

export function openCardDialog({ boot, card }) {
  const me = identity.get();
  const isNew = !card;
  const members = boot.team.members;

  const titleInput = el('input', { value: card?.title ?? '', placeholder: '要做什么' });
  const criteriaInput = el('textarea', {
    value: card?.acceptanceCriteria ?? '',
    placeholder: '做到什么程度算做完（必填）',
  });
  const descInput = el('textarea', { value: card?.description ?? '', placeholder: '补充说明（可选）' });
  // 描述常是长文本，上限收着点；完成标准是核心字段，多给点空间
  autoGrow(descInput, { min: 56, max: 160 });
  autoGrow(criteriaInput, { min: 64, max: 240 });
  const ownerSelect = el('select', {}, ...members.map((m) => el('option', { value: m.id, selected: m.id === (card?.owner ?? me) }, m.name)));
  const statusSelect = el('select', {},
    el('option', { value: 'todo', selected: card?.status === 'todo' }, '未开始'),
    el('option', { value: 'in_progress', selected: card?.status === 'in_progress' }, '进行中'),
    el('option', { value: 'in_review', selected: card?.status === 'in_review' }, '待讨论'),
    el('option', { value: 'done', selected: card?.status === 'done' }, '已完成'),
  );
  const prioritySelect = el('select', {},
    el('option', { value: 'high', selected: card?.priority === 'high' }, '高'),
    el('option', { value: 'normal', selected: card?.priority === 'normal' || !card }, '中'),
    el('option', { value: 'low', selected: card?.priority === 'low' }, '低'),
  );
  const startInput = dateField({
    ariaLabel: '计划开始日期',
    value: card?.plannedStart ?? '',
    placeholder: '未设定',
  });
  const endInput = dateField({
    ariaLabel: '计划截止日期',
    value: card?.plannedEnd ?? '',
    placeholder: '未设定',
  });

  const criteriaLocked = card?.status === 'done';
  if (criteriaLocked) {
    criteriaInput.disabled = true;
    criteriaInput.title = '已完成的卡片不能修改完成标准，拖回"进行中"后可改。';
  }

  const errBox = el('div', { class: 'error-text', hidden: true });

  const body = el('div', {},
    el('label', { class: 'field' }, el('span', {}, '标题'), titleInput),
    el('label', { class: 'field' }, el('span', {}, '描述'), descInput),
    el('label', { class: 'field hand' }, el('span', {}, '完成标准' + (criteriaLocked ? '（已完成，不可修改）' : '')), criteriaInput),
    el('div', { class: 'field-row' },
      el('label', { class: 'field' }, el('span', {}, '负责人'), ownerSelect),
      el('label', { class: 'field' }, el('span', {}, '状态'), statusSelect),
    ),
    el('div', { class: 'field-row' },
      el('label', { class: 'field' }, el('span', {}, '优先级'), prioritySelect),
      el('label', { class: 'field' }, el('span', {}, '计划开始'), startInput),
      el('label', { class: 'field' }, el('span', {}, '计划截止'), endInput),
    ),
    card ? timeSection(card) : null,
    card ? logSection(card.id, boot) : null,
    errBox,
  );

  const actions = [el('button', { class: 'btn btn-ghost', onClick: closeModal }, '取消')];
  if (card && card.status === 'todo') {
    actions.push(el('button', { class: 'btn', onClick: async () => {
      try { await api.updateCard(card.id, { status: 'in_progress' }); closeModal(); await reload(); toast('已开始'); }
      catch (err) { toast(err.message, true); }
    } }, '开始'));
  }
  if (card && card.status === 'in_progress') {
    actions.push(el('button', { class: 'btn', onClick: async () => {
      try { await api.updateCard(card.id, { status: 'done' }); closeModal(); await reload(); toast('已完成'); }
      catch (err) { toast(err.message, true); }
    } }, '完成'));
  }
  if (card) actions.push(el('button', { class: 'btn btn-danger', onClick: () => remove(card) }, '删除'));
  actions.push(el('button', { class: 'btn btn-primary', onClick: () => save() }, isNew ? '创建' : '保存'));

  async function save() {
    errBox.hidden = true;
    const payload = {
      title: titleInput.value.trim(),
      acceptanceCriteria: criteriaInput.disabled ? undefined : criteriaInput.value.trim(),
      description: descInput.value,
      owner: ownerSelect.value,
      status: statusSelect.value,
      priority: prioritySelect.value,
      plannedStart: startInput.value || null,
      plannedEnd: endInput.value || null,
    };
    try {
      if (!payload.title) { errBox.textContent = '标题不能为空。'; errBox.hidden = false; titleInput.focus(); return; }
      if (!criteriaInput.disabled && !payload.acceptanceCriteria) {
        errBox.textContent = '完成标准不能为空，也不能清空为空。'; errBox.hidden = false; criteriaInput.focus(); return;
      }
      if (payload.plannedStart && payload.plannedEnd && payload.plannedStart > payload.plannedEnd) {
        errBox.textContent = '计划截止不能早于计划开始。'; errBox.hidden = false; return;
      }
      if (isNew) await api.createCard(payload);
      else await api.updateCard(card.id, payload);
      closeModal();
      await reload();
      toast(isNew ? '已创建' : '已保存');
    } catch (err) {
      errBox.textContent = Array.isArray(err.detail) ? err.detail.map((d) => d.message).join(' ') : err.message;
      errBox.hidden = false;
      if (err.code === 'version_conflict') await reload();
    }
  }

  async function remove(c) {
    const ok = await confirmDialog({ title: '删除卡片', message: `确定删除「${c.title}」？`, confirmText: '删除', danger: true });
    if (!ok) return;
    try { await api.deleteCard(c.id); closeModal(); await reload(); toast('已删除'); }
    catch (err) { toast(err.message, true); }
  }

  showModal({ title: isNew ? '新建卡片' : '编辑卡片', subtitle: isNew ? '完成标准是必填的' : null, body, actions });
}

function timeSection(card) {
  const cell = (label, value) => el('div', { class: 'time-cell' },
    el('div', { class: 'label' }, label),
    el('div', { class: value ? 'value' : 'value muted' }, value ? fmtTime(value) : '—'),
  );
  return el('div', { class: 'detail-section' },
    el('div', { class: 'label' }, '时间'),
    el('div', { class: 'time-grid' },
      cell('实际开始', card.startedAt),
      cell('实际完成', card.completedAt),
      el('div', { class: 'time-cell' },
        el('div', { class: 'label' }, '用时'),
        el('div', { class: 'value' }, card.totalMinutes ? fmtMinutes(card.totalMinutes) : '—'),
      ),
    ),
  );
}

function logSection(cardId, boot) {
  const logs = (boot.log || []).filter((l) => l.cardId === cardId).slice(-8).reverse();
  if (!logs.length) return null;
  const nameOf = (id) => boot.team.members.find((m) => m.id === id)?.name ?? id;
  const labels = { create: '创建', update: '更新', delete: '删除', status_change: '改状态' };
  return el('div', { class: 'detail-section' },
    el('div', { class: 'label' }, '操作记录'),
    el('ul', { class: 'log-list' },
      logs.map((l) => el('li', {}, `${l.at.slice(5, 16).replace('T', ' ')} · ${nameOf(l.by)} · ${labels[l.action] || l.action}`)),
    ),
  );
}

// ---------- 归档弹窗 ----------

async function openArchiveDialog(boot) {
  const errBox = el('div', { class: 'error-text', hidden: true });

  const done = boot.cards.filter((c) => c.status === 'done').length;
  const carried = boot.cards.filter((c) => c.status !== 'done').length;

  // 清单直接摊在弹窗里：每周五抄一份去线下写周报，是归档前唯一的动作。
  // 取 boot.cards 的快照，归档后卡片会迁移，这份仍然是归档时刻的样子。
  const digest = digestPreview({ team: boot.team, week: boot.week, cards: boot.cards });

  const body = el('div', { class: 'archive-dialog' },
    el('p', { class: 'muted archive-summary' },
      `将归档${weekLabel(boot.week)}：完成 ${done} · 顺延 ${carried}。归档后本周数据只读。`),
    boot.lagWeeks > 0 ? el('div', { class: 'lag-banner', style: 'margin:0 0 12px' }, `注意：正在补归档，之后还需归档 ${boot.lagWeeks} 次。`) : null,
    digest.node,
    errBox,
  );

  const archiveBtn = el('button', { class: 'btn btn-primary', onClick: async () => {
    const sure = await confirmDialog({
      title: '确认归档',
      message: `确定归档${weekLabel(boot.week)}吗？\n建议本周五或下周一归档本周工作。`,
      confirmText: '确认归档',
      cancelText: '再看看',
    });
    if (!sure) return;

    archiveBtn.disabled = true;
    try {
      await api.archive({});
      closeModal();
      await reload();
      toast('已归档，新一周已开启');
    } catch (err) {
      archiveBtn.disabled = false;
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  } }, '确认归档');

  // 「确认归档」是终点动作，占主按钮；复制是前置动作，用普通按钮。
  // 顺序：取消 / 下载 / 复制清单 / 确认归档 —— 复制紧挨确认，符合"抄完就归档"的动线。
  const actions = [
    el('button', { class: 'btn btn-ghost', onClick: closeModal }, '取消'),
    el('button', { class: 'btn', onClick: () => digest.download() }, '下载 .md'),
    el('button', { class: 'btn', onClick: () => digest.copy() }, '复制清单'),
    archiveBtn,
  ];

  showModal({
    title: `归档${weekLabel(boot.week)}`,
    subtitle: '复制清单去线下写周报；确认归档后本周数据只读',
    body,
    actions,
    wide: true,
  });
}