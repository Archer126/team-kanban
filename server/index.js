// HTTP 入口：静态托管 web/ + /api/* 路由。零 npm 依赖。
// 启动：node server/index.js   （端口 PORT，数据目录 DATA_DIR）

import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store/store.js';
import { createApi } from './api.js';
import { DomainError } from './lib/domain.js';
import { nowIso } from './lib/time.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT, 'web');
const PORT = Number(process.env.PORT || 8787);
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const store = await new Store(DATA_DIR).init().catch((err) => {
  console.error('初始化失败：', err.message);
  console.error('请先准备 data/team.json（可运行 npm run seed 生成示例数据）。');
  process.exit(1);
});
const api = createApi(store);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(req, res, url);
    }
  } catch (err) {
    sendError(res, err);
  }
});

// 连接级别的错误不该把进程带走（客户端半路断开、写超时等）
server.on('clientError', (err, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  else socket.destroy();
});

// ---------- 路由 ----------

async function handleApi(req, res, url) {
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const method = req.method.toUpperCase();
  const actor = req.headers['x-member'] || null; // 自称的身份（R1：不做真鉴权）

  // 精确匹配：段数 + 各段字面量，不做前缀塌缩
  const is = (m, ...segments) =>
    method === m &&
    parts.length === segments.length &&
    segments.every((s, i) => s === '*' || s === parts[i]);

  // 基础
  if (is('GET', 'bootstrap')) return send(res, 200, await api.getBootstrap());
  if (is('GET', 'board')) return send(res, 200, await api.getBoard());

  // 卡片
  if (is('POST', 'cards')) {
    const body = await readBody(req);
    return send(res, 201, await api.createCard(body, actor));
  }
  if (is('PATCH', 'cards', '*')) {
    const body = await readBody(req);
    store.checkVersion(body.__version);
    return send(res, 200, await api.updateCard(parts[1], body, actor));
  }
  if (is('DELETE', 'cards', '*')) {
    return send(res, 200, await api.deleteCard(parts[1], actor));
  }
  // 归档
  if (is('POST', 'archive')) {
    const body = await readBody(req);
    return send(res, 200, await api.archive({ report: body.report || {} }, actor));
  }
  if (is('GET', 'archives')) return send(res, 200, await api.listArchives());
  if (is('GET', 'archives', '*')) return send(res, 200, await api.readArchive(parts[1]));

  // 汇总
  if (is('GET', 'members', '*', 'summary')) {
    return send(res, 200, await api.memberSummary(parts[1], {
      start: url.searchParams.get('start') || undefined,
      end: url.searchParams.get('end') || undefined,
    }));
  }

  // 导出备份
  if (is('POST', 'export')) return send(res, 200, await api.exportAll());

  throw new DomainError('not_found', '接口不存在。', 404);
}

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.join(WEB_DIR, path.normalize(rel));
  if (!filePath.startsWith(WEB_DIR)) return sendError(res, new DomainError('forbidden', '禁止访问。', 403));

  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    res.end(data);
  } catch {
    // SPA 兜底：非文件请求交给前端 hash 路由
    const index = await fs.readFile(path.join(WEB_DIR, 'index.html'));
    res.writeHead(200, { 'content-type': MIME['.html'] });
    res.end(index);
  }
}

// ---------- 工具 ----------

function send(res, status, data, { close = false } = {}) {
  const body = JSON.stringify(data ?? null);
  const headers = { 'content-type': 'application/json; charset=utf-8' };
  if (close) headers.connection = 'close';
  res.writeHead(status, headers);
  res.end(body);
  if (close) res.destroy();
}

function sendError(res, err) {
  const close = Boolean(err.closeConnection);
  if (err instanceof DomainError) {
    return send(res, err.status || 400, { error: err.code, message: err.message, detail: err.detail }, { close });
  }
  console.error(`[${nowIso()}] 未处理错误：`, err);
  send(res, 500, { error: 'internal', message: '服务器内部错误。' }, { close });
}

const MAX_BODY = 1_000_000;
const HARD_BODY = 32 * 1_000_000; // 超过这个量级才值得直接掐断连接

async function readBody(req) {
  const chunks = [];
  let size = 0;
  let tooLarge = false;

  // 超限时不要立刻抛：客户端可能还在发请求体，半路断开会让它
  // 在复用的连接上收到 ECONNRESET。把剩下的读完（丢弃）再回 413。
  for await (const chunk of req) {
    size += chunk.length;
    if (size > HARD_BODY) break;      // 病态数据量，不再陪它读
    if (size > MAX_BODY) { tooLarge = true; continue; }
    chunks.push(chunk);
  }

  if (tooLarge) {
    const err = new DomainError('payload_too_large', '请求体过大。', 413);
    err.closeConnection = true;      // 这条连接别复用
    throw err;
  }
  if (size > HARD_BODY) {
    const err = new DomainError('payload_too_large', '请求体过大。', 413);
    err.closeConnection = true;
    throw err;
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new DomainError('bad_json', '请求体不是合法 JSON。', 400);
  }
}

server.listen(PORT, () => {
  console.log(`团队看板已启动： http://localhost:${PORT}`);
  console.log(`数据目录： ${DATA_DIR}`);
});