// 弹窗栈与 confirmDialog 的回归测试。
//
// 守一个真出过的 bug：confirmDialog 的实现曾经是
//   onClick: () => { closeModal(); resolve(true); }
// closeModal 触发 onClose（=> resolve(false)），Promise 先以 false 兑现，
// 确认分支永远进不去 —— 界面上点"删除"毫无反应，刷新后卡片还在。
// 这里用假 DOM 直接验证"点了确认，Promise 必须解析为 true"。

import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---------- 够用的假 DOM ----------

class FakeNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.attributes = {};
    this.children = [];
    this.listeners = {};
    this.className = '';
    this.dataset = {};
    this.style = {};
    const self = this;
    this.classList = {
      add(c) { const set = new Set(String(self.className).split(/\s+/).filter(Boolean)); set.add(c); self.className = [...set].join(' '); },
      remove(c) { const set = new Set(String(self.className).split(/\s+/).filter(Boolean)); set.delete(c); self.className = [...set].join(' '); },
      contains(c) { return String(self.className).split(/\s+/).includes(c); },
      toggle(c, force) {
        const has = this.contains(c);
        const want = force === undefined ? !has : Boolean(force);
        if (want && !has) this.add(c);
        if (!want && has) this.remove(c);
        return want;
      },
    };
    this.parent = null;
    this._value = '';
    this._text = '';
    this.hidden = false;
    this.disabled = false;
  }
  setAttribute(k, v) { this.attributes[k] = v; }
  getAttribute(k) { return this.attributes[k]; }
  removeAttribute(k) { delete this.attributes[k]; }
  append(...kids) {
    for (const k of kids.flat()) {
      if (k === null || k === undefined || k === false) continue;
      const node = k instanceof FakeNode ? k : String(k);
      if (node instanceof FakeNode) node.parent = this;
      this.children.push(node);
    }
  }
  appendChild(k) { this.append(k); return k; }
  remove() {
    if (!this.parent) return;
    const i = this.parent.children.indexOf(this);
    if (i >= 0) this.parent.children.splice(i, 1);
    this.parent = null;
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) {
    const arr = this.listeners[type] || [];
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }
  dispatch(type, event = { type }) {
    for (const fn of [...(this.listeners[type] || [])]) fn(Object.assign({ type, target: this }, event));
  }
  // 与真实 DOM 一致：textContent 读的是自身与全部后代文本，设值会清空子节点
  get textContent() {
    if (this._text) return this._text;
    return this.children.map((c) => (c instanceof FakeNode ? c.textContent : String(c))).join('');
  }
  set textContent(v) { this._text = String(v); this.children = []; }
  get firstElementChild() { return this.children.find((c) => c instanceof FakeNode) ?? null; }
  get firstChild() { return this.children[0] ?? null; }
  get value() { return this._value; }
  set value(v) { this._value = v; }
  set innerHTML(v) { this._html = v; }
  select() {}
  setSelectionRange() {}
  focus() {}
  querySelectorAll(sel) {
    const out = [];
    const wantClass = sel.startsWith('.') ? sel.slice(1).split('.')[0] : null;
    const wantTag = !sel.startsWith('.') ? sel.toUpperCase() : null;
    const walk = (n) => {
      for (const c of n.children) {
        if (!(c instanceof FakeNode)) continue;
        const classes = String(c.className).split(/\s+/).filter(Boolean);
        if ((wantClass && classes.includes(wantClass)) || (wantTag && c.tagName === wantTag)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

globalThis.Node = FakeNode;

const roots = {
  'modal-root': new FakeNode('div'),
  toast: new FakeNode('div'),
};
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (t) => String(t),
  getElementById: (id) => roots[id] ?? null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {},
  body: new FakeNode('body'),
};
// navigator 在 Node 里是只读 getter，用 defineProperty 覆盖
Object.defineProperty(globalThis, 'window', { value: { isSecureContext: false }, configurable: true, writable: true });
Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
globalThis.URL = { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} };
globalThis.Blob = class {};

const { showModal, closeModal, closeTopModal, modalDepth, confirmDialog } =
  await import('../../web/js/ui.js');

const reset = () => {
  roots['modal-root'] = new FakeNode('div');
  while (modalDepth()) closeTopModal();
};

// ---------- 测试 ----------

test('confirmDialog：点确认，Promise 解析为 true（曾经的删除失效 bug）', async () => {
  reset();
  const pending = confirmDialog({ title: '删除卡片', message: '确定删除？', confirmText: '删除', danger: true });
  const backdrops = roots['modal-root'].querySelectorAll('.modal-backdrop');
  assert.equal(backdrops.length, 1, '应当弹出一层');

  const confirmBtn = backdrops[0].querySelectorAll('button').find((b) => b.textContent === '删除');
  assert.ok(confirmBtn, '应找到「删除」按钮');
  confirmBtn.dispatch('click');

  assert.equal(await pending, true, '点确认必须得到 true —— 否则删除永远不执行');
});

test('confirmDialog：点取消，Promise 解析为 false', async () => {
  reset();
  const pending = confirmDialog({ title: '删除卡片', message: '确定删除？', confirmText: '删除', cancelText: '取消' });
  const btns = roots['modal-root'].querySelectorAll('button');
  btns.find((b) => b.textContent === '取消').dispatch('click');
  assert.equal(await pending, false);
});

test('confirmDialog：点背景关闭，按取消处理', async () => {
  reset();
  const pending = confirmDialog({ title: 'x', message: 'y' });
  const backdrop = roots['modal-root'].querySelectorAll('.modal-backdrop')[0];
  // showModal 的 onClick 只在 target === backdrop 时才关
  backdrop.dispatch('click', { target: backdrop });
  assert.equal(await pending, false);
});

test('弹窗是栈：叠一层不会把底下那层挤掉', async () => {
  reset();
  showModal({ title: '底层', body: '内容' });
  assert.equal(modalDepth(), 1);
  showModal({ title: '顶层', body: '内容' });
  assert.equal(modalDepth(), 2, '应当是两层，而不是替换');
  assert.equal(roots['modal-root'].querySelectorAll('.modal-backdrop').length, 2);
});

test('closeTopModal 只关最上面那层，cancel 后回到原层', async () => {
  reset();
  showModal({ title: '底层', body: '内容' });
  let closed = false;
  showModal({ title: '顶层', body: '内容', onClose: () => { closed = true; } });
  closeTopModal();
  assert.equal(closed, true, '顶层应触发 onClose');
  assert.equal(modalDepth(), 1, '底层必须还开着');
  assert.equal(roots['modal-root'].querySelectorAll('.modal-backdrop').length, 1);
});

test('confirmDialog 关的是自己那层，底下弹窗保留', async () => {
  reset();
  showModal({ title: '归档弹窗', body: '清单' });
  const pending = confirmDialog({ title: '确认归档', message: '确定？', confirmText: '确认归档', cancelText: '再看看' });
  assert.equal(modalDepth(), 2);
  roots['modal-root'].querySelectorAll('button').find((b) => b.textContent === '再看看').dispatch('click');
  assert.equal(await pending, false);
  assert.equal(modalDepth(), 1, '取消确认框后，归档弹窗还在');
  assert.equal(roots['modal-root'].querySelectorAll('.modal')[0].querySelector('h2').textContent, '归档弹窗');
});

test('closeModal 关掉全部层', async () => {
  reset();
  showModal({ title: 'a', body: '1' });
  showModal({ title: 'b', body: '2' });
  closeModal();
  assert.equal(modalDepth(), 0);
  assert.equal(roots['modal-root'].querySelectorAll('.modal-backdrop').length, 0);
});

test('确认框正文保留换行（归档提示带建议时间）', async () => {
  reset();
  const pending = confirmDialog({ title: '确认归档', message: '第一行\n第二行' });
  const p = roots['modal-root'].querySelectorAll('.confirm-message')[0];
  assert.ok(p, '正文应带 .confirm-message 类（CSS 用 pre-line 保留换行）');
  assert.equal(p.textContent, '第一行\n第二行');
  closeModal();
  await pending;
});
