// JSON backup (export + merge/restore) and CSV export helpers.

import { SYNCED_COLLECTIONS, LOCAL_ONLY_COLLECTIONS } from './db.js';

export const BACKUP_FORMAT = 'factory-manager-pro-backup';
export const BACKUP_VERSION = 1;

export async function exportBackup(store, { includePhotos = true } = {}) {
  const collections = {};
  for (const col of SYNCED_COLLECTIONS) collections[col] = await store.getAll(col, { includeDeleted: true });
  if (includePhotos) for (const col of LOCAL_ONLY_COLLECTIONS) collections[col] = await store.getAll(col, { includeDeleted: true });
  const counts = Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, v.length]));
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), account: store.ns, counts, collections };
}

export function validateBackup(obj) {
  if (!obj || obj.format !== BACKUP_FORMAT) throw new Error('backup_format_invalid');
  if (!obj.collections || typeof obj.collections !== 'object') throw new Error('backup_format_invalid');
  if (obj.version > BACKUP_VERSION) throw new Error('backup_version_newer');
  for (const [col, rows] of Object.entries(obj.collections)) {
    if (![...SYNCED_COLLECTIONS, ...LOCAL_ONLY_COLLECTIONS].includes(col)) throw new Error(`backup_unknown_collection:${col}`);
    if (!Array.isArray(rows)) throw new Error('backup_format_invalid');
    for (const r of rows) if (!r || typeof r.id !== 'string' || !r.id) throw new Error('backup_record_invalid');
  }
  return true;
}

/**
 * Merge a backup into the current account. Nothing is deleted. For each record the newer copy
 * (by updatedAt) wins; identical ids are never duplicated. Restored records are queued for sync.
 */
export async function mergeRestore(store, obj) {
  validateBackup(obj);
  const res = { added: 0, updated: 0, skipped: 0 };
  for (const [col, rows] of Object.entries(obj.collections)) {
    const batch = [];
    for (const r of rows) {
      const cur = await store.get(col, r.id);
      if (cur && (cur.updatedAt || '') >= (r.updatedAt || '')) { res.skipped++; continue; }
      const { rev, lastOpId, deviceId, ...rest } = r;
      batch.push({ col, data: rest, baseRevHint: cur ? 0 : rev || 0 });
      if (cur) res.updated++; else res.added++;
      if (batch.length >= 200) { await store.writeBatch(batch.splice(0)); }
    }
    if (batch.length) await store.writeBatch(batch);
  }
  return res;
}

function csvCell(v) {
  if (v == null) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  // Stop spreadsheet formula injection from user-typed text.
  if (/^[=+@\t\r]/.test(s) || /^-[^\d.]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** columns: [{ key, label, value?: (row) => any }] */
export function toCSV(rows, columns) {
  const head = columns.map((c) => csvCell(c.label || c.key)).join(',');
  const body = rows.map((r) => columns.map((c) => csvCell(c.value ? c.value(r) : r[c.key])).join(','));
  return '﻿' + [head, ...body].join('\r\n');
}
