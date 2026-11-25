// 只读卡片详情。用于历史归档与个人看板——能看，不能改。

import { el, showModal, closeModal, fmtMinutes, fmtTime, fmtDate } from '../ui.js';
import { weekLabel, carryOverText } from '../period.js';

const STATUS_LABELS = { todo: '未开始', in_progress: '进行中', in_review: '待讨论', done: '已完成' };
const PRIORITY_LABELS = { high: '高', normal: '中', low: '低' };

/**
 * @param {object} card  卡片（需含 ownerName / totalMinutes）
 * @param {object} opts  { reason: '归档数据只读' | '查看他人工作' }
 */
export function openCardDetail(card, opts = {}) {
  const reason = opts.reason || '只读';

  const row = (label, value) => el('div', { class: 'detail-row' },
    el('div', { class: 'detail-label' }, label),
    el('div', { class: 'detail-value' }, value || '—'),
  );

  const body = el('div', {},
    el('div', { class: 'detail-badges' },
      el('span', { class: `badge badge-${card.status}` }, STATUS_LABELS[card.status] || card.status),
      card.priority === 'high' ? el('span', { class: 'badge badge-high' }, '高优先级') : null,
      card.overdue ? el('span', { class: 'badge badge-overdue' }, '逾期') : null,
      card.carryOverFrom ? el('span', { class: 'badge badge-carry' }, carryOverText(card.carryOverFrom)) : null,
      card.deletedAt ? el('span', { class: 'badge' }, '已删除') : null,
    ),

    el('div', { class: 'detail-section' },
      el('div', { class: 'label' }, '完成标准'),
      card.acceptanceCriteria
        ? el('div', { class: 'hand-block' }, card.acceptanceCriteria)
        : el('div', { class: 'hand-block empty' }, '未填写'),
    ),

    el('div', { class: 'detail-section' },
      el('div', { class: 'label' }, '描述'),
      card.description
        ? el('div', { class: 'detail-text' }, card.description)
        : el('div', { class: 'detail-text muted' }, '未填写'),
    ),

    el('div', { class: 'detail-section' },
      el('div', { class: 'label' }, '归属'),
      el('div', { class: 'detail-grid' },
        row('负责人', card.ownerName || card.owner),
        row('创建人', card.createdByName || null),
      ),
    ),

    el('div', { class: 'detail-section' },
      el('div', { class: 'label' }, '时间'),
      el('div', { class: 'detail-grid' },
        row('计划周期', card.plannedStart || card.plannedEnd
          ? `${card.plannedStart ? fmtDate(card.plannedStart) : '—'} ~ ${card.plannedEnd ? fmtDate(card.plannedEnd) : '—'}`
          : '未设置'),
        row('实际开始', card.startedAt ? fmtTime(card.startedAt) : null),
        row('实际完成', card.completedAt ? fmtTime(card.completedAt) : null),
        row('用时', card.totalMinutes ? fmtMinutes(card.totalMinutes) : '—'),
      ),
    ),

    el('div', { class: 'detail-note muted mini' }, reason),
  );

  showModal({
    title: card.title,
    body,
    actions: [el('button', { class: 'btn', onClick: closeModal }, '关闭')],
  });
}
