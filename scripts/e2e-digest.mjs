// 浏览器端回归：事项清单弹窗（预览 / 复制 / 下载）。
//
// 用法：
//   node server/index.js &
//   xvfb-run -a node scripts/e2e-digest.mjs      # 有头 chrome 需要显示服务
//
// 为什么不用 --headless：剪贴板 API 要求文档有焦点，headless 里
// navigator.clipboard.writeText 直接抛 "Document is not focused"，
// 验证不了真实复制路径。没有 X 的环境用 xvfb-run 包一层。
//
// 注意：这台机器没装 xclip/xsel，读不回系统剪贴板。所以这里验证的是
// "应用把什么交给浏览器" —— 拦截 writeText 比对内容，这是我们能控制的边界。

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const BASE = process.argv[2] || 'http://localhost:8787';
const ACTOR = process.env.E2E_ACTOR || 'm-zhang';

const CHROME = [
  process.env.CHROME_PATH,
  join(homedir(), '.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'),
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean).find((p) => existsSync(p));
if (!CHROME) { console.error('找不到 chrome，可用 CHROME_PATH 指定。'); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
const failures = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { failures.push(`${name} ${extra}`); console.log(`  ✗ ${name} ${extra}`); }
};

const port = 9900 + Math.floor(Math.random() * 60);
const profile = `/tmp/e2e-digest-profile-${Date.now()}`;
const chrome = spawn(CHROME, [
  '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, '--window-size=1600,1000', 'about:blank',
], { stdio: 'ignore' });

let wsUrl = null;
for (let i = 0; i < 150 && !wsUrl; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl?.startsWith('ws://'));
    wsUrl = page?.webSocketDebuggerUrl ?? null;
  } catch { /* 还没起来 */ }
  if (!wsUrl) await sleep(200);
}
if (!wsUrl) { chrome.kill('SIGKILL'); console.error('chrome 调试端口没起来（有头模式需要显示服务，试试 xvfb-run -a）'); process.exit(2); }

const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let seq = 0;
const pending = new Map();
const pageErrors = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Runtime.exceptionThrown') {
    pageErrors.push(m.params.exceptionDetails.exception?.description?.split('\n')[0] ?? m.params.exceptionDetails.text);
  }
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const send = (method, params = {}) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((r) => pending.set(id, r));
};
const ev = async (expr, userGesture = false) => {
  const m = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture });
  const ex = m.result?.exceptionDetails;
  if (ex) return `EXC: ${ex.exception?.description?.split('\n')[0] ?? ex.text}`;
  return m.result?.result?.value;
};
const json = async (expr, userGesture = false) => {
  const raw = await ev(expr, userGesture);
  if (String(raw).startsWith('EXC')) throw new Error(raw);
  return JSON.parse(raw);
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
await send('Browser.grantPermissions', {
  origin: new URL(BASE).origin,
  permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
}).catch(() => {});

async function goto(hash) {
  await send('Page.navigate', { url: `${BASE}/?as=${ACTOR}${hash}` });
  await sleep(2600);
}

// ---------- 1. 归档弹窗就是清单 ----------

console.log('\n== 1. 归档弹窗直接展示清单 ==');
await goto('#/board');
await ev(`(()=>{const b=[...document.querySelectorAll('.week-actions button')].find(x=>x.textContent==='归档本周');b?.click();return !!b})()`);
await sleep(900);
const entry = await json(`JSON.stringify((()=>{
  const m=document.querySelector('.modal');
  if(!m) return {err:'弹窗没打开'};
  const ta=m.querySelector('.digest-text');
  const t=ta?.value ?? '';
  const r=m.getBoundingClientRect();
  const acts=[...m.querySelectorAll('.modal-actions button')].map(b=>({t:b.textContent,cls:b.className}));
  const copyAt=acts.findIndex(a=>a.t==='复制清单');
  const archAt=acts.findIndex(a=>a.t==='确认归档');
  const tr=ta?.getBoundingClientRect();
  return { wide:m.classList.contains('modal-wide'), w:Math.round(r.width),
    hasDigest:!!ta, three:t.includes('## 一、本周完成') && t.includes('## 三、下周计划'),
    textareas:m.querySelectorAll('textarea').length,
    copyNextToArchive: copyAt>=0 && archAt===copyAt+1,
    archivePrimary: acts[archAt]?.cls.includes('btn-primary') ?? false,
    allInView: (()=>{const a=m.querySelector('.modal-actions').getBoundingClientRect();
      return tr && tr.top>=0 && a.bottom<=innerHeight})(),
    acts: acts.map(a=>a.t) };
})())`);
console.log('  ', JSON.stringify(entry));
ok('归档弹窗直接展示清单', entry.hasDigest === true, entry.err ?? '');
ok('清单含三类', entry.three === true);
ok('只有清单一个 textarea（旧的三个叙述框已移除）', entry.textareas === 1, String(entry.textareas));
ok('「确认归档」紧挨「复制清单」右侧', entry.copyNextToArchive === true, JSON.stringify(entry.acts));
ok('「确认归档」是主按钮', entry.archivePrimary === true);
ok('清单与按钮同屏', entry.allInView === true);

// ---------- 2. 清单内容 ----------

console.log('\n== 2. 清单内容 ==');
const dg = await json(`JSON.stringify((()=>{
  const ms=[...document.querySelectorAll('.modal')];
  const m=ms[ms.length-1];
  const ta=m?.querySelector('.digest-text');
  const t=ta?.value ?? '';
  const tr=ta?.getBoundingClientRect();
  return { title:m?.querySelector('h2')?.textContent, len:t.length,
    three: t.includes('## 一、本周完成') && t.includes('## 二、进行中') && t.includes('## 三、下周计划'),
    headed: t.startsWith('# 演示团队'),
    inView: tr ? (tr.top>=0 && tr.bottom<=innerHeight) : false,
    h: tr?Math.round(tr.height):0,
    readonly: ta?.readOnly, wrap: getComputedStyle(ta).whiteSpace,
    btns:[...m.querySelectorAll('.modal-actions button')].map(b=>b.textContent),
  };
})())`);
console.log('  ', JSON.stringify(dg));
ok('标题是归档周', String(dg.title).startsWith('归档'), String(dg.title));
ok('含三类小节', dg.three);
ok('以团队名开头', dg.headed);
ok('清单框可见有高度', dg.inView && dg.h > 200, `h=${dg.h}`);
ok('只读且保留换行', dg.readonly === true && dg.wrap === 'pre');
ok('有复制/下载/归档按钮', ['复制清单','下载 .md','确认归档'].every(x=>dg.btns.includes(x)), JSON.stringify(dg.btns));

// ---------- 3. 复制路径 ----------

console.log('\n== 3. 复制交给剪贴板的内容 ==');
const copyRes = await json(`(async()=>{
  const ms=[...document.querySelectorAll('.modal')];
  const m=ms[ms.length-1];
  const expected=m.querySelector('.digest-text').value;
  const btn=[...m.querySelectorAll('.modal-actions button')].find(b=>b.textContent==='复制清单');
  let passed=null;
  const orig=Object.getOwnPropertyDescriptor(Navigator.prototype,'clipboard');
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{passed=t}},configurable:true});
  btn.click();
  await new Promise(r=>setTimeout(r,600));
  if(orig) Object.defineProperty(Navigator.prototype,'clipboard',orig); else delete navigator.clipboard;
  return JSON.stringify({
    closed: !document.querySelector('.modal'),
    expectedLen: expected.length, passedLen: passed?.length ?? -1,
    matches: passed===expected,
    headed: (passed??'').startsWith('# 演示团队'),
    three: ['## 一、本周完成','## 二、进行中','## 三、下周计划'].every(x=>(passed??'').includes(x)),
    full: passed ? passed.charCodeAt(passed.length-1)===10 : false,
    toast: document.querySelector('#toast:not([hidden])')?.textContent ?? null,
  });
})()`, true);
console.log('  ', JSON.stringify(copyRes));
ok('复制后弹窗保持打开（还要接着归档）', copyRes.closed === false, String(copyRes.closed));
ok('交给剪贴板的是完整清单', copyRes.matches === true && copyRes.full === true, `${copyRes.passedLen}/${copyRes.expectedLen}`);
ok('复制内容结构完整', copyRes.headed === true && copyRes.three === true);
ok('提示「清单已复制」', copyRes.toast === '清单已复制', String(copyRes.toast));

// ---------- 4. 剪贴板不可用时的退路 ----------

console.log('\n== 4. 剪贴板被拒时的退路 ==');
const fallback = await json(`(async()=>{
  const m=await import('/js/ui.js');
  const orig=Object.getOwnPropertyDescriptor(Navigator.prototype,'clipboard');
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw new Error('denied')}},configurable:true});
  const origExec=document.execCommand;
  document.execCommand=()=>false;
  const r=await m.copyText('x');
  document.execCommand=origExec;
  if(orig) Object.defineProperty(Navigator.prototype,'clipboard',orig); else delete navigator.clipboard;
  return JSON.stringify({returned:r});
})()`, true);
ok('两条路径都失败时返回 false（调用方提示手动复制）', fallback.returned === false, String(fallback.returned));

// ---------- 5. 历史周也能导出 ----------

console.log('\n== 5. 归档周导出（周报页已移除）==');
for (const [hash, label] of [['#/archive/2026-W46', '归档详情页']]) {
  await goto(hash);
  const opened = await json(`JSON.stringify((()=>{
    const b=[...document.querySelectorAll('.page-head button')].find(x=>x.textContent==='事项清单');
    if(!b) return {err:'没有按钮', btns:[...document.querySelectorAll('.page-head button')].map(x=>x.textContent)};
    b.click(); return {clicked:true};
  })())`);
  await sleep(700);
  const d = await json(`JSON.stringify((()=>{
    const ms=[...document.querySelectorAll('.modal')];
    const t=ms[ms.length-1]?.querySelector('.digest-text')?.value ?? '';
    return { open:t.length>0, week:t.includes('11月第2周'),
      three:t.includes('## 一、本周完成') && t.includes('## 三、下周计划') };
  })())`);
  console.log(`  ${label}:`, JSON.stringify({ ...opened, ...d }));
  ok(`${label}能打开对应周的清单`, opened.clicked === true && d.open === true && d.week === true && d.three === true, d.open ? '' : (opened.err ?? ''));
  await ev(`(()=>{[...document.querySelectorAll('.modal-actions button')].find(x=>x.textContent==='关闭')?.click();return 1})()`);
  await sleep(300);
}

console.log('\n== 6. 周报已下线 ==');
await goto('#/report?week=2026-W46');
const rep = await json(`JSON.stringify((()=>{
  return { view: document.querySelector('#view h1')?.textContent ?? null,
    navs: [...document.querySelectorAll('.ruler-nav button')].map(b=>b.textContent) };
})())`);
console.log('  ', JSON.stringify(rep));
ok('#/report 落到看板（不再有周报页）', rep.view !== null && !rep.navs.some(x=>x.includes('周报')), JSON.stringify(rep));

// ---------- 收尾 ----------

ok('全程无 JS 异常', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
console.log(`\n通过 ${pass}，失败 ${failures.length}`);
if (failures.length) failures.forEach((f) => console.log(`  - ${f}`));
ws.close();
chrome.kill('SIGKILL');
process.exit(failures.length ? 1 : 0);
