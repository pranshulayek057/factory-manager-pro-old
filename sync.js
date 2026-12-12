// Outbox sync engine. Transport-agnostic: `remote` is either the Firebase adapter (cloud.js)
// or an in-memory fake in the tests. Contract of remote:
//   push(col, id, payload, { baseRev, opId }) -> { result: 'written' | 'already' | 'conflict', remote? }
//       must be atomic (Firestore transaction): write only if cloud rev <= baseRev,
//       or report 'already' if the cloud copy carries this opId (a retried push that had landed).
//   fetchSince(col, sinceMs) -> [records]
//   subscribe(col, sinceMs, onRecords) -> unsubscribe()   (optional, live updates)

import { SYNCED_COLLECTIONS } from './db.js';

// Pull windows reach back this far so a phone whose clock runs a little slow does not hide its edits
// from other devices. Re-reading a doc we already have is harmless: applyRemote skips it.
export const CLOCK_SKEW_MS = 60 * 60 * 1000;

export class SyncEngine {
  constructor(store, remote, { onChange = () => {}, isOnline = () => true } = {}) {
    this.store = store;
    this.remote = remote;
    this.onChange = onChange;
    this.isOnline = isOnline;
    this.running = false;
    this.lastError = '';
    this.unsubs = [];
  }

  async status() {
    const counts = await this.store.outboxCounts();
    const lastSyncAt = await this.store.getMeta('lastSyncAt', '');
    let state;
    if (!this.remote) state = 'local';
    else if (!this.isOnline()) state = 'offline';
    else if (this.running) state = 'syncing';
    else if (counts.conflict > 0) state = 'conflict';
    else if (counts.error > 0) state = 'error';
    else if (counts.total > 0) state = 'pending';
    else state = 'synced';
    return { state, counts, lastSyncAt, lastError: this.lastError };
  }

  /** Push every queued change. Failed items stay queued; nothing local is ever deleted here. */
  async push() {
    const items = (await this.store.outboxAll()).filter((o) => o.status !== 'conflict');
    const result = { written: 0, already: 0, conflicts: 0, errors: 0 };
    for (const ob of items) {
      const rec = await this.store.get(ob.col, ob.docId);
      if (!rec) continue;
      await this.store.setOutboxStatus(ob.key, ob.opId, 'syncing');
      try {
        const res = await this.remote.push(ob.col, ob.docId, rec, { baseRev: ob.baseRev, opId: ob.opId });
        if (res.result === 'written' || res.result === 'already') {
          await this.store.markSynced(ob.key, ob.opId, rec.rev);
          result[res.result]++;
        } else if (res.result === 'conflict') {
          await this.store.markConflict(ob.key, ob.opId, res.remote || null);
          result.conflicts++;
        } else {
          throw new Error('unknown_push_result');
        }
      } catch (e) {
        await this.store.markError(ob.key, ob.opId, e?.code || e?.message || e);
        this.lastError = String(e?.code || e?.message || e);
        result.errors++;
      }
    }
    return result;
  }

  /** Pull cloud changes newer than our last pull, per collection. */
  async pull() {
    let applied = 0;
    for (const col of SYNCED_COLLECTIONS) {
      const since = await this.store.getMeta(`lastPull:${col}`, 0);
      const docs = await this.remote.fetchSince(col, Math.max(0, since - CLOCK_SKEW_MS));
      let max = since;
      for (const d of docs) {
        const r = await this.store.applyRemote(col, d);
        if (r === 'applied') applied++;
        max = Math.max(max, d.updatedAtMs || 0);
      }
      if (max > since) await this.store.setMeta(`lastPull:${col}`, max);
    }
    return applied;
  }

  /** push + pull. With live listeners attached, routine syncs can skip the pull (saves Firestore reads). */
  async syncNow({ pull = true } = {}) {
    if (!this.remote) return { skipped: 'no_remote' };
    if (!this.isOnline()) return { skipped: 'offline' };
    if (this.running) return { skipped: 'busy' };
    this.running = true;
    this.onChange();
    try {
      const pushed = await this.push();
      const pulled = pull ? await this.pull() : 0;
      if (pushed.errors === 0) {
        this.lastError = '';
        await this.store.setMeta('lastSyncAt', new Date().toISOString());
      }
      return { pushed, pulled };
    } catch (e) {
      this.lastError = String(e?.code || e?.message || e);
      return { error: this.lastError };
    } finally {
      this.running = false;
      this.onChange();
    }
  }

  /** Live listeners (Firestore onSnapshot). Detached on logout/account switch. */
  async attachLive(onApplied = () => {}) {
    this.detachLive();
    if (!this.remote?.subscribe) return;
    for (const col of SYNCED_COLLECTIONS) {
      const since = await this.store.getMeta(`lastPull:${col}`, 0);
      const unsub = this.remote.subscribe(col, Math.max(0, since - CLOCK_SKEW_MS), async (docs) => {
        let n = 0;
        let max = await this.store.getMeta(`lastPull:${col}`, 0);
        for (const d of docs) {
          if ((await this.store.applyRemote(col, d)) === 'applied') n++;
          max = Math.max(max, d.updatedAtMs || 0);
        }
        await this.store.setMeta(`lastPull:${col}`, max);
        if (n) onApplied(col, n);
      });
      this.unsubs.push(unsub);
    }
  }

  detachLive() {
    for (const u of this.unsubs) {
      try { u(); } catch { /* ignore */ }
    }
    this.unsubs = [];
  }
}

/** In-memory remote with the same semantics as the Firestore adapter. Used by tests and demo mode. */
export class MemoryRemote {
  constructor() {
    this.docs = new Map();
    this.failNext = 0;
    this.dropAckNext = 0;
    this.writes = 0;
  }
  _k(col, id) { return `${col}/${id}`; }
  async push(col, id, payload, { baseRev, opId }) {
    if (this.failNext > 0) { this.failNext--; throw Object.assign(new Error('unavailable'), { code: 'unavailable' }); }
    const cur = this.docs.get(this._k(col, id));
    if (cur && cur.lastOpId === opId) return { result: 'already' };
    if (cur && (cur.rev || 0) > (baseRev || 0)) return { result: 'conflict', remote: structuredClone(cur) };
    this.docs.set(this._k(col, id), structuredClone(payload));
    this.writes++;
    if (this.dropAckNext > 0) { this.dropAckNext--; throw Object.assign(new Error('deadline-exceeded'), { code: 'deadline-exceeded' }); }
    return { result: 'written' };
  }
  async fetchSince(col, sinceMs) {
    return [...this.docs.entries()].filter(([k, v]) => k.startsWith(`${col}/`) && (v.updatedAtMs || 0) > sinceMs).map(([, v]) => structuredClone(v));
  }
}
