// 轻量 DOM 工具与公共组件。

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    // textarea/input 的内容必须走属性赋值；设 attribute 对 textarea 无效
    else if (k === 'value') node.value = v;
    // 事件名大小写敏感：onClick → 'click'
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export const clear = (node) => { while (node.firstChild) node.removeChild(node.firstChild); };
export const $ = (sel, root = document) => root.querySelector(sel);

/**
 * 让 textarea 随内容长高（有上下限），避免长文本挤在 3 行小框里。
 * 用户仍然可以手动 resize，所以只在内容变化时调整，不覆盖用户拖拽。
 */
export function autoGrow(textarea, { min = 64, max = 320 } = {}) {
  const fit = () => {
    textarea.style.height = 'auto';
    const h = Math.min(max, Math.max(min, textarea.scrollHeight));
    textarea.style.height = `${h}px`;
    textarea.style.overflowY = textarea.scrollHeight > max ? 'auto' : 'hidden';
  };
  textarea.addEventListener('input', fit);
  // 首帧之后量一次：那时字体与宽度才稳定
  requestAnimationFrame(fit);
  return fit;
}

/**
 * 分段单选：一排紧挨的选项，选中的那个反白。
 * 成员切换与区间切换共用它——同一套视觉，同一套键盘和读屏语义。
 *
 * @param {object} o
 * @param {Array<{value:string,label:string,title?:string,strong?:boolean}>} o.items
 * @param {string} o.value          当前选中项的 value
 * @param {(v:string)=>void} o.onChange
 * @param {string} [o.ariaLabel]
 */
export function segmented({ items, value, onChange, ariaLabel }) {
  // 折行由 .seg 的 flex-wrap 处理（成员有 9 个，窄屏必须能折）
  const group = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': ariaLabel });
  for (const it of items) {
    const active = it.value === value;
    group.append(el('button', {
      type: 'button',
      role: 'radio',
      'aria-checked': active ? 'true' : 'false',
      class: `${active ? 'active' : ''}${it.strong ? ' is-me' : ''}`.trim() || null,
      dataset: { value: it.value },
      title: it.title ?? null,
      onClick: () => onChange(it.value),
    }, it.label));
  }
  return group;
}

export function fmtMinutes(min) {
  if (!min) return '0h';
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h && m) return `${h}h${String(m).padStart(2, '0')}`;
  if (h) return `${h}h`;
  return `${m}m`;
}

export function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function md(short) {
  // '2026-11-24' → '11.24'
  const [, m, d] = short.split('-');
  return `${Number(m)}.${Number(d)}`;
}

/**
 * 计划周期显示成 "11.24-11.28"（月.日，省略年份）。
 * 只有一端就显示单个日期；跨年时两端都补年份，否则 "12.29-1.4" 分不清哪年。
 * 全空返回 ''（调用方据此决定要不要占位）。
 */
export function mdRange(start, end) {
  if (!start && !end) return '';
  // Number() 顺带去掉前导零：'11-04' → '11.4'
  const dot = (d) => {
    const [, m, day] = d.split('-');
    return `${Number(m)}.${Number(day)}`;
  };
  if (!start) return `截止 ${dot(end)}`;
  if (!end) return `${dot(start)} 起`;
  if (start.slice(0, 4) !== end.slice(0, 4)) {
    return `${start.replaceAll('-', '.')}-${end.replaceAll('-', '.')}`;
  }
  return `${dot(start)}-${dot(end)}`;
}

/** '2026-11-24' → '2026.11.24'；带时间戳则只取日期部分 */
export function fmtDate(value) {
  if (!value) return '';
  const day = value.slice(0, 10);
  return day.replaceAll('-', '.');
}

/**
 * 日期字段：外观与 `.field input` 完全一致，显示格式固定为 2026.11.23。
 *
 * 为什么不用裸 <input type="date">：原生控件的显示格式跟随浏览器 UI 语言
 * （英文环境下必然是 mm/dd/yyyy），CSS 改不了，lang 属性也无效。
 * 这里把原生 date 输入透明地铺满整个字段（保留点击唤起日历、键盘输入、
 * 读屏语义与 showPicker），可见文字由我们按全站统一的点分格式渲染。
 * 对外暴露 .value / .hidden，调用方与直接用 input 时一样。
 */
export function dateField({ value = '', ariaLabel = '日期', placeholder = '选择日期', onChange } = {}) {
  const native = el('input', {
    type: 'date',
    class: 'date-field-native',
    'aria-label': ariaLabel,
    value,
  });
  const text = el('span', { class: 'date-field-text', 'aria-hidden': 'true' });
  const wrap = el('span', { class: 'date-field' },
    text,
    el('span', { class: 'date-field-caret', 'aria-hidden': 'true' }, '▾'),
    native,
  );

  const paint = () => {
    text.textContent = native.value ? fmtDate(native.value) : placeholder;
    text.classList.toggle('is-placeholder', !native.value);
  };
  native.addEventListener('input', () => { paint(); onChange?.(native.value); });
  native.addEventListener('change', () => { paint(); onChange?.(native.value); });

  // 点字段任意位置直接开日历：原生输入是透明的，点击落到这层
  wrap.addEventListener('click', () => {
    if (typeof native.showPicker === 'function') {
      try { native.showPicker(); return; } catch { /* 非用户手势等，退回聚焦 */ }
    }
    native.focus();
  });

  Object.defineProperty(wrap, 'value', {
    get: () => native.value,
    set: (v) => { native.value = v ?? ''; paint(); },
  });
  Object.defineProperty(wrap, 'focus', { value: () => native.focus() });
  // 与原生 input 一样支持 el({ hidden: true }) 与 .hidden = ...
  Object.defineProperty(wrap, 'hidden', {
    get: () => native.hidden,
    set: (v) => { wrap.style.display = v ? 'none' : ''; native.hidden = v; },
  });

  paint();
  return wrap;
}

/**
 * 复制文本到剪贴板。
 * navigator.clipboard 只在安全上下文可用（localhost 算安全，局域网 IP 不算），
 * 所以保留 textarea + execCommand 的退路。
 */
export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 落到下面的退路 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    // 放在视口内但不可见，否则 iOS 上选不中
    ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    document.body.append(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

let toastTimer = null;

/** 提示显示在页头下方：固定在窗口顶部会压住成员过滤和操作按钮。 */
export function toast(message, isError = false) {
  const node = document.getElementById('toast');
  node.textContent = message;
  node.className = `toast${isError ? ' err' : ''}`;
  node.hidden = false;
  const header = document.querySelector('#view > .topbar, #view > .page-head');
  // 页头已滚出视口时 bottom 是负的，兜底回到顶部
  const top = header ? header.getBoundingClientRect().bottom + 12 : 20;
  node.style.top = `${Math.max(12, Math.round(top))}px`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3200);
}

// ---------- 弹窗 ----------
//
// 弹窗是栈：归档弹窗之上还要弹一个确认框（叠着，别把底下那个挤掉）。
// 每层各自一个 backdrop，Esc 与点背景只关最上面那层。

const modalStack = [];

export function showModal({ title, subtitle, body, actions, onClose, wide = false }) {
  const root = document.getElementById('modal-root');
  const backdrop = el('div', { class: 'modal-backdrop', onClick: (e) => {
    if (e.target === backdrop) closeTopModal();
  } });
  const dialog = el('div', { class: `modal${wide ? ' modal-wide' : ''}`, role: 'dialog', 'aria-modal': 'true' });
  if (title) dialog.append(el('h2', {}, title));
  if (subtitle) dialog.append(el('p', { class: 'muted' }, subtitle));
  const content = el('div', {}, body);
  dialog.append(content);
  if (actions?.length) {
    dialog.append(el('div', { class: 'modal-actions' }, actions));
  }
  backdrop.append(dialog);
  root.append(backdrop);
  bindEsc();
  // 越靠上越亮，视觉上分得出层级
  modalStack.push({ backdrop, onClose });
  syncLayers();
  const first = dialog.querySelector('input, select, textarea, button');
  if (first) first.focus();
  return content;
}

/** 关掉最上面那层。 */
export function closeTopModal() {
  const top = modalStack.pop();
  if (!top) return;
  top.onClose?.();
  top.backdrop.remove();
  syncLayers();
}

/** 关掉全部弹窗（打开新弹窗前、或路由切换时用）。 */
export function closeModal() {
  while (modalStack.length) closeTopModal();
  clear(document.getElementById('modal-root'));
}

export function modalDepth() {
  return modalStack.length;
}

function syncLayers() {
  modalStack.forEach((m, i) => {
    m.backdrop.classList.toggle('is-top', i === modalStack.length - 1);
    m.backdrop.style.zIndex = String(50 + i * 2);
    const dialog = m.backdrop.firstElementChild;
    if (dialog) dialog.setAttribute('aria-hidden', i === modalStack.length - 1 ? 'false' : 'true');
  });
}

// Esc 只关最上面那层。
// 惰性绑定：本模块在 node --test 的假 DOM 下也会被 import，顶层不能碰 document。
let escBound = false;
function bindEsc() {
  if (escBound || typeof document === 'undefined') return;
  escBound = true;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalStack.length) {
      e.preventDefault();
      closeTopModal();
    }
  });
}

export function confirmDialog({ title, message, confirmText = '确定', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    // 先用一个"已决定"标记占住，再关弹窗。
    // closeModal 会触发 onClose（把结果当成取消），若先关再 resolve(true)，
    // Promise 已经以 false 兑现，确认分支永远进不去——删除卡片失效就是这么来的。
    let decided = false;
    const finish = (value) => {
      decided = true;
      closeTopModal();      // 只收掉这一层，底下还开着的弹窗（如归档）保留
      resolve(value);
    };
    const actions = [
      el('button', { class: 'btn btn-ghost', onClick: () => finish(false) }, cancelText),
      el('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, onClick: () => finish(true) }, confirmText),
    ];
    showModal({
      title,
      body: el('p', { class: 'muted confirm-message' }, message),
      actions,
      onClose: () => { if (!decided) resolve(false); },
    });
  });
}