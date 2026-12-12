// Pure accounting and analytics logic. Every function takes plain arrays and returns new
// objects, never mutating its inputs, so it can be unit tested in Node and reused by the UI.

import { lineTotalPaise, sumPaise } from './money.js';
import { uuidv4, todayISO, inRange, addDays, groupBy, sortBy, monthKey } from './util.js';

export const LABOUR_CATEGORY = 'Labour / Worker Payment';
export const PAYMENT_MODES = ['Cash', 'UPI', 'Debit Card', 'Credit Card', 'Bank Transfer', 'Other'];
export const DEFAULT_DEPARTMENTS = ['Pressing', 'Stitching', 'Cutting', 'Packing', 'Finishing', 'Embroidery', 'Washing', 'Other'];
export const DEFAULT_UNITS = ['pieces', 'presses', 'meters', 'bundles', 'dozens', 'kg'];
export const DEFAULT_ATT_STATUSES = ['Present', 'Absent', 'Half Day', 'Leave', 'Weekly Off'];
export const FACTORY_EXPENSE_CATEGORIES = ['Electricity', 'Rent', 'Transport', 'Raw Materials', 'Food', 'Maintenance', LABOUR_CATEGORY, 'Other'];
export const PERSONAL_EXPENSE_CATEGORIES = ['Food', 'Household', 'Travel', 'Health', 'Education', 'Shopping', 'Bills', 'Entertainment', 'Other'];

/** A record counts towards totals only if it is not soft-deleted and not reversed. */
export function isActive(r) {
  return !!r && !r.deleted && r.status !== 'reversed' && r.status !== 'void';
}

// ---------------------------------------------------------------- workers & rates

export function nextWorkerCode(workers) {
  let max = 0;
  for (const w of workers) {
    const m = /^WRK-(\d+)$/.exec(w.code || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `WRK-${String(max + 1).padStart(3, '0')}`;
}

/** The worker's current default rate (paise) for a work category, or null. */
export function currentRate(worker, category) {
  const r = (worker?.rates || []).find((x) => x.category === category);
  return r ? { ratePaise: r.ratePaise, unit: r.unit || 'pieces' } : null;
}

/**
 * Build a production entry. The applied rate is copied (snapshotted) into the entry, so a later
 * change to the worker's rate card can never change this entry's earnings.
 */
export function buildProductionEntry(input, worker) {
  const qty = Number(input.qty);
  if (!worker) throw new Error('worker_required');
  if (!input.category) throw new Error('category_required');
  if (!Number.isFinite(qty) || qty <= 0) throw new Error('qty_invalid');
  const def = currentRate(worker, input.category);
  const ratePaise = input.ratePaise != null && input.ratePaise !== '' ? Number(input.ratePaise) : def?.ratePaise;
  if (!Number.isInteger(ratePaise) || ratePaise < 0) throw new Error('rate_invalid');
  const totalPaise = lineTotalPaise(qty, ratePaise);
  return {
    id: input.id || uuidv4(),
    workerId: worker.id,
    workerName: worker.name,
    workerCode: worker.code,
    date: input.date || todayISO(),
    department: input.department || worker.department || '',
    category: input.category,
    description: input.description || '',
    qty,
    unit: input.unit || def?.unit || 'pieces',
    appliedRatePaise: ratePaise,
    totalPaise,
    batchRef: input.batchRef || '',
    notes: input.notes || '',
    status: 'active',
  };
}

/** Recompute a production entry after an explicit edit. Rate stays the snapshotted one unless the edit sets it. */
export function editProductionEntry(entry, changes) {
  const next = { ...entry, ...changes };
  next.qty = Number(next.qty);
  if (!Number.isFinite(next.qty) || next.qty <= 0) throw new Error('qty_invalid');
  if (!Number.isInteger(next.appliedRatePaise) || next.appliedRatePaise < 0) throw new Error('rate_invalid');
  next.totalPaise = lineTotalPaise(next.qty, next.appliedRatePaise);
  return next;
}

// ---------------------------------------------------------------- payments + linked expense

export function linkedExpenseId(txnId) {
  return `lnk_${txnId}`;
}

/** RCP-YYYYMMDD-XXXX, derived only from the payment itself so it is the same on every device. */
export function receiptNumber(payment) {
  const d = String(payment.date || '').replace(/-/g, '');
  const tail = String(payment.txnId || payment.id).replace(/[^0-9a-f]/gi, '').slice(-4).toUpperCase().padStart(4, '0');
  return `RCP-${d}-${tail}`;
}

function linkedExpenseFrom(payment, base = {}) {
  return {
    ...base,
    id: linkedExpenseId(payment.txnId),
    category: LABOUR_CATEGORY,
    subcategory: payment.type === 'advance' ? 'Advance' : 'Payment',
    amountPaise: payment.amountPaise,
    mode: payment.mode,
    date: payment.date,
    workerId: payment.workerId,
    workerName: payment.workerName,
    linkedPaymentId: payment.txnId,
    vendor: payment.workerName,
    notes: payment.notes || '',
    status: payment.status === 'reversed' ? 'reversed' : 'active',
    reversalReason: payment.reversalReason || '',
    system: true,
  };
}

/**
 * Create a worker payment (or advance) and its single linked factory expense.
 * Both share the txnId; the expense id is derived from it, so writing the pair twice
 * (a retry, a double tap, a re-sync) can only ever produce one expense.
 */
export function buildPayment(input, worker) {
  if (!worker) throw new Error('worker_required');
  const amountPaise = Number(input.amountPaise);
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new Error('amount_invalid');
  if (!PAYMENT_MODES.includes(input.mode)) throw new Error('mode_invalid');
  const txnId = input.txnId || uuidv4();
  const payment = {
    id: txnId,
    txnId,
    workerId: worker.id,
    workerName: worker.name,
    workerCode: worker.code,
    department: worker.department || '',
    type: input.type === 'advance' ? 'advance' : 'payment',
    amountPaise,
    mode: input.mode,
    date: input.date || todayISO(),
    periodFrom: input.periodFrom || '',
    periodTo: input.periodTo || '',
    notes: input.notes || '',
    status: 'active',
  };
  payment.receiptNo = receiptNumber(payment);
  return { payment, expense: linkedExpenseFrom(payment) };
}

/** Reverse a payment (never deleted). The linked expense is reversed with it. */
export function reversePayment(payment, reason, existingExpense) {
  if (!reason || !String(reason).trim()) throw new Error('reason_required');
  if (payment.status === 'reversed') return { payment, expense: existingExpense || linkedExpenseFrom(payment) };
  const p = { ...payment, status: 'reversed', reversalReason: String(reason).trim(), reversedAt: new Date().toISOString() };
  return { payment: p, expense: linkedExpenseFrom(p, existingExpense) };
}

/** Edit amount / mode / date / notes of a payment. The linked expense follows. */
export function editPayment(payment, changes, reason, existingExpense) {
  if (!reason || !String(reason).trim()) throw new Error('reason_required');
  if (payment.status === 'reversed') throw new Error('payment_reversed');
  const p = { ...payment };
  if (changes.amountPaise != null) {
    const a = Number(changes.amountPaise);
    if (!Number.isInteger(a) || a <= 0) throw new Error('amount_invalid');
    p.amountPaise = a;
  }
  if (changes.mode != null) {
    if (!PAYMENT_MODES.includes(changes.mode)) throw new Error('mode_invalid');
    p.mode = changes.mode;
  }
  if (changes.date) p.date = changes.date;
  if (changes.notes != null) p.notes = changes.notes;
  if (changes.type) p.type = changes.type === 'advance' ? 'advance' : 'payment';
  p.lastEditReason = String(reason).trim();
  // Receipt number stays stable after edits; it identifies the transaction, not the amount.
  return { payment: p, expense: linkedExpenseFrom(p, existingExpense) };
}

/** Earnings / paid / advance / remaining for one worker, optionally only up to a date. */
export function workerSummary(workerId, { production = [], payments = [] }, { asOf, excludePaymentId } = {}) {
  const prod = production.filter((e) => e.workerId === workerId && isActive(e) && (!asOf || e.date <= asOf));
  const pays = payments.filter((p) => p.workerId === workerId && isActive(p) && (!asOf || p.date <= asOf) && p.id !== excludePaymentId);
  const earnedPaise = sumPaise(prod, (e) => e.totalPaise);
  const regularPaise = sumPaise(pays.filter((p) => p.type !== 'advance'), (p) => p.amountPaise);
  const advancesPaise = sumPaise(pays.filter((p) => p.type === 'advance'), (p) => p.amountPaise);
  const netPaidPaise = regularPaise + advancesPaise;
  const remainingPaise = earnedPaise - netPaidPaise;
  const qtyByUnit = {};
  for (const e of prod) qtyByUnit[e.unit] = (qtyByUnit[e.unit] || 0) + e.qty;
  const lastPayment = sortBy(pays, 'date', 'createdAt').pop() || null;
  return {
    workerId,
    earnedPaise,
    regularPaise,
    advancesPaise,
    netPaidPaise,
    remainingPaise,
    payablePaise: Math.max(0, remainingPaise),
    advanceOutstandingPaise: Math.max(0, -remainingPaise),
    entries: prod.length,
    qtyByUnit,
    lastPaymentDate: lastPayment?.date || '',
  };
}

/** Accrual-side liability: what is still owed to workers. Kept apart from cash-basis expenses. */
export function pendingPayables(workers, data) {
  const rows = workers.map((w) => ({ worker: w, ...workerSummary(w.id, data) }));
  return {
    rows,
    totalPayablePaise: sumPaise(rows, (r) => r.payablePaise),
    totalAdvanceOutstandingPaise: sumPaise(rows, (r) => r.advanceOutstandingPaise),
    totalEarnedPaise: sumPaise(rows, (r) => r.earnedPaise),
    totalPaidPaise: sumPaise(rows, (r) => r.netPaidPaise),
  };
}

/** Everything a receipt shows, computed from the ledger as it stood for that payment. */
export function receiptData(payment, { workers = [], production = [], payments = [], settings = {} }) {
  const worker = workers.find((w) => w.id === payment.workerId) || {};
  const ordered = sortBy(payments.filter((p) => p.workerId === payment.workerId && isActive(p)), 'date', 'createdAt', 'id');
  const idx = ordered.findIndex((p) => p.id === payment.id);
  const before = idx >= 0 ? ordered.slice(0, idx) : ordered.filter((p) => p.date < payment.date);
  const earnedPaise = sumPaise(production.filter((e) => e.workerId === payment.workerId && isActive(e) && e.date <= payment.date), (e) => e.totalPaise);
  const previousPaise = sumPaise(before, (p) => p.amountPaise);
  const currentPaise = payment.status === 'reversed' ? 0 : payment.amountPaise;
  const lastBefore = before[before.length - 1];
  const firstProd = sortBy(production.filter((e) => e.workerId === payment.workerId && isActive(e)), 'date')[0];
  const periodFrom = payment.periodFrom || (lastBefore ? addDays(lastBefore.date, 1) : firstProd?.date || payment.date);
  const periodTo = payment.periodTo || payment.date;
  return {
    receiptNo: payment.receiptNo || receiptNumber(payment),
    factoryName: settings.factoryName || 'My Factory',
    factoryAddress: settings.factoryAddress || '',
    factoryPhone: settings.factoryPhone || '',
    logo: settings.logo || '',
    workerName: payment.workerName || worker.name || '',
    workerCode: payment.workerCode || worker.code || '',
    department: payment.department || worker.department || '',
    paymentDate: payment.date,
    type: payment.type,
    periodFrom: periodFrom > periodTo ? periodTo : periodFrom,
    periodTo,
    totalEarningsPaise: earnedPaise,
    previousPaymentsPaise: previousPaise,
    currentPaymentPaise: currentPaise,
    remainingPaise: earnedPaise - previousPaise - currentPaise,
    mode: payment.mode,
    notes: payment.notes || '',
    status: payment.status,
    reversalReason: payment.reversalReason || '',
    txnId: payment.txnId,
  };
}

// ---------------------------------------------------------------- expenses

export function expenseTotals(expenses, { from, to } = {}) {
  const rows = expenses.filter((e) => isActive(e) && inRange(e.date, from, to));
  const byCategory = {};
  const byMode = {};
  const byDay = {};
  const byMonth = {};
  for (const e of rows) {
    byCategory[e.category] = (byCategory[e.category] || 0) + e.amountPaise;
    byMode[e.mode] = (byMode[e.mode] || 0) + e.amountPaise;
    byDay[e.date] = (byDay[e.date] || 0) + e.amountPaise;
    const mk = monthKey(e.date);
    byMonth[mk] = (byMonth[mk] || 0) + e.amountPaise;
  }
  return { count: rows.length, totalPaise: sumPaise(rows, (e) => e.amountPaise), byCategory, byMode, byDay, byMonth, rows };
}

export function weeklyTotals(expenses, { from, to } = {}, weekStartFn) {
  const out = {};
  for (const e of expenses) {
    if (!isActive(e) || !inRange(e.date, from, to)) continue;
    const k = weekStartFn(e.date);
    out[k] = (out[k] || 0) + e.amountPaise;
  }
  return out;
}

/** Factory vs personal outflow, side by side, without ever mixing the two ledgers. */
export function combinedOutflow(factory, personal, range = {}) {
  const f = expenseTotals(factory, range);
  const p = expenseTotals(personal, range);
  const months = [...new Set([...Object.keys(f.byMonth), ...Object.keys(p.byMonth)])].sort();
  return {
    factoryPaise: f.totalPaise,
    personalPaise: p.totalPaise,
    totalPaise: f.totalPaise + p.totalPaise,
    months: months.map((m) => ({ month: m, factoryPaise: f.byMonth[m] || 0, personalPaise: p.byMonth[m] || 0 })),
  };
}

// ---------------------------------------------------------------- cashbook

/**
 * Cash movements only (mode === 'Cash'). Digital modes never touch physical cash.
 * Cashbook entry types: opening (sets balance on a date), income (other income, any mode),
 * transfer (direction bank_to_cash | cash_to_bank), count (physical cash count, informational).
 */
export function cashMovements({ cashbook = [], expenses = [] }) {
  const moves = [];
  for (const c of cashbook) {
    if (!isActive(c)) continue;
    if (c.type === 'income' && c.mode === 'Cash') moves.push({ date: c.date, inPaise: c.amountPaise, outPaise: 0, kind: 'income', label: c.description || 'Other income', ref: c.id });
    if (c.type === 'transfer') {
      if (c.direction === 'bank_to_cash') moves.push({ date: c.date, inPaise: c.amountPaise, outPaise: 0, kind: 'transfer_in', label: c.description || 'Bank → Cash', ref: c.id });
      if (c.direction === 'cash_to_bank') moves.push({ date: c.date, inPaise: 0, outPaise: c.amountPaise, kind: 'transfer_out', label: c.description || 'Cash → Bank', ref: c.id });
    }
  }
  for (const e of expenses) {
    if (!isActive(e) || e.mode !== 'Cash') continue;
    const isLabour = e.category === LABOUR_CATEGORY;
    moves.push({ date: e.date, inPaise: 0, outPaise: e.amountPaise, kind: isLabour ? 'worker_payment' : 'factory_expense', label: isLabour ? `${e.workerName || ''} (${e.subcategory || 'Payment'})` : `${e.category}${e.vendor ? ' · ' + e.vendor : ''}`, ref: e.id });
  }
  return sortBy(moves, 'date', 'kind');
}

/** Physical cash balance at the START of a date. */
export function cashBalanceAt(dateISO, data) {
  const openings = sortBy((data.cashbook || []).filter((c) => isActive(c) && c.type === 'opening' && c.date <= dateISO), 'date', 'updatedAt');
  const base = openings[openings.length - 1];
  const fromDate = base ? base.date : '';
  let bal = base ? base.amountPaise : 0;
  for (const m of cashMovements(data)) {
    if (m.date >= fromDate && m.date < dateISO) bal += m.inPaise - m.outPaise;
  }
  return bal;
}

export function cashbookReport(data, { from, to }) {
  const openingPaise = cashBalanceAt(from, data);
  const moves = cashMovements(data).filter((m) => inRange(m.date, from, to));
  const openingsInRange = (data.cashbook || []).filter((c) => isActive(c) && c.type === 'opening' && c.date > from && c.date <= to);
  const sum = (kind) => sumPaise(moves.filter((m) => m.kind === kind), (m) => m.inPaise + m.outPaise);
  const otherIncomePaise = sum('income');
  const transfersInPaise = sum('transfer_in');
  const transfersOutPaise = sum('transfer_out');
  const cashWorkerPaymentsPaise = sum('worker_payment');
  const cashFactoryExpensesPaise = sum('factory_expense');
  const closingPaise = cashBalanceAt(addDays(to, 1), data);
  let running = openingPaise;
  const lines = moves.map((m) => {
    running += m.inPaise - m.outPaise;
    return { ...m, balancePaise: running };
  });
  const counts = (data.cashbook || [])
    .filter((c) => isActive(c) && c.type === 'count' && inRange(c.date, from, to))
    .map((c) => {
      const expected = cashBalanceAt(addDays(c.date, 1), data);
      return { date: c.date, countedPaise: c.amountPaise, expectedPaise: expected, differencePaise: c.amountPaise - expected, id: c.id };
    });
  return {
    from,
    to,
    openingPaise,
    otherIncomePaise,
    transfersInPaise,
    transfersOutPaise,
    cashWorkerPaymentsPaise,
    cashFactoryExpensesPaise,
    closingPaise,
    // When an opening entry sits inside the range it resets the balance, so the simple sum differs.
    resetInsideRange: openingsInRange.length > 0,
    lines,
    counts,
  };
}

/** Side-by-side Cash vs digital modes. Digital rows never affect the physical cash balance. */
export function reconciliation(data, { from, to }) {
  const modes = {};
  const ensure = (m) => (modes[m] ||= { mode: m, inPaise: 0, outPaise: 0 });
  for (const m of PAYMENT_MODES) ensure(m);
  for (const c of data.cashbook || []) {
    if (!isActive(c) || !inRange(c.date, from, to)) continue;
    if (c.type === 'income') ensure(c.mode || 'Cash').inPaise += c.amountPaise;
    if (c.type === 'transfer') {
      const bank = ensure('Bank Transfer');
      const cash = ensure('Cash');
      if (c.direction === 'bank_to_cash') { cash.inPaise += c.amountPaise; bank.outPaise += c.amountPaise; }
      if (c.direction === 'cash_to_bank') { cash.outPaise += c.amountPaise; bank.inPaise += c.amountPaise; }
    }
  }
  for (const e of data.expenses || []) {
    if (!isActive(e) || !inRange(e.date, from, to)) continue;
    ensure(e.mode || 'Other').outPaise += e.amountPaise;
  }
  const rows = Object.values(modes).map((r) => ({ ...r, netPaise: r.inPaise - r.outPaise, physical: r.mode === 'Cash' }));
  const cash = rows.find((r) => r.mode === 'Cash');
  const digital = rows.filter((r) => r.mode !== 'Cash');
  return {
    rows,
    cashNetPaise: cash.netPaise,
    digitalInPaise: sumPaise(digital, (r) => r.inPaise),
    digitalOutPaise: sumPaise(digital, (r) => r.outPaise),
    digitalNetPaise: sumPaise(digital, (r) => r.netPaise),
  };
}

// ---------------------------------------------------------------- attendance

export function attendanceId(dateISO, workerId) {
  return `${dateISO}_${workerId}`;
}

export function attendanceSummary(attendance, { from, to, workerId, department, workers = [] } = {}) {
  const wById = new Map(workers.map((w) => [w.id, w]));
  const rows = attendance.filter((a) => isActive(a) && inRange(a.date, from, to) && (!workerId || a.workerId === workerId) && (!department || (wById.get(a.workerId)?.department || a.department) === department));
  const byStatus = {};
  const byWorker = {};
  const byDepartment = {};
  for (const a of rows) {
    byStatus[a.status] = (byStatus[a.status] || 0) + 1;
    const w = (byWorker[a.workerId] ||= { workerId: a.workerId, counts: {}, days: 0 });
    w.counts[a.status] = (w.counts[a.status] || 0) + 1;
    w.days += 1;
    const dep = wById.get(a.workerId)?.department || a.department || 'Other';
    const d = (byDepartment[dep] ||= {});
    d[a.status] = (d[a.status] || 0) + 1;
  }
  // Present-day equivalent: Half Day counts as 0.5.
  for (const w of Object.values(byWorker)) w.presentEquivalent = (w.counts.Present || 0) + 0.5 * (w.counts['Half Day'] || 0);
  return { rows, byStatus, byWorker, byDepartment };
}

// ---------------------------------------------------------------- production analytics

export function productionStats(production, { from, to } = {}) {
  const rows = production.filter((e) => isActive(e) && inRange(e.date, from, to));
  const qtyByUnit = {};
  const byWorker = {};
  const byCategory = {};
  const byDay = {};
  const byMonth = {};
  for (const e of rows) {
    qtyByUnit[e.unit] = (qtyByUnit[e.unit] || 0) + e.qty;
    const w = (byWorker[e.workerId] ||= { workerId: e.workerId, workerName: e.workerName, qtyByUnit: {}, totalPaise: 0, entries: 0 });
    w.qtyByUnit[e.unit] = (w.qtyByUnit[e.unit] || 0) + e.qty;
    w.totalPaise += e.totalPaise;
    w.entries += 1;
    const ck = `${e.category}|${e.unit}`;
    const c = (byCategory[ck] ||= { category: e.category, unit: e.unit, qty: 0, totalPaise: 0, entries: 0 });
    c.qty += e.qty;
    c.totalPaise += e.totalPaise;
    c.entries += 1;
    byDay[e.date] = (byDay[e.date] || 0) + e.qty;
    const mk = monthKey(e.date);
    byMonth[mk] = (byMonth[mk] || 0) + e.qty;
  }
  return { rows, totalQty: rows.reduce((s, e) => s + e.qty, 0), qtyByUnit, byWorker, byCategory, byDay, byMonth, totalEarningsPaise: sumPaise(rows, (e) => e.totalPaise) };
}

/** Rate benchmarks: weighted average = Σ total / Σ qty, per category+unit and per worker. */
export function rateStats(production, { from, to } = {}) {
  const rows = production.filter((e) => isActive(e) && inRange(e.date, from, to));
  const agg = (keyFn) => {
    const m = {};
    for (const e of rows) {
      const k = keyFn(e);
      const a = (m[k] ||= { key: k, category: e.category, unit: e.unit, workerId: e.workerId, workerName: e.workerName, qty: 0, totalPaise: 0, minRatePaise: Infinity, maxRatePaise: -Infinity, entries: 0 });
      a.qty += e.qty;
      a.totalPaise += e.totalPaise;
      a.minRatePaise = Math.min(a.minRatePaise, e.appliedRatePaise);
      a.maxRatePaise = Math.max(a.maxRatePaise, e.appliedRatePaise);
      a.entries += 1;
    }
    return Object.values(m).map((a) => ({ ...a, weightedAvgRatePaise: a.qty ? Math.round(a.totalPaise / a.qty) : 0 }));
  };
  return {
    byCategory: agg((e) => `${e.category}|${e.unit}`),
    byWorkerCategory: agg((e) => `${e.workerId}|${e.category}|${e.unit}`),
  };
}

// ---------------------------------------------------------------- overview

export function overview(data, today = todayISO()) {
  const { workers = [], attendance = [], production = [], payments = [], factory = [], personal = [] } = data;
  const month = today.slice(0, 7);
  const monthFrom = `${month}-01`;
  const active = workers.filter((w) => isActive(w) && w.active !== false);
  const todayAtt = attendance.filter((a) => isActive(a) && a.date === today);
  const att = groupBy(todayAtt, (a) => a.status);
  const prodAll = productionStats(production);
  const prodToday = productionStats(production, { from: today, to: today });
  const prodMonth = productionStats(production, { from: monthFrom, to: today });
  const pay = pendingPayables(workers, { production, payments });
  const fToday = expenseTotals(factory, { from: today, to: today });
  const fMonth = expenseTotals(factory, { from: monthFrom, to: today });
  const pToday = expenseTotals(personal, { from: today, to: today });
  const pMonth = expenseTotals(personal, { from: monthFrom, to: today });
  const split = { Cash: 0, UPI: 0, Card: 0, Bank: 0, Other: 0 };
  for (const [mode, v] of Object.entries(fMonth.byMode)) {
    if (mode === 'Cash') split.Cash += v;
    else if (mode === 'UPI') split.UPI += v;
    else if (mode === 'Debit Card' || mode === 'Credit Card') split.Card += v;
    else if (mode === 'Bank Transfer') split.Bank += v;
    else split.Other += v;
  }
  return {
    activeWorkers: active.length,
    presentToday: (att.get('Present') || []).length,
    halfDayToday: (att.get('Half Day') || []).length,
    absentToday: (att.get('Absent') || []).length,
    unmarkedToday: Math.max(0, active.length - todayAtt.filter((a) => active.some((w) => w.id === a.workerId)).length),
    totalQty: prodAll.totalQty,
    qtyByUnit: prodAll.qtyByUnit,
    todayQty: prodToday.totalQty,
    monthQty: prodMonth.totalQty,
    totalEarningsPaise: pay.totalEarnedPaise,
    totalPaidPaise: pay.totalPaidPaise,
    outstandingPaise: pay.totalPayablePaise,
    advanceOutstandingPaise: pay.totalAdvanceOutstandingPaise,
    factoryTodayPaise: fToday.totalPaise,
    factoryMonthPaise: fMonth.totalPaise,
    personalTodayPaise: pToday.totalPaise,
    personalMonthPaise: pMonth.totalPaise,
    modeSplitMonth: split,
  };
}
