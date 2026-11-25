// HTTP 路由层的集成测试：起真实服务，走真实请求。
// 重点防止"前缀塌缩"式路由 bug（/archives/:week 曾误撞 GET /archives）。

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 8851;
const BASE = `http://127.0.0.1:${PORT}/api`;
const ME = 'm-a';
const H = { 'content-type': 'application/json', 'x-member': ME };

let proc;
let dir;

async function call(method, p, body) {
  const res = await fetch(BASE + p, {
    method,
    headers: H,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kb-http-'));
  await fs.writeFile(path.join(dir, 'team.json'), JSON.stringify({
    teamName: 'T', timezone: 'Asia/Shanghai',
    members: [{ id: 'm-a', name: '甲' }, { id: 'm-b', name: '乙' }],
  }));
  proc = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dir },
    stdio: 'ignore',
  });
  // 等端口就绪
  for (let i = 0; i < 60; i++) {
    try { await fetch(`${BASE}/bootstrap`); return; }
    catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('服务未就绪');
});

after(() => { proc?.kill(); });

test('GET /bootstrap', async () => {
  const { status, body } = await call('GET', '/bootstrap');
  assert.equal(status, 200);
  assert.equal(body.team.members.length, 2);
  assert.match(body.week, /^\d{4}-W\d{2}$/);
});

test('POST /cards 校验与创建', async () => {
  const bad = await call('POST', '/cards', { title: 'x', acceptanceCriteria: ' ' });
  assert.equal(bad.status, 422);
  assert.equal(typeof bad.body.message, 'string'); // 可读文案而非 [object Object]

  const ok = await call('POST', '/cards', { title: '卡', acceptanceCriteria: 'ok' });
  assert.equal(ok.status, 201);
  assert.ok(ok.body.card.id);
});

test('PATCH /cards/:id 走乐观锁', async () => {
  const created = await call('POST', '/cards', { title: '卡2', acceptanceCriteria: 'ok' });
  const id = created.body.card.id;
  const boot = await call('GET', '/bootstrap');

  const stale = await call('PATCH', `/cards/${id}`, { title: '改', __version: boot.body.version - 1 });
  assert.equal(stale.status, 409);

  const fresh = await call('PATCH', `/cards/${id}`, { title: '改好了', __version: boot.body.version });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.card.title, '改好了');
});

test('PATCH /cards/:id 正确落到更新接口（路由回归：不被 POST /cards 吞掉）', async () => {
  const created = await call('POST', '/cards', { title: '开始', acceptanceCriteria: 'ok' });
  const id = created.body.card.id;
  const boot = await call('GET', '/bootstrap');
  const r = await call('PATCH', `/cards/${id}`, { status: 'in_progress', __version: boot.body.version });
  assert.equal(r.status, 200);
  assert.equal(r.body.card.status, 'in_progress');
  assert.ok(r.body.card.startedAt, '开始后应有实际开始时间');
});

test('已删除的计时/用时接口返回 404', async () => {
  const created = await call('POST', '/cards', { title: 'x', acceptanceCriteria: 'ok' });
  const id = created.body.card.id;
  assert.equal((await call('POST', `/cards/${id}/timer`)).status, 404);
  assert.equal((await call('POST', `/cards/${id}/time`, { minutes: 10 })).status, 404);
});

test('GET /archives 与 GET /archives/:week 各自独立（路由回归）', async () => {
  await call('POST', '/archive', { report: { body: '本周' } });

  const list = await call('GET', '/archives');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body));

  const week = list.body[0].week;
  const detail = await call('GET', `/archives/${week}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.week, week);          // 必须是对象，不是数组
  assert.equal(detail.body.report.body, '本周');
});

test('GET /members/:id/summary', async () => {
  const { status, body } = await call('GET', `/members/${ME}/summary`);
  assert.equal(status, 200);
  assert.equal(body.member, ME);
  assert.ok(Array.isArray(body.detail));
});

test('未知路由返回 404', async () => {
  const { status } = await call('GET', '/nope/nope');
  assert.equal(status, 404);
});