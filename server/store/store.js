// 存储层：内存里持有 state + team，所有写操作经单一串行队列，原子落盘。
// 见 ADR-0003（局部写 + 乐观锁 + 原子落盘）与 data-model 的归档事务。

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as t from '../lib/time.js';
import { DomainError, weekSummary } from '../lib/domain.js';

const TMP = (p) => `${p}.tmp-${process.pid}-${Date.now()}`;

export class Store {
  constructor(dataDir) {
    this.root = dataDir;
    this.teamPath = path.join(dataDir, 'team.json');
    this.statePath = path.join(dataDir, 'state.json');
    this.archiveDir = path.join(dataDir, 'archive');
    this.backupDir = path.join(dataDir, 'backups');
    this.team = null;
    this.state = null;
    this._queue = Promise.resolve();
  }

  async init({ seedTeam } = {}) {
    await fs.mkdir(this.archiveDir, { recursive: true });
    await fs.mkdir(this.backupDir, { recursive: true });

    this.team = await readJson(this.teamPath).catch(async () => {
      if (!seedTeam) throw new Error(`缺少 team.json：${this.teamPath}`);
      await writeJsonAtomic(this.teamPath, seedTeam);
      return seedTeam;
    });
    this.memberIds = new Set(this.team.members.map((m) => m.id));

    this.state = await readJson(this.statePath).catch(async () => {
      const initial = this._freshState();
      await writeJsonAtomic(this.statePath, initial);
      return initial;
    });
    return this;
  }

  _freshState(date = new Date()) {
    const week = t.currentWeek(date);
    return {
      version: 1,
      week,
      weekStartsOn: t.weekStart(week),
      openedAt: t.nowIso(date),
      cards: [],
      log: [],
    };
  }

  // ---- 读 ----

  snapshot() {
    return structuredClone(this.state);
  }

  teamView() {
    return structuredClone(this.team);
  }

  /** 合并当前 state 与全部归档，用于个人汇总（R5）。按卡 id 去重，取 updatedAt 最新者。 */
  async allCards() {
    const byId = new Map();
    for (const c of this.state.cards) byId.set(c.id, c);
    const files = await listArchiveFiles(this.archiveDir);
    for (const f of files) {
      const arc = await readJson(path.join(this.archiveDir, f));
      for (const c of arc.cards || []) {
        const prev = byId.get(c.id);
        if (!prev || (c.updatedAt || '') > (prev.updatedAt || '')) byId.set(c.id, c);
      }
    }
    return [...byId.values()];
  }

  async listArchives() {
    const files = await listArchiveFiles(this.archiveDir);
    const out = [];
    for (const f of files) {
      const arc = await readJson(path.join(this.archiveDir, f));
      out.push(summarizeArchive(arc));
    }
    return out.sort((a, b) => (a.week < b.week ? 1 : -1)); // 新周在前
  }

  async readArchive(week) {
    const p = path.join(this.archiveDir, `${week}.json`);
    return readJson(p).catch(() => null);
  }

  // ---- 写（串行）----

  /** 所有写操作经这里排队，保证不并发落盘。 */
  transact(fn) {
    const run = this._queue.then(async () => {
      const result = await fn(this.state, {
        now: () => t.nowIso(),
        uuid: (p) => `${p}-${randomUUID().slice(0, 8)}`,
      });
      this.state.version += 1;
      await writeJsonAtomic(this.statePath, this.state);
      return result;
    });
    // 失败不阻塞后续队列
    this._queue = run.catch(() => {});
    return run;
  }

  /** 乐观锁检查（ADR-0003）。 */
  checkVersion(clientVersion) {
    if (clientVersion !== undefined && Number(clientVersion) !== this.state.version) {
      throw new DomainError(
        'version_conflict',
        '有人刚刚改过看板，请刷新后重试。',
        409,
      );
    }
  }

  // ---- 归档（事务）----

  /** 归档当前周并开启下一周。report 为人工叙述。 */
  async archive({ by, report }) {
    const week = this.state.week;
    return this.transact(async (state) => {
      const now = t.nowIso();

      // 1. 计算 summary（用时按"实际开始→实际完成"与本周的重叠计算）
      const range = t.weekRange(week);
      const summary = weekSummary(state.cards, week, range.start, range.end);

      // 3-6 归档文件、迁移卡片、推进周
      const archiveData = {
        week,
        weekStartsOn: state.weekStartsOn,
        archivedAt: now,
        archivedBy: by,
        cards: structuredClone(state.cards),
        log: structuredClone(state.log),
        summary,
        report: {
          body: report?.body ?? '',
          risks: report?.risks ?? '',
          nextWeek: report?.nextWeek ?? '',
          writtenBy: by,
          writtenAt: now,
        },
      };

      const next = t.nextWeek(week);
      const remaining = [];

      for (const card of state.cards) {
        if (card.deletedAt) continue;            // 软删卡不进入新周
        if (card.status === 'done') continue;    // 已完成卡留在归档，不回迁
        // 未完成卡顺延；carryOverFrom 仅在为空时写入（R6）
        const carried = structuredClone(card);
        if (!carried.carryOverFrom) carried.carryOverFrom = week;
        remaining.push(carried);
      }

      // 先写归档文件，成功后再切换 state（中途失败则 state 未变）
      await writeJsonAtomic(path.join(this.archiveDir, `${week}.json`), archiveData);

      state.cards = remaining;
      state.week = next;
      state.weekStartsOn = t.weekStart(next);
      state.openedAt = now;
      state.log = [];
      pushLog(state, { at: now, by, action: 'archive', week, next });

      return { archivedWeek: week, nextWeek: next, summary };
    });
  }

  async backup() {
    const date = t.today();
    const file = path.join(this.backupDir, `${date}.json`);
    const payload = {
      exportedAt: t.nowIso(),
      team: this.team,
      state: this.state,
      archives: await this.listArchivesRaw(),
    };
    await writeJsonAtomic(file, payload);
    await this._pruneBackups(14);
    return file;
  }

  async listArchivesRaw() {
    const files = await listArchiveFiles(this.archiveDir);
    const out = [];
    for (const f of files) out.push(await readJson(path.join(this.archiveDir, f)));
    return out;
  }

  async _pruneBackups(keep) {
    const files = (await fs.readdir(this.backupDir)).filter((f) => f.endsWith('.json')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - keep))) {
      await fs.rm(path.join(this.backupDir, f), { force: true });
    }
  }
}

// ---------- 辅助 ----------

export function pushLog(state, entry) {
  state.log.push(entry);
  if (state.log.length > 2000) state.log.splice(0, state.log.length - 2000);
}

function summarizeArchive(arc) {
  return {
    week: arc.week,
    weekStartsOn: arc.weekStartsOn,
    archivedAt: arc.archivedAt,
    archivedBy: arc.archivedBy,
    summary: arc.summary,
  };
}

async function listArchiveFiles(dir) {
  const files = await fs.readdir(dir);
  return files.filter((f) => /^\d{4}-W\d{2}\.json$/.test(f)).sort();
}

export async function readJson(p) {
  return JSON.parse(await fs.readFile(p, 'utf8'));
}

/** 原子写：先写临时文件再 rename。 */
export async function writeJsonAtomic(p, data) {
  const tmp = TMP(p);
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmp, p);
}