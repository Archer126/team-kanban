// 前端 API 封装。身份（自称的成员）放在 localStorage，随每次写请求发送。

const KEY = 'kb:member';
const VER = 'kb:version';

export const identity = {
  get() { return localStorage.getItem(KEY); },
  set(id) { localStorage.setItem(KEY, id); },
  clear() { localStorage.removeItem(KEY); },
};

let lastVersion = Number(localStorage.getItem(VER)) || 0;
export const getVersion = () => lastVersion;
export const setVersion = (v) => { lastVersion = v; localStorage.setItem(VER, String(v)); };

class ApiError extends Error {
  constructor(status, payload) {
    super(payload?.message || `请求失败（${status}）`);
    this.status = status;
    this.code = payload?.error;
    this.detail = payload?.detail;
  }
}

async function request(method, path, body) {
  const headers = {};
  const me = identity.get();
  if (me) headers['x-member'] = me;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  let payload = null;
  const text = await res.text();
  if (text) { try { payload = JSON.parse(text); } catch { payload = null; } }

  if (!res.ok) throw new ApiError(res.status, payload);
  return payload;
}

export const api = {
  bootstrap: () => request('GET', '/bootstrap'),
  createCard: (data) => request('POST', '/cards', data),
  updateCard: (id, patch) => request('PATCH', `/cards/${id}`, { ...patch, __version: lastVersion }),
  deleteCard: (id) => request('DELETE', `/cards/${id}`),
  // 周报改由人线下写：归档只带空 report，接口形状保持不变
  archive: () => request('POST', '/archive', { report: {} }),
  archives: () => request('GET', '/archives'),
  readArchive: (week) => request('GET', `/archives/${week}`),
  memberSummary: (id, range) => {
    const q = new URLSearchParams();
    if (range?.start) q.set('start', range.start);
    if (range?.end) q.set('end', range.end);
    return request('GET', `/members/${id}/summary?${q}`);
  },
  exportAll: () => request('POST', '/export'),
};

export { ApiError };