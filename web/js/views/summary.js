// 个人看板：默认自己，成员平铺单选可互看；区间可切换。

import { api, identity } from '../api.js';
import { el, fmtMinutes, md, fmtDate, toast, segmented, dateField } from '../ui.js';
import { navigate } from '../main.js';
import { weekLabel, weekStart } from '../period.js';
import { openCardDetail } from './cardDetail.js';

const STATUS_LABELS = { todo: '未开始', in_progress: '进行中', in_review: '待讨论', done: '已完成' };

export async function renderSummary(root, boot, route) {
  const me = identity.get();
  const memberId = route.member || me;
  const nameOf = (id) => boot.team.members.find((m) => m.id === id)?.name ?? id;

  // 区间放在 hash 上：切成员时保留用户选的那段，而不是甩回"本周"
  let preset = route.preset || 'week';
  const custom = route.start && route.end ? { start: route.start, end: route.end } : null;

  const head = el('div', { class: 'page-head' },
    el('h1', {}, '个人看板'),
  );
  root.append(head);

  // 只在事件回调里调用，那时 startInput/endInput 已初始化
  function summaryHash(extra = {}) {
    const q = new URLSearchParams();
    q.set('member', extra.member ?? memberId);
    q.set('preset', extra.preset ?? preset);
    if ((extra.preset ?? preset) === 'custom') {
      const s = extra.start ?? startInput.value;
      const e = extra.end ?? endInput.value;
      if (s) q.set('start', s);
      if (e) q.set('end', e);
    }
    return `#/summary?${q}`;
  }

  // 成员切换：与看板顶部同一套分段单选
  const memberPicker = segmented({
    ariaLabel: '选择成员',
    value: memberId,
    items: boot.team.members.map((m) => ({
      value: m.id,
      label: m.name,
      strong: m.id === me,
    })),
    onChange: (id) => navigate(summaryHash({ member: id })),
  });

  const PRESETS = [
    { key: 'week', label: '本周' },
    { key: 'month', label: '本月' },
    { key: '3m', label: '近 3 月' },
    { key: 'custom', label: '自定义' },
  ];

  const rangePicker = segmented({
    ariaLabel: '选择时间区间',
    value: preset,
    items: PRESETS.map((p) => ({ value: p.key, label: p.label })),
    onChange: (key) => {
      if (key === 'custom') { activatePreset('custom'); return; } // 先填日期再应用
      navigate(summaryHash({ preset: key }));
    },
  });

  const startInput = dateField({
    ariaLabel: '区间开始日期',
    value: custom?.start ?? '',
    placeholder: '开始日期',
  });
  const endInput = dateField({
    ariaLabel: '区间结束日期',
    value: custom?.end ?? '',
    placeholder: '结束日期',
  });
  const rangeSep = el('span', { class: 'range-sep', 'aria-hidden': 'true' }, '至');
  startInput.hidden = preset !== 'custom';
  rangeSep.hidden = preset !== 'custom';
  endInput.hidden = preset !== 'custom';
  const applyBtn = el('button', { class: 'btn', hidden: preset !== 'custom', onClick: () => {
    if (!startInput.value || !endInput.value) return toast('请选择起止日期', true);
    // 自定义区间也写进 hash，切成员时能原样带过去
    navigate(summaryHash({ preset: 'custom', start: startInput.value, end: endInput.value }));
  } }, '应用');

  // 成员与区间同处一行：成员靠左，区间靠右；放不下时整体折行
  root.append(el('div', { class: 'summary-controls' },
    memberPicker,
    el('div', { class: 'spacer' }),
    rangePicker, startInput, rangeSep, endInput, applyBtn,
  ));

  const content = el('div', {});
  root.append(content);

  function activatePreset(key) {
    preset = key;
    for (const b of rangePicker.children) {
      const on = b.dataset.value === key;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    startInput.hidden = key !== 'custom';
    rangeSep.hidden = key !== 'custom';
    endInput.hidden = key !== 'custom';
    applyBtn.hidden = key !== 'custom';
  }

  async function load(key, custom) {
    content.replaceChildren(el('div', { class: 'muted', style: 'padding:20px 0' }, '加载中…'));
    let range = custom;
    if (!range) {
      const today = new Date();
      // 必须用本地日历日，toISOString 会转 UTC，东八区会整体前移一天
      const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (key === 'week') {
        range = { start: boot.weekRange.start, end: boot.weekRange.end };
      } else if (key === 'month') {
        const y = today.getFullYear(), m = today.getMonth();
        range = { start: iso(new Date(y, m, 1)), end: iso(new Date(y, m + 1, 0)) };
      } else if (key === '3m') {
        // 含当月在内的最近三个自然月，与左侧周尺的窗口口径一致
        const y = today.getFullYear(), m = today.getMonth();
        range = { start: iso(new Date(y, m - 2, 1)), end: iso(new Date(y, m + 1, 0)) };
      }
    }
    try {
      const data = await api.memberSummary(memberId, range);
      // 自定义区间时日期已经写在上面两个框里，正文再报一遍是重复
      renderData(content, data, boot, nameOf, { showRange: key !== 'custom' });
    } catch (err) {
      content.replaceChildren(el('div', { class: 'empty-state' }, `加载失败：${err.message}`));
    }
  }

  activatePreset(preset);
  load(preset, custom);
}

function renderData(content, data, boot, nameOf, { showRange = true } = {}) {
  const { summary, detail, trend, range } = data;

  const stats = el('div', { class: 'stat-row' },
    stat(fmtMinutes(summary.minutes), '用时合计'),
    stat(String(summary.completed), '完成'),
    stat(String(summary.inProgress), '进行中'),
    summary.onTimeSample
      ? stat(`${summary.onTimeHit}/${summary.onTimeSample}`, '按期')
      : stat('—', '按期', '已完成且设了计划截止才算'),
  );

  const parts = [stats];
  // 与全站日期写法一致：2026.11.1 至 2026.11.30，不用 ISO 的横杠写法
  if (showRange && range?.start) {
    parts.unshift(el('div', { class: 'muted mini range-caption' },
      `${fmtDate(range.start)} 至 ${fmtDate(range.end)}`));
  }

  // 趋势柱线：只画真实高度，柱子之间留白，不画灰色底槽。
  // 标签用周起始日期（9.7），跨月也不会像「第1周」那样重名。
  if (trend.length > 1) {
    const max = Math.max(...trend.map((t) => t.minutes), 1);
    const chart = el('div', { class: 'trend' },
      ...trend.map((t) => {
        const h = Math.max(2, Math.round((t.minutes / max) * 56));
        return el('div', { class: 'trend-item', title: weekLabel(t.week) },
          el('div', { class: 'val' }, t.minutes ? fmtMinutes(t.minutes) : ''),
          el('div', { class: 'bar' },
            el('span', { class: t.minutes ? null : 'zero', style: `height:${h}px` })),
          el('div', { class: 'lbl' }, md(weekStart(t.week))),
        );
      }),
    );
    parts.push(el('div', {}, el('div', { class: 'section-label' }, '按周用时'), chart));
  }

  // 明细表：已删除的卡默认折叠，可一键展开（data-model 的约定）
  const live = detail.filter((d) => !d.deleted);
  const gone = detail.filter((d) => d.deleted);
  let showDeleted = false;

  const buildTable = () => {
    const rows = showDeleted ? detail : live;
    return el('table', { class: 'data' },
      el('thead', {}, el('tr', {},
        el('th', {}, '卡片'), el('th', {}, '状态'), el('th', {}, '计划'),
        el('th', { class: 'num' }, '用时'), el('th', {}, '按期'),
      )),
      el('tbody', {}, ...rows.map((d) => el('tr', {
        class: `clickable-row${d.deleted ? ' deleted-row' : ''}`,
        tabindex: '0',
        'aria-label': `卡片：${d.title}`,
        onClick: () => openDetail(d, boot),
        onKeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(d, boot); }
        },
      },
        el('td', {}, d.title, d.deleted ? el('span', { class: 'muted mini' }, ' （已删除）') : null),
        el('td', {}, STATUS_LABELS[d.status] || d.status),
        el('td', { class: 'muted mini' },
          d.plannedStart || d.plannedEnd
            ? `${d.plannedStart ? md(d.plannedStart) : '—'} ~ ${d.plannedEnd ? md(d.plannedEnd) : '—'}`
            : '—'),
        el('td', { class: 'num' }, fmtMinutes(d.minutes)),
        el('td', {}, d.onTime === null ? '—' : d.onTime ? '是' : '否'),
      ))),
    );
  };

  if (detail.length) {
    const tableSlot = el('div', {}, buildTable());
    const head = el('div', { class: 'section-head' },
      el('div', { class: 'section-label' }, '明细'),
      gone.length
        ? el('button', {
          class: 'link-btn',
          'aria-pressed': 'false',
          onClick: (e) => {
            showDeleted = !showDeleted;
            e.currentTarget.setAttribute('aria-pressed', showDeleted ? 'true' : 'false');
            e.currentTarget.textContent = showDeleted
              ? `隐藏已删除（${gone.length}）`
              : `显示已删除（${gone.length}）`;
            tableSlot.replaceChildren(buildTable());
          },
        }, `显示已删除（${gone.length}）`)
        : null,
    );
    parts.push(el('div', {}, head, tableSlot));
  } else {
    parts.push(el('div', { class: 'empty-state' }, '这个区间没有工作记录。'));
  }

  content.replaceChildren(...parts);
}

function openDetail(d, boot) {
  openCardDetail(
    { ...d, ownerName: boot.team.members.find((m) => m.id === d.owner)?.name ?? d.owner },
    { reason: '个人看板为只读视图，如需修改请到本周看板' },
  );
}

function stat(n, label, hint) {
  return el('div', { class: 'stat' },
    el('div', { class: 'n' }, n),
    el('div', { class: 'l' }, label),
    hint ? el('div', { class: 'hint' }, hint) : null,
  );
}