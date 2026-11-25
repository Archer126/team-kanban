// 浏览器端回归：卡片拖拽 + 优先级底部布局。
//
// 用法：
//   node server/index.js &                     # 先起服务
//   node scripts/e2e-drag.mjs [baseUrl]
//
// 为什么单独一个脚本：拖拽依赖真实浏览器的拖放通道，
// node --test 里没有 DOM。这里用 CDP 驱动 headless chrome。
//
// 两个容易踩的坑，改脚本时注意：
//   1. Input.dispatchMouseEvent 模拟不了 HTML5 拖放（dragenter 后
//      不会派发 dragover），必须用 Input.dispatchDragEvent，且
//      dragOperationsMask 要设 16（move 位）——设 1（copy）会静默不 drop。
//   2. 长列里的卡片可能在视口之外，坐标算出来是窗口外的点，按下无效。

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const BASE = process.argv[2] || 'http://localhost:8787';
const ACTOR = process.env.E2E_ACTOR || 'm-zhang';
const DSF = 2;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  join(homedir(), '.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'),
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!CHROME) {
  console.error('找不到 chrome，可用 CHROME_PATH=/path/to/chrome 指定。');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
const failures = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { failures.push(`${name} ${extra}`); console.log(`  ✗ ${name} ${extra}`); }
};

// ---------- 启动 chrome + CDP ----------

const port = 9788 + Math.floor(Math.random() * 50);
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu',
  `--remote-debugging-port=${port}`, '--window-size=1600,1100', 'about:blank',
], { stdio: 'ignore' });

let wsUrl = null;
for (let i = 0; i < 120 && !wsUrl; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? null;
  } catch { /* 还没起来 */ }
  if (!wsUrl) await sleep(200);
}
if (!wsUrl) { chrome.kill('SIGKILL'); console.error('chrome 调试端口没起来'); process.exit(2); }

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
const ev = async (expr) => {
  const m = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  const ex = m.result?.exceptionDetails;
  if (ex) return `EXC: ${ex.exception?.description?.split('\n')[0] ?? ex.text}`;
  return m.result?.result?.value;
};
const shoot = async (name) => {
  const m = await send('Page.captureScreenshot', { format: 'png' });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(`/tmp/e2e-drag-${name}.png`, Buffer.from(m.result.data, 'base64'));
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1100, deviceScaleFactor: DSF, mobile: false });

// ---------- 工具 ----------

async function load() {
  await send('Page.navigate', { url: `${BASE}/?as=${ACTOR}` });
  await sleep(2600);
}

/** 过滤到「我」，把每列压短，四列同屏。真实用户拖长列末尾时浏览器会自动滚屏，这里不测那个。 */
async function filterToMe() {
  const name = await ev(`(async()=>{
    const b = await (await fetch('/api/bootstrap')).json();
    return b.team.members.find(m => m.id === ${JSON.stringify(ACTOR)})?.name ?? null;
  })()`);
  if (!name) return false;
  await ev(`(()=>{
    const b=[...document.querySelectorAll('.topbar .seg button')].find(x=>x.textContent==='${name}');
    b?.click(); return !!b;
  })()`);
  await sleep(800);
  return true;
}

async function cardStatus(id) {
  return JSON.parse(await ev(`(async()=>{
    const b = await (await fetch('/api/bootstrap')).json();
    return JSON.stringify({ status: b.cards.find(c=>c.id==='${id}')?.status ?? null });
  })()`)).status;
}

/** 用 Chrome 真实拖放通道把卡片拖到某列，frac 是列内纵向比例。 */
async function realDrag(cardId, columnLabel, frac) {
  await ev(`(()=>{
    const c=document.querySelector('.card[data-id="${cardId}"]');
    if(!c) return 0;
    const dt=new DataTransfer(); dt.setData('text/plain','${cardId}');
    c.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));
    return 1;
  })()`);
  const pos = JSON.parse(await ev(`JSON.stringify((()=>{
    const col=[...document.querySelectorAll('.column')].find(x=>x.querySelector('h2').textContent==='${columnLabel}');
    if(!col) return null;
    const lr=col.querySelector('.col-list').getBoundingClientRect();
    const x=Math.round(lr.left+lr.width/2), y=Math.round(lr.top+lr.height*${frac});
    const hit=document.elementFromPoint(x,y);
    return {x, y, listH:Math.round(lr.height),
            hitColList: hit?.closest('.col-list')===col.querySelector('.col-list')};
  })())`));
  if (!pos) return { status: null, why: '找不到列' };
  if (!pos.hitColList) return { status: null, why: `落点没命中投放区 y=${pos.y}` };
  const data = { items: [{ mimeType: 'text/plain', data: String(cardId) }], dragOperationsMask: 16 };
  await send('Input.dispatchDragEvent', { type: 'dragEnter', x: pos.x, y: pos.y, data });
  await send('Input.dispatchDragEvent', { type: 'dragOver', x: pos.x, y: pos.y, data });
  const highlighted = await ev(`!!document.querySelector('.col-list.drop-target')`);
  await send('Input.dispatchDragEvent', { type: 'drop', x: pos.x, y: pos.y, data });
  await sleep(1500);
  return { status: await cardStatus(cardId), highlighted, listH: pos.listH, y: pos.y };
}

// ---------- 1. 优先级在卡片左下角 ----------

console.log('\n== 1. 卡片底部：左下角优先级 ==');
await load();
await filterToMe();
const foot = JSON.parse(await ev(`JSON.stringify((()=>{
  const card=document.querySelector('.board .card');
  const f=card?.querySelector('.card-foot');
  if(!f) return {ok:false};
  const fr=f.getBoundingClientRect();
  const pr=f.querySelector('.prio');
  return {
    ok:true,
    firstIsPrio: f.firstElementChild===pr,
    prioText: pr?.textContent,
    prioLeftAligned: pr ? Math.round(pr.getBoundingClientRect().left - fr.left) < 15 : false,
    timeOnRight: (()=>{const t=f.querySelector('.time');return t ? t.getBoundingClientRect().left > fr.left + fr.width/2 : false})(),
    allPrios: [...new Set([...document.querySelectorAll('.board .prio')].map(n=>n.textContent))].sort(),
    labels: [...document.querySelectorAll('.board .prio')].slice(0,60).map(n=>n.textContent),
  };
})())`));
ok('卡片有底部行', foot.ok);
ok('优先级是底部第一个元素（左下角）', foot.firstIsPrio, String(foot.prioText));
ok('优先级靠左', foot.prioLeftAligned);
ok('用时在右半边', foot.timeOnRight);
ok('三档都有文字（不会出现空白）', foot.labels?.every((x) => ['高', '中', '低'].includes(x)), JSON.stringify(foot.allPrios));
ok('高/中/低都出现过', ['高', '中', '低'].every((x) => foot.allPrios?.includes(x)), JSON.stringify(foot.allPrios));
await shoot('board');

// ---------- 2. 整列都是投放区 ----------

console.log('\n== 2. 整列都是投放区（空列也不例外）==');
const layout = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.column')].map(c=>{
  const l=c.querySelector('.col-list'); const lr=l.getBoundingClientRect(); const cr=c.getBoundingClientRect();
  const probes=[0.03,0.5,0.97].map(f=>{
    const y=Math.round(lr.top+lr.height*f), x=Math.round(lr.left+lr.width/2);
    if (y<0 || y>innerHeight) return 'offscreen';
    return document.elementFromPoint(x,y)?.closest('.col-list')===l ? 'list' : 'miss';
  });
  return { name:c.querySelector('h2').textContent, cards:c.querySelectorAll('.card').length,
           listH:Math.round(lr.height), colH:Math.round(cr.height), probes };
}))`));
for (const c of layout) console.log(`   ${c.name} 卡${c.cards} 列高${c.colH} 投放区${c.listH} 探针${JSON.stringify(c.probes)}`);
ok('四列等高', new Set(layout.map((c) => c.colH)).size === 1, layout.map((c) => c.colH).join('/'));
ok('空列/短列的投放区撑满整列', layout.every((c) => Math.abs(c.colH - c.listH) <= 60), JSON.stringify(layout.map((c) => c.colH - c.listH)));
ok('列内上/中/下三点都能接到投放', layout.every((c) => c.probes.every((p) => p === 'list')), JSON.stringify(layout.map((c) => c.probes)));

// ---------- 3. 拖到空列的不同高度 ----------

console.log('\n== 3. 拖到空列顶部/中部/底部都生效 ==');
let moved = await ev(`(()=>{const c=[...document.querySelectorAll('.column')].find(x=>x.querySelector('h2').textContent==='进行中');return c.querySelector('.card')?.dataset.id ?? null})()`);
if (!moved) {
  console.log('   进行中列没有卡片，跳过');
} else {
  for (const frac of [0.1, 0.5, 0.9]) {
    // 每次回到进行中再试，保证前提一致
    const st = await cardStatus(moved);
    if (st !== 'in_progress') { await load(); await filterToMe(); }
    const r = await realDrag(moved, '未开始', frac);
    ok(`拖到「未开始」${Math.round(frac * 100)}% 高度处（列高 ${r.listH}px）`, r.status === 'todo' && r.highlighted, JSON.stringify(r));
    // 复位
    await ev(`(async()=>{
      const b=await (await fetch('/api/bootstrap')).json();
      const c=b.cards.find(x=>x.id==='${moved}');
      if(c && c.status!=='in_progress') await fetch('/api/cards/${moved}',{method:'PATCH',
        headers:{'content-type':'application/json','x-member':'${ACTOR}','if-match':String(b.version)},
        body:JSON.stringify({status:'in_progress'})});
    })()`);
    await sleep(600);
    await load();
    await filterToMe();
  }
}

// ---------- 4. 双向拖拽 ----------

console.log('\n== 4. 双向拖拽：过去再回来 ==');
await load();
await filterToMe();
const roundTrip = await ev(`(()=>{const c=[...document.querySelectorAll('.column')].find(x=>x.querySelector('h2').textContent==='未开始');return c.querySelector('.card')?.dataset.id ?? null})()`);
if (!roundTrip) {
  console.log('   未开始列没有卡片，跳过');
} else {
  const fwd = await realDrag(roundTrip, '进行中', 0.3);
  ok('拖到「进行中」', fwd.status === 'in_progress', JSON.stringify(fwd));
  await load();
  await filterToMe();
  const startedAt = JSON.parse(await ev(`(async()=>{
    const b=await (await fetch('/api/bootstrap')).json();
    const c=b.cards.find(x=>x.id==='${roundTrip}');
    return JSON.stringify({ startedAt: c?.startedAt ?? null });
  })()`)).startedAt;
  ok('首次开始会记下实际开始', Boolean(startedAt), String(startedAt));
  const back = await realDrag(roundTrip, '未开始', 0.3);
  ok('能拖回「未开始」', back.status === 'todo', JSON.stringify(back));
  await load();
  await filterToMe();
  const stillStarted = JSON.parse(await ev(`(async()=>{
    const b=await (await fetch('/api/bootstrap')).json();
    const c=b.cards.find(x=>x.id==='${roundTrip}');
    return JSON.stringify({ startedAt: c?.startedAt ?? null });
  })()`)).startedAt;
  ok('拖回后保留实际开始（不会清零）', stillStarted === startedAt, `${startedAt} → ${stillStarted}`);
  await shoot('after');
}

// ---------- 5. 键盘与按钮并存 ----------

console.log('\n== 5. 按钮与方向键仍然可用 ==');
const btn = JSON.parse(await ev(`JSON.stringify((()=>{
  const col=[...document.querySelectorAll('.column')].find(c=>c.querySelector('h2').textContent==='未开始');
  const c=col?.querySelector('.card');
  return { id:c?.dataset.id ?? null, btn:c?.querySelector('.card-foot .btn')?.textContent ?? null,
           draggable:c?.getAttribute('draggable') ?? null };
})())`));
ok('卡片标了 draggable', btn.draggable === 'true', String(btn.draggable));
if (btn.id) {
  ok('未开始卡有「开始」按钮', btn.btn === '开始', String(btn.btn));
  const before = await cardStatus(btn.id);
  await ev(`(()=>{
    const c=document.querySelector('.card[data-id="${btn.id}"]');
    c.focus();
    c.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  })()`);
  await sleep(1500);
  const after = await cardStatus(btn.id);
  ok('方向键右移一列', before === 'todo' && after === 'in_progress', `${before} → ${after}`);
  // 复位
  await ev(`(async()=>{
    const b=await (await fetch('/api/bootstrap')).json();
    await fetch('/api/cards/${btn.id}',{method:'PATCH',
      headers:{'content-type':'application/json','x-member':'${ACTOR}','if-match':String(b.version)},
      body:JSON.stringify({status:'todo'})});
  })()`);
}

// ---------- 6. 操作提示的位置 ----------

console.log('\n== 6. 操作提示显示在上方 ==');
await load();
const toastGeo = JSON.parse(await ev(`(async()=>{
  const m = await import('/js/ui.js');
  m.toast('已移到「进行中」');
  await new Promise(r=>setTimeout(r,250));
  const t=document.getElementById('toast');
  if(!t || t.hidden) return JSON.stringify({err:'提示没有出现'});
  const r=t.getBoundingClientRect();
  const h=document.querySelector('#view > .topbar, #view > .page-head');
  const cx=Math.round(r.left+r.width/2), cy=Math.round(r.top+r.height/2);
  const under=document.elementFromPoint(cx,cy);
  return JSON.stringify({
    top:Math.round(r.top), headerBottom:h?Math.round(h.getBoundingClientRect().bottom):null,
    belowHeader: h ? r.top>=h.getBoundingClientRect().bottom : true,
    inUpperHalf: r.bottom < innerHeight/2,
    pointerEvents: getComputedStyle(t).pointerEvents,
    clickThrough: under!==t && !t.contains(under),
    text:t.textContent,
  });
})()`));
console.log('  ', JSON.stringify(toastGeo));
ok('提示在窗口上半部（不再是底部）', toastGeo.inUpperHalf, `top=${toastGeo.top}`);
ok('提示不压住页头按钮', toastGeo.belowHeader, `top=${toastGeo.top} header=${toastGeo.headerBottom}`);
ok('提示不拦截点击', toastGeo.pointerEvents === 'none' && toastGeo.clickThrough, `pe=${toastGeo.pointerEvents}`);
ok('提示文案正确', toastGeo.text === '已移到「进行中」', String(toastGeo.text));

// ---------- 收尾 ----------

ok('全程无 JS 异常', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

console.log(`\n通过 ${pass}，失败 ${failures.length}`);
if (failures.length) {
  failures.forEach((f) => console.log(`  - ${f}`));
  console.log('\n截图：/tmp/e2e-drag-*.png');
}
ws.close();
chrome.kill('SIGKILL');
process.exit(failures.length ? 1 : 0);
