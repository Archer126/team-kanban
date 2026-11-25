// 入口：全局状态、hash 路由、周尺、身份门。

import { api, identity, setVersion, getVersion } from './api.js';
import { el, clear, $ } from './ui.js';
import { renderBoard } from './views/board.js';
import { renderArchive, renderArchiveDetail } from './views/archive.js';
import { renderSummary } from './views/summary.js';
import { monthOfWeek, recentMonths, monthLabel } from './period.js';

export const state = {
  boot: null,
  route: { name: 'board' },
};

export async function reload() { await refresh(); }

const view = () => document.getElementById('view');
const ruler = () => document.getElementById('ruler');

async function refresh() {
  const boot = await api.bootstrap();
  state.boot = boot;
  setVersion(boot.version);
  renderRuler();
  await renderRoute();
}

const ROUTES = {
  board: renderBoard,
  archive: renderArchive,
  archiveDetail: renderArchiveDetail,
  summary: renderSummary,
};

async function renderRoute() {
  const node = view();
  clear(node);
  renderRuler(); // 路由变化时同步周尺高亮
  const fn = ROUTES[state.route.name] || renderBoard;
  try {
    await fn(node, state.boot, state.route);
  } catch (err) {
    node.append(el('div', { class: 'empty-state' }, `加载失败：${err.message}`));
  }
}

// ---------- 路由 ----------

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  const params = new URLSearchParams(query || '');
  if (parts[0] === 'archive' && parts[1]) {
    return { name: 'archiveDetail', week: parts[1] };
  }
  if (parts[0] === 'archive') return { name: 'archive' };
  if (parts[0] === 'summary') {
    // 区间参数留在 hash 里，切换成员时不会把用户选的区间甩回"本周"
    return {
      name: 'summary',
      member: params.get('member'),
      preset: params.get('preset') || undefined,
      start: params.get('start') || undefined,
      end: params.get('end') || undefined,
    };
  }
  return { name: 'board' };
}

export function navigate(hash) {
  if (location.hash === hash) { onHashChange(); } else { location.hash = hash; }
}

async function onHashChange() {
  state.route = parseHash();
  if (!state.boot) return;
  await renderRoute();
  // 视图切换后可聚焦主区域
  view().setAttribute('tabindex', '-1');
}

// ---------- 时间线（按月折叠） ----------

/** 把"正在看的周"滚到列表可见区域中央。 */
function revealWeek(scroller) {
  const target = scroller.querySelector('.ruler-week.viewing, .ruler-week.current');
  if (!target) return;
  const sRect = scroller.getBoundingClientRect();
  const tRect = target.getBoundingClientRect();
  if (sRect.height < tRect.height) return; // 太矮，放不下一整行，不强求
  if (tRect.top < sRect.top || tRect.bottom > sRect.bottom) {
    scroller.scrollTop += tRect.top - sRect.top - (sRect.height - tRect.height) / 2;
  }
}

/**
 * 窗口变矮、或字体异步到位改了行高，都会把滚动容器压到看不见当前周——
 * 它不会自己滚回来。这里在容器尺寸变化、以及字体就绪后各补一次居中。
 */
let rulerObserver = null;
function watchRulerHeight(scroller) {
  rulerObserver?.disconnect();
  if (typeof ResizeObserver === 'undefined') return;
  let lastH = -1;
  rulerObserver = new ResizeObserver(() => {
    const h = scroller.clientHeight;
    if (h === lastH) return;
    lastH = h;
    revealWeek(scroller);
  });
  rulerObserver.observe(scroller);
  // 网络字体比首帧晚到，行高一变滚动位置就偏了
  document.fonts?.ready.then(() => {
    if (scroller.isConnected) revealWeek(scroller);
  });
}

const expandedMonths = new Set();
let monthsInit = false;

/** 侧栏显示几个自然月（含当月）。更早的周去「历史归档」看。 */
const RULER_MONTHS = 3;

/** 该周在其月份内的序号（周一所属月，从 1 起） */
function weekOfMonthIndex(monday) {
  const day = Number(monday.slice(8, 10));
  return Math.floor((day - 1) / 7) + 1;
}

/** 列出某月（'YYYY-MM'）里所有周一。月份从 1 到 12 完整覆盖。 */
function mondaysOfMonth(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const dow = first.getUTCDay() || 7;          // 1=周一 … 7=周日
  const offset = (8 - dow) % 7;                // 到下一个周一的天数
  const out = [];
  for (let day = 1 + offset; ; day += 7) {
    const dt = new Date(Date.UTC(y, m - 1, day));
    if (dt.getUTCMonth() !== m - 1) break;
    out.push(`${y}-${String(m).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`);
  }
  return out;
}

function renderRuler() {
  const node = ruler();
  clear(node);
  const current = state.boot.week;
  const currentMonth = state.boot.weekStartsOn.slice(0, 7);

  const viewing = state.route.week || (state.route.name === 'board' ? current : null);

  // 只看最近 3 个自然月（含当月）。更早的周交给「历史归档」，
  // 侧栏永远只是一小段可翻的最近记录，不会越堆越长。
  const months = recentMonths(currentMonth, RULER_MONTHS);

  if (!monthsInit) {
    expandedMonths.add(currentMonth);
    monthsInit = true;
  }

  // 正在查看的周若落在窗口之外（从历史归档钻进来的旧周），
  // 把它所在的月临时插到最前面，免得高亮凭空消失。
  const viewingMonth = viewing ? monthOfWeek(viewing) : null;
  if (viewingMonth && !months.includes(viewingMonth)) {
    months.unshift(viewingMonth);
    expandedMonths.add(viewingMonth);
  } else if (viewingMonth) {
    expandedMonths.add(viewingMonth);
  }

  const scroller = el('div', { class: 'ruler-list' });
  for (const key of months) {
    const [y, m] = key.split('-');
    const isExpanded = expandedMonths.has(key);
    const isCurrentMonth = key === currentMonth;
    // 跨年时补上年份，否则两个"12 月"分不清
    const label = monthLabel(key, currentMonth.slice(0, 4));

    scroller.append(el('button', {
      class: `ruler-month${isCurrentMonth ? ' current-month' : ''}`,
      'aria-expanded': isExpanded ? 'true' : 'false',
      onClick: () => {
        if (expandedMonths.has(key)) expandedMonths.delete(key);
        else expandedMonths.add(key);
        renderRuler();
      },
    }, el('span', { class: 'caret' }, isExpanded ? '▾' : '▸'), el('span', {}, label)));

    if (!isExpanded) continue;

    mondaysOfMonth(key).forEach((monday, i) => {
      const week = weekIdOf(monday);
      const isCurrent = week === current;
      const isViewing = week === viewing;
      // 未来周（当前周之后）不展示
      if (week > current) return;
      const weekText = `第${i + 1}周`;
      const cls = isCurrent
        ? `ruler-week current${isViewing ? ' viewing' : ''}`
        : `ruler-week past${isViewing ? ' viewing' : ''}`;
      scroller.append(el('button', {
        class: cls,
        title: `${y}年${Number(m)}月第${i + 1}周`,
        'aria-current': isViewing ? 'true' : null,
        onClick: () => {
          if (isCurrent) navigate('#/');
          else navigate(`#/archive/${week}`);
        },
      }, el('span', { class: 'tick' }), weekText));
    });
  }

  node.append(scroller);

  // 让"当前查看的那一周"始终落在可见区域内（窗口变矮时尤其重要）
  // 连等两帧：第一帧可能还落在上一次渲染的旧节点上，布局也未稳定
  requestAnimationFrame(() => requestAnimationFrame(() => revealWeek(scroller)));
  watchRulerHeight(scroller);

  node.append(el('div', { class: 'ruler-nav' },
    navLink('#/', '本周看板'),
    navLink('#/summary', '个人看板'),
    navLink('#/archive', '历史归档'),
  ));
}

function navLink(hash, label) {
  const active = location.hash === hash || (hash !== '#/' && location.hash.startsWith(hash));
  return el('button', {
    class: 'ruler-link' + (active ? ' active' : ''),
    onClick: () => navigate(hash),
  }, label);
}

// 本地日期工具（避免额外请求）
function addDaysStr(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + days * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${p(dt.getUTCMonth() + 1)}-${p(dt.getUTCDate())}`;
}
function weekIdOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dow = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dow);
  const isoYear = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

// ---------- 身份 ----------

function showIdentityGate() {
  const gate = document.getElementById('identity');
  const select = document.getElementById('identity-select');
  clear(select);
  for (const m of state.boot.team.members) {
    select.append(el('option', { value: m.id }, m.name));
  }
  if (identity.get()) select.value = identity.get();
  gate.hidden = false;
  document.getElementById('identity-form').onsubmit = (e) => {
    e.preventDefault();
    identity.set(select.value);
    gate.hidden = true;
    refresh();
  };
}

// ---------- 启动 ----------

async function boot() {
  // 允许用 ?as=<成员id> 直接指定身份（身份本就自我声明，见 ADR-0001）
  const asParam = new URLSearchParams(location.search).get('as');
  if (asParam) identity.set(asParam);

  const res = await fetch('/api/bootstrap');
  if (!res.ok) {
    view().append(el('div', { class: 'empty-state' }, '无法连接到服务。请确认服务已启动。'));
    return;
  }
  state.boot = await res.json();
  setVersion(state.boot.version);

  if (!identity.get()) {
    showIdentityGate();
    renderRuler();
    return;
  }
  // 身份可能已不在名单
  if (!state.boot.team.members.some((m) => m.id === identity.get())) {
    showIdentityGate();
    return;
  }

  state.route = parseHash();
  renderRuler();
  await renderRoute();
}

window.addEventListener('hashchange', onHashChange);
window.addEventListener('focus', async () => {
  // 回到页面时同步最新数据（他人可能已改动）
  if (!state.boot || !identity.get()) return;
  try {
    const boot = await api.bootstrap();
    if (boot.version !== getVersion()) {
      state.boot = boot;
      setVersion(boot.version);
      renderRuler();
      await renderRoute();
    }
  } catch { /* 忽略网络抖动 */ }
});

export function switchIdentity() {
  showIdentityGate();
}

boot();