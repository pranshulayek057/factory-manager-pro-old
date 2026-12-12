// Domain operations. Each operation validates, then writes every affected record plus an audit
// entry in ONE atomic IndexedDB batch (which also queues them for cloud sync).

import * as L from './ledger.js';
import { uuidv4, todayISO } from './util.js';

const COL = {
  workers: 'workers',
  attendance: 'attendance',
  production: 'production',
  payments: 'payments',
  factory: 'expenses_factory',
  personal: 'expenses_personal',
  cashbook: 'cashbook',
  audit: 'audit_logs',
  settings: 'settings',
  photos: 'photos',
};
export { COL };

export const DEFAULT_SETTINGS = {
  id: 'config',
  factoryName: '',
  factoryAddress: '',
  factoryPhone: '',
  logo: '',
  departments: [...L.DEFAULT_DEPARTMENTS],
  categories: ['Shirt stitching', 'Trouser stitching', 'Kurta stitching', 'Pressing', 'Cutting', 'Packing', 'Finishing', 'Embroidery', 'Washing'],
  units: [...L.DEFAULT_UNITS],
  attendanceStatuses: [...L.DEFAULT_ATT_STATUSES],
  factoryExpenseCategories: [...L.FACTORY_EXPENSE_CATEGORIES],
  personalExpenseCategories: [...L.PERSONAL_EXPENSE_CATEGORIES],
};

export class Repo {
  constructor(store) {
    this.store = store;
  }

  audit(entity, entityId, action, { before = null, after = null, reason = '' } = {}) {
    return {
      col: COL.audit,
      mode: 'create',
      data: {
        id: uuidv4(),
        at: new Date().toISOString(),
        entity,
        entityId,
        action,
        before: slim(before),
        after: slim(after),
        reason,
        by: this.store.userLabel || this.store.ns,
        device: this.store.deviceId,
      },
    };
  }

  async loadAll() {
    const s = this.store;
    const [workers, attendance, production, payments, factory, personal, cashbook, settingsList] = await Promise.all([
      s.getAll(COL.workers), s.getAll(COL.attendance), s.getAll(COL.production), s.getAll(COL.payments),
      s.getAll(COL.factory), s.getAll(COL.personal), s.getAll(COL.cashbook), s.getAll(COL.settings),
    ]);
    const settings = { ...DEFAULT_SETTINGS, ...(settingsList.find((x) => x.id === 'config') || {}) };
    return { workers, attendance, production, payments, factory, personal, cashbook, settings };
  }

  async auditLog(limit = 200) {
    const all = await this.store.getAll(COL.audit);
    return all.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit);
  }

  // -------------------------------------------------------------- settings

  async saveSettings(patch) {
    const cur = (await this.store.get(COL.settings, 'config')) || { ...DEFAULT_SETTINGS };
    const next = { ...DEFAULT_SETTINGS, ...cur, ...patch, id: 'config' };
    await this.store.writeBatch([{ col: COL.settings, data: next }, this.audit('settings', 'config', 'update', { before: cur, after: next })]);
    return next;
  }

  // -------------------------------------------------------------- workers

  async saveWorker(input) {
    if (!input.name || !String(input.name).trim()) throw new Error('name_required');
    const existing = input.id ? await this.store.get(COL.workers, input.id) : null;
    const all = await this.store.getAll(COL.workers);
    const rates = (input.rates || []).filter((r) => r.category).map((r) => {
      const ratePaise = Number(r.ratePaise);
      if (!Number.isInteger(ratePaise) || ratePaise < 0) throw new Error('rate_invalid');
      return { category: r.category, ratePaise, unit: r.unit || 'pieces' };
    });
    const w = {
      ...(existing || {}),
      id: existing?.id || uuidv4(),
      code: existing?.code || input.code || L.nextWorkerCode(all),
      name: String(input.name).trim(),
      mobile: input.mobile || '',
      address: input.address || '',
      joiningDate: input.joiningDate || todayISO(),
      department: input.department || '',
      categories: rates.map((r) => r.category),
      rates,
      active: input.active !== false,
      notes: input.notes || '',
    };
    if (all.some((x) => x.id !== w.id && x.code === w.code)) throw new Error('code_duplicate');
    const ops = [{ col: COL.workers, data: w, mode: existing ? 'upsert' : 'create' }];
    const rateChanged = existing && JSON.stringify(existing.rates || []) !== JSON.stringify(rates);
    ops.push(this.audit('worker', w.id, existing ? (rateChanged ? 'rate_change' : 'update') : 'create', { before: existing, after: w }));
    await this.store.writeBatch(ops);
    return w;
  }

  // -------------------------------------------------------------- attendance

  /** Mark attendance for several workers on one date in one atomic batch. */
  async markAttendance(dateISO, entries, { reason = '' } = {}) {
    const ops = [];
    for (const { workerId, status, note = '' } of entries) {
      if (!status) continue;
      const id = L.attendanceId(dateISO, workerId);
      const cur = await this.store.get(COL.attendance, id);
      if (cur && cur.status === status && (cur.note || '') === note && !cur.deleted) continue;
      const w = await this.store.get(COL.workers, workerId);
      const next = { ...(cur || {}), id, date: dateISO, workerId, workerName: w?.name || '', department: w?.department || '', status, note, deleted: false };
      ops.push({ col: COL.attendance, data: next });
      if (cur) ops.push(this.audit('attendance', id, 'update', { before: cur, after: next, reason }));
    }
    if (ops.length) await this.store.writeBatch(ops);
    return ops.filter((o) => o.col === COL.attendance).length;
  }

  // -------------------------------------------------------------- production

  async addProduction(input) {
    const worker = await this.store.get(COL.workers, input.workerId);
    const entry = L.buildProductionEntry(input, worker);
    await this.store.writeBatch([{ col: COL.production, data: entry, mode: 'create' }, this.audit('production', entry.id, 'create', { after: entry })]);
    return entry;
  }

  /** Explicit edit mode: needs a reason, keeps the old version in the audit log. */
  async editProduction(id, changes, reason) {
    if (!reason || !String(reason).trim()) throw new Error('reason_required');
    const cur = await this.store.get(COL.production, id);
    if (!cur) throw new Error('not_found');
    const next = L.editProductionEntry(cur, changes);
    await this.store.writeBatch([{ col: COL.production, data: next }, this.audit('production', id, 'edit', { before: cur, after: next, reason })]);
    return next;
  }

  async voidProduction(id, reason) {
    if (!reason || !String(reason).trim()) throw new Error('reason_required');
    const cur = await this.store.get(COL.production, id);
    if (!cur) throw new Error('not_found');
    const next = { ...cur, status: 'void', voidReason: reason };
    await this.store.writeBatch([{ col: COL.production, data: next }, this.audit('production', id, 'void', { before: cur, after: next, reason })]);
    return next;
  }

  // -------------------------------------------------------------- payments (+ linked expense)

  /**
   * Record a payment and its linked factory expense atomically.
   * input.txnId should be generated when the form opens: a double tap or a retry then reuses it
   * and the second write is refused as a duplicate instead of creating a second payment.
   */
  async recordPayment(input) {
    const worker = await this.store.get(COL.workers, input.workerId);
    const { payment, expense } = L.buildPayment(input, worker);
    try {
      await this.store.writeBatch([
        { col: COL.payments, data: payment, mode: 'create' },
        { col: COL.factory, data: expense, mode: 'create' },
        this.audit('payment', payment.id, 'create', { after: payment }),
      ]);
    } catch (e) {
      if (e.code === 'duplicate_id') {
        const existing = await this.store.get(COL.payments, payment.id);
        return { payment: existing, expense: await this.store.get(COL.factory, expense.id), duplicate: true };
      }
      throw e;
    }
    return { payment, expense, duplicate: false };
  }

  async reversePayment(id, reason) {
    const cur = await this.store.get(COL.payments, id);
    if (!cur) throw new Error('not_found');
    const curExp = await this.store.get(COL.factory, L.linkedExpenseId(cur.txnId));
    const { payment, expense } = L.reversePayment(cur, reason, curExp);
    await this.store.writeBatch([
      { col: COL.payments, data: payment },
      { col: COL.factory, data: expense },
      this.audit('payment', id, 'reverse', { before: cur, after: payment, reason }),
    ]);
    return { payment, expense };
  }

  async editPayment(id, changes, reason) {
    const cur = await this.store.get(COL.payments, id);
    if (!cur) throw new Error('not_found');
    const curExp = await this.store.get(COL.factory, L.linkedExpenseId(cur.txnId));
    const { payment, expense } = L.editPayment(cur, changes, reason, curExp);
    await this.store.writeBatch([
      { col: COL.payments, data: payment },
      { col: COL.factory, data: expense },
      this.audit('payment', id, 'edit', { before: cur, after: payment, reason }),
    ]);
    return { payment, expense };
  }

  // -------------------------------------------------------------- expenses

  async addExpense(kind, input, photoDataUrl = '') {
    const col = kind === 'personal' ? COL.personal : COL.factory;
    const amountPaise = Number(input.amountPaise);
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new Error('amount_invalid');
    if (!L.PAYMENT_MODES.includes(input.mode)) throw new Error('mode_invalid');
    if (!input.category) throw new Error('category_required');
    if (kind !== 'personal' && input.category === L.LABOUR_CATEGORY) throw new Error('use_payment_ledger');
    const e = {
      id: input.id || uuidv4(),
      category: input.category,
      subcategory: input.subcategory || '',
      amountPaise,
      mode: input.mode,
      date: input.date || todayISO(),
      time: input.time || '',
      vendor: input.vendor || '',
      tags: (input.tags || []).filter(Boolean),
      notes: input.notes || '',
      hasPhoto: !!photoDataUrl,
      status: 'active',
    };
    const ops = [{ col, data: e, mode: 'create' }, this.audit(kind === 'personal' ? 'personal_expense' : 'factory_expense', e.id, 'create', { after: e })];
    if (photoDataUrl) ops.push({ col: COL.photos, data: { id: e.id, dataUrl: photoDataUrl } });
    try {
      await this.store.writeBatch(ops);
    } catch (err) {
      if (err.code === 'duplicate_id') return { ...err.existing, duplicate: true };
      throw err;
    }
    return e;
  }

  async voidExpense(kind, id, reason) {
    if (!reason || !String(reason).trim()) throw new Error('reason_required');
    const col = kind === 'personal' ? COL.personal : COL.factory;
    const cur = await this.store.get(col, id);
    if (!cur) throw new Error('not_found');
    if (cur.linkedPaymentId) throw new Error('use_payment_ledger');
    const next = { ...cur, status: 'void', voidReason: reason };
    await this.store.writeBatch([{ col, data: next }, this.audit(kind === 'personal' ? 'personal_expense' : 'factory_expense', id, 'void', { before: cur, after: next, reason })]);
    return next;
  }

  async photo(id) {
    return (await this.store.get(COL.photos, id))?.dataUrl || '';
  }

  // -------------------------------------------------------------- cashbook

  async addCashEntry(input) {
    const amountPaise = Number(input.amountPaise);
    if (!Number.isInteger(amountPaise) || amountPaise < 0) throw new Error('amount_invalid');
    if (!['opening', 'income', 'transfer', 'count'].includes(input.type)) throw new Error('type_invalid');
    if (input.type === 'transfer' && !['bank_to_cash', 'cash_to_bank'].includes(input.direction)) throw new Error('direction_invalid');
    const c = {
      id: input.id || uuidv4(),
      type: input.type,
      direction: input.direction || '',
      mode: input.type === 'income' ? input.mode || 'Cash' : 'Cash',
      amountPaise,
      date: input.date || todayISO(),
      description: input.description || '',
      status: 'active',
    };
    await this.store.writeBatch([{ col: COL.cashbook, data: c, mode: 'create' }, this.audit('cashbook', c.id, 'create', { after: c })]);
    return c;
  }

  async voidCashEntry(id, reason) {
    if (!reason || !String(reason).trim()) throw new Error('reason_required');
    const cur = await this.store.get(COL.cashbook, id);
    if (!cur) throw new Error('not_found');
    const next = { ...cur, status: 'void', voidReason: reason };
    await this.store.writeBatch([{ col: COL.cashbook, data: next }, this.audit('cashbook', id, 'void', { before: cur, after: next, reason })]);
    return next;
  }
}

/** Keep audit entries small: drop big fields such as photos and logos. */
function slim(o) {
  if (!o) return null;
  const c = { ...o };
  for (const k of ['logo', 'dataUrl']) if (c[k]) c[k] = '[omitted]';
  return c;
}
