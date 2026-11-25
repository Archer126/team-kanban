// 前端 DOM 构造器的最小回归测试。
// 曾出过两个致命 bug：事件名大小写、textarea 的 value。两者都会让界面"能看不能点"。
// 这里用一个够用的假 DOM 跑 el()，不引入任何依赖。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { el } from '../../web/js/ui.js';

// ---- 极简假 DOM ----

class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.attributes = {};
    this.children = [];
    this.listeners = {};
    this.className = '';
    this.dataset = {};
    this._value = '';
    this.textContent = '';
  }
  setAttribute(k, v) { this.attributes[k] = v; }
  getAttribute(k) { return this.attributes[k]; }
  append(...kids) {
    for (const k of kids) {
      if (k instanceof FakeNode) this.children.push(k);
      else this.children.push(String(k));
    }
  }
  appendChild(k) { this.append(k); return k; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  set value(v) { this._value = v; }
  get value() { return this._value; }
  dispatch(type) { for (const fn of this.listeners[type] || []) fn({ type }); }
}

globalThis.Node = FakeNode;
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (t) => t,
};

// ---- 测试 ----

test('onClick 注册为小写 click 事件（大小写敏感）', () => {
  let fired = 0;
  const node = el('button', { onClick: () => { fired++; } });
  node.dispatch('click');
  assert.equal(fired, 1, 'onClick 必须监听 click，而不是 Click');
});

test('onDragstart / onKeydown 同样正确注册', () => {
  let d = 0, k = 0;
  const node = el('div', { onDragstart: () => { d++; }, onKeydown: () => { k++; } });
  node.dispatch('dragstart');
  node.dispatch('keydown');
  assert.equal(d, 1);
  assert.equal(k, 1);
});

test('textarea 的 value 写入 .value 而非 attribute', () => {
  const ta = el('textarea', { value: '已有内容' });
  assert.equal(ta.value, '已有内容', 'textarea 的内容必须能从 .value 读到');
  // attribute 形式对 textarea 无效，不能只依赖它
  assert.notEqual(ta.attributes.value, '已有内容');
});

test('input 的 value 同样可用', () => {
  const input = el('input', { value: '标题' });
  assert.equal(input.value, '标题');
});

test('class / html / dataset / 事件 / 文本子节点', () => {
  let clicked = 0;
  const node = el('div', {
    class: 'a b',
    dataset: { id: 'x1' },
    onClick: () => { clicked++; },
  }, '文字', el('span', {}, '子'));
  assert.equal(node.className, 'a b');
  assert.equal(node.dataset.id, 'x1');
  assert.equal(node.children[0], '文字');
  assert.equal(node.children[1].tagName, 'SPAN');
  node.dispatch('click');
  assert.equal(clicked, 1);
});

test('null / undefined / false 子节点被跳过', () => {
  const node = el('div', {}, null, undefined, false, 'ok');
  assert.deepEqual(node.children, ['ok']);
});

test('true 值写成空 attribute（如 required）', () => {
  const input = el('input', { required: true });
  assert.equal(input.attributes.required, '');
});

test('false 值不写 attribute', () => {
  const input = el('input', { required: false });
  assert.equal(input.attributes.required, undefined);
});