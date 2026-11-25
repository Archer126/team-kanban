import { spawn } from 'node:child_process';
// 浏览器端回归：删除卡片、归档确认框、弹窗栈。
//
// 用法：
//   node server/index.js &
//   xvfb-run -a node scripts/e2e-archive.mjs [baseUrl]
//
// 这组用例守的是一个真出过的 bug：confirmDialog 先 closeModal() 再 resolve(true)，
// closeModal 触发 onClose 把结果当成"取消"，于是确认分支永远进不去 ——
// 界面上点删除毫无反应，刷新后卡片还在。改弹窗代码时不要把这个顺序改回去。
//
// 另外：归档确认框要叠在清单弹窗之上（弹窗是栈，不是替换），
// 取消后必须回到原来那层，不能把两层一起关掉。

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const CHROME = [
  process.env.CHROME_PATH,
  join(homedir(), '.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'),
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean).find((p) => existsSync(p));
if (!CHROME) { console.error('找不到 chrome，可用 CHROME_PATH 指定。'); process.exit(2); }

const BASE = process.argv[2] || 'http://localhost:8787';
const ACTOR = process.env.E2E_ACTOR || 'm-zhang';

const PORT = 9900 + Math.floor(Math.random() * 50), sleep=ms=>new Promise(r=>setTimeout(r,ms));
let pass=0;const bad=[];
const ok=(n,c,x='')=>{if(c){pass++;console.log('  ✓ '+n)}else{bad.push(n+' '+x);console.log('  ✗ '+n+' '+x)}};
const ch=spawn(CHROME,['--no-sandbox','--disable-gpu',`--remote-debugging-port=${PORT}`,`--user-data-dir=/tmp/cprof-da-${Date.now()}`,'--window-size=1600,1000','about:blank'],{stdio:'ignore'});
let wsUrl;
for(let k=0;k<200;k++){try{const l=await(await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();const p=l.find(t=>t.type==='page'&&t.webSocketDebuggerUrl?.startsWith('ws://'));if(p){wsUrl=p.webSocketDebuggerUrl;break}}catch{}await sleep(200)}
if(!wsUrl){console.log('chrome 没起来');process.exit(2)}
const ws=new WebSocket(wsUrl);await new Promise(r=>ws.addEventListener('open',r));
let id=0;const pend=new Map();const errs=[];
ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.method==='Runtime.exceptionThrown')errs.push(m.params.exceptionDetails.exception?.description?.split('\n')[0]??m.params.exceptionDetails.text);if(m.id&&pend.has(m.id)){pend.get(m.id)(m);pend.delete(m.id)}});
const send=(m,p={})=>{const n=++id;ws.send(JSON.stringify({id:n,method:m,params:p}));return new Promise(r=>pend.set(n,r))};
const ev=async(x,g=false)=>{const m=await send('Runtime.evaluate',{expression:x,awaitPromise:true,returnByValue:true,userGesture:g});const ex=m.result?.exceptionDetails;if(ex)return 'EXC:'+(ex.exception?.description?.split('\n')[0]??ex.text);return m.result?.result?.value};
const json=async(x,g=false)=>{const r=await ev(x,g);if(String(r).startsWith('EXC'))throw new Error(r);return JSON.parse(r)};
await send('Runtime.enable');await send('Page.enable');
await send('Emulation.setFocusEmulationEnabled',{enabled:true}).catch(()=>{});
await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:2,mobile:false});

console.log('\n== 1. 删除卡片真的生效 ==');
await send('Page.navigate',{url:`${BASE}/?as=${ACTOR}#/board`});
await sleep(2800);
const target = await json(`JSON.stringify((()=>{
  const col=[...document.querySelectorAll('.column')].find(c=>c.querySelector('h2').textContent==='未开始');
  const c=col?.querySelector('.card');
  return c ? {id:c.dataset.id, title:c.querySelector('.card-title').textContent} : null;
})())`);
console.log('  目标卡:', JSON.stringify(target));
await ev(`(()=>{document.querySelector('.card[data-id="${target.id}"]').click();return 1})()`, true);
await sleep(600);
const dlg = await json(`JSON.stringify((()=>{
  const m=document.querySelector('.modal');
  return { title:m?.querySelector('h2')?.textContent,
    btns:[...m.querySelectorAll('.modal-actions button')].map(b=>b.textContent) };
})())`);
console.log('  卡片弹窗:', JSON.stringify(dlg));
ok('卡片弹窗有删除按钮', dlg.btns.includes('删除'), JSON.stringify(dlg.btns));

await ev(`(()=>{const m=document.querySelector('.modal');[...m.querySelectorAll('.modal-actions button')].find(b=>b.textContent==='删除').click();return 1})()`, true);
await sleep(700);
const confirm = await json(`JSON.stringify((()=>{
  const ms=[...document.querySelectorAll('.modal-backdrop')];
  const top=ms[ms.length-1];
  if(!top) return {err:'确认框没出现'};
  return { depth: ms.length, title: top.querySelector('.modal h2')?.textContent,
    msg: top.querySelector('.confirm-message')?.textContent,
    btns: [...top.querySelectorAll('.modal-actions button')].map(b=>b.textContent),
    isTop: top.classList.contains('is-top') };
})())`);
console.log('  确认框:', JSON.stringify(confirm));
ok('删除确认框叠在卡片弹窗之上', confirm.depth===2 && confirm.isTop===true, JSON.stringify(confirm));
ok('确认框文案含卡片标题', String(confirm.msg).includes(target.title), String(confirm.msg));

await ev(`(()=>{const ms=[...document.querySelectorAll('.modal-backdrop')];const top=ms[ms.length-1];
  [...top.querySelectorAll('.modal-actions button')].find(b=>b.textContent==='删除').click();return 1})()`, true);
await sleep(2000);
const after = await json(`(async()=>{
  const b=await (await fetch('/api/bootstrap')).json();
  return JSON.stringify({ inApi: b.cards.some(c=>c.id==='${target.id}'),
    inDom: !!document.querySelector('.card[data-id="${target.id}"]'),
    modalOpen: !!document.querySelector('.modal'),
    toast: document.querySelector('#toast:not([hidden])')?.textContent ?? null });
})()`, true);
console.log('  删除后:', JSON.stringify(after));
ok('删除后 API 里没有了', after.inApi===false);
ok('删除后看板上没有了', after.inDom===false);
ok('删除后弹窗都关闭', after.modalOpen===false);
ok('提示「已删除」', after.toast==='已删除', String(after.toast));

await send('Page.navigate',{url:`${BASE}/?as=${ACTOR}#/board`});
await sleep(2600);
const afterReload = await json(`JSON.stringify({ inDom: !!document.querySelector('.card[data-id="${target.id}"]'),
  count: document.querySelectorAll('.board .card').length })`);
console.log('  刷新后:', JSON.stringify(afterReload));
ok('刷新后依然不在（软删已落盘）', afterReload.inDom===false);

console.log('\n== 2. 删除确认框点「取消」不应删掉 ==');
const t2 = await json(`JSON.stringify((()=>{
  const col=[...document.querySelectorAll('.column')].find(c=>c.querySelector('h2').textContent==='未开始');
  const c=col?.querySelector('.card');
  return c ? {id:c.dataset.id} : null;
})())`);
await ev(`(()=>{document.querySelector('.card[data-id="${t2.id}"]').click();return 1})()`, true);
await sleep(600);
await ev(`(()=>{const m=document.querySelector('.modal');[...m.querySelectorAll('.modal-actions button')].find(b=>b.textContent==='删除').click();return 1})()`, true);
await sleep(600);
await ev(`(()=>{const ms=[...document.querySelectorAll('.modal-backdrop')];const top=ms[ms.length-1];
  [...top.querySelectorAll('.modal-actions button')].find(b=>b.textContent==='取消').click();return 1})()`, true);
await sleep(800);
const cancelRes = await json(`(async()=>{
  const b=await (await fetch('/api/bootstrap')).json();
  const ms=[...document.querySelectorAll('.modal-backdrop')];
  return JSON.stringify({ stillInApi: b.cards.some(c=>c.id==='${t2.id}'),
    layers: ms.length,
    cardDialogStillOpen: ms.length===1 && ms[0].querySelector('h2')?.textContent==='编辑卡片' });
})()`, true);
console.log('  取消后:', JSON.stringify(cancelRes));
ok('取消后卡片还在', cancelRes.stillInApi===true);
ok('取消后回到卡片弹窗（没把两层都关掉）', cancelRes.cardDialogStillOpen===true, JSON.stringify(cancelRes));
await ev(`(()=>{const m=document.querySelector('.modal');[...m.querySelectorAll('.modal-actions button')].find(b=>b.textContent==='取消').click();return 1})()`);
await sleep(300);

console.log('\n== 3. 归档确认框 ==');
await ev(`(()=>{[...document.querySelectorAll('.week-actions button')].find(x=>x.textContent==='归档本周').click();return 1})()`, true);
await sleep(900);
const beforeWeek = JSON.parse(await ev(`(async()=>{const b=await (await fetch('/api/bootstrap')).json();return JSON.stringify({week:b.week})})()`)).week;
await ev(`(()=>{const m=document.querySelector('.modal');[...m.querySelectorAll('.modal-actions button')].find(b=>b.textContent==='确认归档').click();return 1})()`, true);
await sleep(800);
const ac = await json(`JSON.stringify((()=>{
  const ms=[...document.querySelectorAll('.modal-backdrop')];
  const top=ms[ms.length-1];
  if(!top) return {err:'归档确认框没出现'};
  return { depth:ms.length, title: top.querySelector('.modal h2')?.textContent,
    msg: top.querySelector('.confirm-message')?.textContent ?? '',
    btns: [...top.querySelectorAll('.modal-actions button')].map(b=>b.textContent),
    isTop: top.classList.contains('is-top'),
    listBelow: !!ms[0]?.querySelector('.digest-text') };
})())`);
console.log('  归档确认框:', JSON.stringify(ac));
ok('归档确认框叠在清单弹窗之上', ac.depth===2 && ac.isTop===true, JSON.stringify(ac));
ok('确认框标题是「确认归档」', ac.title==='确认归档', String(ac.title));
ok('提示里带归档时机建议', ac.msg.includes('确定归档') && ac.msg.includes('本周五或下周一'), ac.msg);
ok('底下仍是清单弹窗', ac.listBelow===true);
ok('按钮是「再看看 / 确认归档」', JSON.stringify(ac.btns)==='["再看看","确认归档"]', JSON.stringify(ac.btns));

console.log('\n== 4. 点「再看看」不归档 ==');
await ev(`(()=>{const ms=[...document.querySelectorAll('.modal-backdrop')];const top=ms[ms.length-1];
  [...top.querySelectorAll('.modal-actions button')].find(b=>b.textContent==='再看看').click();return 1})()`, true);
await sleep(900);
const still = await json(`(async()=>{
  const b=await (await fetch('/api/bootstrap')).json();
  const ms=[...document.querySelectorAll('.modal-backdrop')];
  return JSON.stringify({ week:b.week, layers:ms.length, digestStillOpen: !!ms[0]?.querySelector('.digest-text') });
})()`, true);
console.log('  ', JSON.stringify(still));
ok('没归档（周没变）', still.week===beforeWeek, `${beforeWeek} → ${still.week}`);
ok('回到归档弹窗，清单还在', still.digestStillOpen===true && still.layers===1, JSON.stringify(still));

console.log('\n== 5. 点「确认归档」真的归档 ==');
await ev(`(()=>{const m=document.querySelector('.modal');[...m.querySelectorAll('.modal-actions button')].find(b=>b.textContent==='确认归档').click();return 1})()`, true);
await sleep(700);
await ev(`(()=>{const ms=[...document.querySelectorAll('.modal-backdrop')];const top=ms[ms.length-1];
  [...top.querySelectorAll('.modal-actions button')].find(b=>b.textContent==='确认归档').click();return 1})()`, true);
await sleep(2200);
const done = await json(`(async()=>{
  const b=await (await fetch('/api/bootstrap')).json();
  return JSON.stringify({ week:b.week, closed: !document.querySelector('.modal'),
    toast: document.querySelector('#toast:not([hidden])')?.textContent ?? null });
})()`, true);
console.log('  ', JSON.stringify(done));
ok('周前进了一周', done.week!==beforeWeek, `${beforeWeek} → ${done.week}`);
ok('归档后弹窗全关', done.closed===true);
ok('提示已归档', done.toast==='已归档，新一周已开启', String(done.toast));

ok('无 JS 异常', errs.length===0, errs.slice(0,2).join(' | '));
console.log(`\n通过 ${pass}，失败 ${bad.length}`);
if(bad.length)bad.forEach(x=>console.log(' - '+x));
ws.close();ch.kill('SIGKILL');process.exit(bad.length?1:0);
