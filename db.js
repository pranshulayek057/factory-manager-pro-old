// IndexedDB layer: one database (FactoryManagerProDB), every record namespaced by account
// ("guest_local" before sign-in, the Firebase uid after). A record write and its outbox entry
// are committed in ONE IndexedDB transaction, so either both exist or neither does.

import { uuidv4 } from './util.js';

export const DB_NAME = 'FactoryManagerProDB';
export const DB_VERSION = 1;
export const GUEST_NS = 'guest_local';
export const SYNCED_COLLECTIONS = ['workers', 'attendance', 'production', 'payments', 'expenses_factory', 'expenses_personal', 'cashbook', 'audit_logs', 'settings'];
export const LOCAL_ONLY_COLLECTIONS = ['photos'];

const key = (ns, col, id) => `${ns}|${col}|${id}`;

function req(r) {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function txDone(tx) {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new Error('transaction_aborted'));
  });
}

export function openDB(factory = globalThis.indexedDB, name = DB_NAME) {
  if (!factory) return Promise.reject(new Error('indexeddb_unavailable'));
  return new Promise((resolve, reject) => {
    const r = factory.open(name, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('records')) {
        const s = db.createObjectStore('records', { keyPath: 'key' });
        s.createIndex('nscol', ['ns', 'col']);
        s.createIndex('ns', 'ns');
      }
      if (!db.objectStoreNames.contains('outbox')) {
        const o = db.createObjectStore('outbox', { keyPath: 'key' });
        o.createIndex('ns', 'ns');
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('indexeddb_blocked'));
  });
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistence() {
  try {
    if (navigator?.storage?.persist) {
      const already = await navigator.storage.persisted();
      return already || (await navigator.storage.persist());
    }
  } catch { /* not supported */ }
  return false;
}

export class LocalStore {
  constructor(db, ns, { deviceId = 'device', userLabel = '' } = {}) {
    this.db = db;
    this.ns = ns;
    this.deviceId = deviceId;
    this.userLabel = userLabel;
  }

  async getAll(col, { includeDeleted = false } = {}) {
    const tx = this.db.transaction('records', 'readonly');
    const rows = await req(tx.objectStore('records').index('nscol').getAll([this.ns, col]));
    return rows.map((r) => r.data).filter((d) => includeDeleted || !d.deleted);
  }

  async get(col, id) {
    const tx = this.db.transaction('records', 'readonly');
    const r = await req(tx.objectStore('records').get(key(this.ns, col, id)));
    return r ? r.data : null;
  }

  /**
   * Atomically write a group of records (and their outbox entries).
   * ops: [{ col, data, mode?: 'create'|'upsert' }]. 'create' fails the whole batch if the id exists,
   * which is how a double-submitted payment is refused instead of duplicated.
   * Returns the stored records.
   */
  async writeBatch(ops) {
    const tx = this.db.transaction(['records', 'outbox'], 'readwrite');
    const done = txDone(tx);
    const recs = tx.objectStore('records');
    const outbox = tx.objectStore('outbox');
    const out = [];
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    try {
      for (const op of ops) {
        const { col, data } = op;
        if (!col || !data || !data.id) throw new Error('bad_op');
        const k = key(this.ns, col, data.id);
        const existing = await req(recs.get(k));
        if (op.mode === 'create' && existing) {
          const err = new Error('duplicate_id');
          err.code = 'duplicate_id';
          err.existing = existing.data;
          throw err;
        }
        const localOnly = LOCAL_ONLY_COLLECTIONS.includes(col);
        const prev = existing?.data;
        const opId = uuidv4();
        const rec = {
          ...data,
          createdAt: prev?.createdAt || data.createdAt || nowIso,
          updatedAt: nowIso,
          updatedAtMs: nowMs,
          rev: (prev?.rev || op.baseRevHint || 0) + 1,
          deviceId: this.deviceId,
          updatedBy: this.userLabel || this.ns,
          lastOpId: opId,
        };
        recs.put({ key: k, ns: this.ns, col, id: data.id, data: rec });
        if (!localOnly) {
          const ob = await req(outbox.get(k));
          outbox.put({
            key: k,
            ns: this.ns,
            col,
            docId: data.id,
            opId, // idempotency key for this push
            baseRev: ob ? ob.baseRev : prev?.rev || op.baseRevHint || 0, // the revision the cloud last confirmed
            rev: rec.rev,
            updatedAt: nowIso,
            status: ob?.status === 'conflict' ? 'conflict' : 'pending',
            conflict: ob?.status === 'conflict' ? ob.conflict : null,
            attempts: ob?.attempts || 0,
            lastError: '',
            queuedAt: ob?.queuedAt || nowIso,
          });
        }
        out.push(rec);
      }
    } catch (e) {
      try { tx.abort(); } catch { /* already aborted */ }
      await done.catch(() => {});
      throw e;
    }
    await done;
    return out;
  }

  async put(col, data, mode = 'upsert') {
    const [r] = await this.writeBatch([{ col, data, mode }]);
    return r;
  }

  /** Apply a record that came from the cloud. Never overwrites a record with unsynced local edits. */
  async applyRemote(col, remote) {
    const tx = this.db.transaction(['records', 'outbox'], 'readwrite');
    const done = txDone(tx);
    const k = key(this.ns, col, remote.id);
    const pending = await req(tx.objectStore('outbox').get(k));
    let result = 'applied';
    if (pending) result = 'skipped_pending_local';
    else {
      const existing = await req(tx.objectStore('records').get(k));
      if (existing && (existing.data.rev || 0) >= (remote.rev || 0)) result = 'skipped_not_newer';
      else tx.objectStore('records').put({ key: k, ns: this.ns, col, id: remote.id, data: remote });
    }
    await done;
    return result;
  }

  // ------------------------------------------------------------ outbox

  async outboxAll() {
    const tx = this.db.transaction('outbox', 'readonly');
    return req(tx.objectStore('outbox').index('ns').getAll(this.ns));
  }

  async outboxCounts() {
    const all = await this.outboxAll();
    const c = { pending: 0, syncing: 0, error: 0, conflict: 0, total: all.length };
    for (const o of all) c[o.status] = (c[o.status] || 0) + 1;
    return c;
  }

  async _updateOutbox(k, fn) {
    const tx = this.db.transaction(['outbox', 'records'], 'readwrite');
    const done = txDone(tx);
    const store = tx.objectStore('outbox');
    const ob = await req(store.get(k));
    if (ob) {
      const next = await fn(ob, tx);
      if (next === null) store.delete(k);
      else if (next) store.put(next);
    }
    await done;
  }

  setOutboxStatus(k, opId, status, extra = {}) {
    return this._updateOutbox(k, (ob) => (ob.opId === opId ? { ...ob, status, ...extra } : undefined));
  }

  /** Called after the cloud confirmed opId. If a newer local edit arrived meanwhile, keep it queued. */
  markSynced(k, opId, pushedRev) {
    return this._updateOutbox(k, (ob) => {
      if (ob.opId === opId) return null;
      return { ...ob, baseRev: pushedRev, status: ob.status === 'syncing' ? 'pending' : ob.status };
    });
  }

  markError(k, opId, message) {
    return this._updateOutbox(k, (ob) => (ob.opId === opId ? { ...ob, status: 'error', attempts: (ob.attempts || 0) + 1, lastError: String(message || 'error') } : undefined));
  }

  markConflict(k, opId, remote) {
    return this._updateOutbox(k, (ob) => (ob.opId === opId ? { ...ob, status: 'conflict', conflict: { remote, at: new Date().toISOString() } } : undefined));
  }

  /** Keep my version: rebase it on top of the cloud revision and queue it again. */
  async resolveKeepMine(k) {
    const tx = this.db.transaction(['outbox', 'records'], 'readwrite');
    const done = txDone(tx);
    const ob = await req(tx.objectStore('outbox').get(k));
    const rec = await req(tx.objectStore('records').get(k));
    if (ob && rec && ob.conflict) {
      const remoteRev = ob.conflict.remote?.rev || 0;
      const opId = uuidv4();
      const data = { ...rec.data, rev: remoteRev + 1, lastOpId: opId, updatedAt: new Date().toISOString(), updatedAtMs: Date.now() };
      tx.objectStore('records').put({ ...rec, data });
      tx.objectStore('outbox').put({ ...ob, opId, baseRev: remoteRev, rev: data.rev, status: 'pending', conflict: null, lastError: '' });
    }
    await done;
  }

  /** Keep the cloud version: replace the local record and drop the queued local edit. */
  async resolveKeepCloud(k) {
    const tx = this.db.transaction(['outbox', 'records'], 'readwrite');
    const done = txDone(tx);
    const ob = await req(tx.objectStore('outbox').get(k));
    if (ob && ob.conflict) {
      const remote = ob.conflict.remote;
      if (remote) tx.objectStore('records').put({ key: k, ns: this.ns, col: ob.col, id: ob.docId, data: remote });
      tx.objectStore('outbox').delete(k);
    }
    await done;
  }

  // ------------------------------------------------------------ meta

  async getMeta(name, fallback = null) {
    const tx = this.db.transaction('meta', 'readonly');
    const r = await req(tx.objectStore('meta').get(`${this.ns}|${name}`));
    return r ? r.value : fallback;
  }

  async setMeta(name, value) {
    const tx = this.db.transaction('meta', 'readwrite');
    const done = txDone(tx);
    tx.objectStore('meta').put({ key: `${this.ns}|${name}`, value });
    await done;
  }

  // ------------------------------------------------------------ namespace helpers

  async countRecords() {
    const tx = this.db.transaction('records', 'readonly');
    return req(tx.objectStore('records').index('ns').count(this.ns));
  }

  /**
   * Copy every record of another namespace (e.g. guest_local) into this one and queue it for sync.
   * Existing ids in this namespace are kept unless the incoming copy is newer.
   */
  async adoptNamespace(fromNs) {
    const tx = this.db.transaction('records', 'readonly');
    const rows = await req(tx.objectStore('records').index('ns').getAll(fromNs));
    let copied = 0;
    for (const r of rows) {
      const mine = await this.get(r.col, r.id);
      if (mine && (mine.updatedAt || '') >= (r.data.updatedAt || '')) continue;
      const { rev, lastOpId, ...rest } = r.data;
      await this.writeBatch([{ col: r.col, data: { ...rest, rev: mine?.rev || 0 } }]);
      copied++;
    }
    return copied;
  }

  /** Delete this namespace's local copy. Refuses while anything is still waiting to sync. */
  async clearLocal({ force = false } = {}) {
    const counts = await this.outboxCounts();
    if (counts.total > 0 && !force) {
      const e = new Error('unsynced_items');
      e.code = 'unsynced_items';
      throw e;
    }
    const tx = this.db.transaction(['records', 'outbox', 'meta'], 'readwrite');
    const done = txDone(tx);
    for (const store of ['records', 'outbox']) {
      const keys = await req(tx.objectStore(store).index('ns').getAllKeys(this.ns));
      for (const k of keys) tx.objectStore(store).delete(k);
    }
    const metaKeys = await req(tx.objectStore('meta').getAllKeys());
    for (const k of metaKeys) if (String(k).startsWith(`${this.ns}|`)) tx.objectStore('meta').delete(k);
    await done;
  }
}

export { key as recordKey };
