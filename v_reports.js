import { t } from './i18n.js';
import { cashbookReport, reconciliation, pendingPayables, combinedOutflow, expenseTotals, PAYMENT_MODES, isActive } from './ledger.js';
import { toPaise } from './money.js';
import { todayISO, sortBy, inRange } from './util.js';
import { toCSV } from './backup.js';
import { esc, options, table, modal, askReason, download, kpi, $ } from './components.js';
import { inr, pageHead, tabs, bindTabs, rangeBar, bindRange, getRange, modeLabel, catLabel } from './common.js';
import { chart } from './charts.js';
import { tablePDF } from './receipt.js';
import { act, render } from './app.js';

const plain = (p) => (p / 100).toFixed(2);

export async function renderReports(S, root) {
  const tb = tabs(S, 'rep', [
    { id: 'cash', label: 'cashbook' },
    { id: 'recon', label: 'reconciliation' },
    { id: 'payables', label: 'pending_payables' },
    { id: 'outflow', label: 'combined_outflow' },
    { id: 'exports', label: 'exports' },
  ]);
  root.innerHTML = `${pageHead(t('nav_reports'))}${tb.html}<div id="rBody"></div>`;
  bindTabs(S, root, render);
  const body = $('#rBody', root);
  ({ cash, recon, payables, outflow, exports: exportsTab })[tb.current](S, body, root);
}

function data(S) {
  return { cashbook: S.data.cashbook, expenses: S.data.factory };
}

async function cashForm(S, type) {
  const titles = { opening: 'set_opening_balance', income: 'add_other_income', transfer: 'add_transfer', count: 'record_cash_count' };
  const hints = { opening: 'opening_hint', income: 'income_hint', transfer: 'transfer_hint', count: 'count_hint' };
  await modal({
    title: t(titles[type]),
    body: `<p class="muted small">${esc(t(hints[type]))}</p><div class="form-grid">
      <label class="field"><span>${esc(t('amount'))} (₹) *</span><input name="amount" inputmode="decimal" required autocomplete="off"></label>
      <label class="field"><span>${esc(t('date'))} *</span><input type="date" name="date" value="${todayISO()}" required></label>
      ${type === 'income' ? `<label class="field"><span>${esc(t('payment_mode'))}</span><select name="mode">${options(PAYMENT_MODES, 'Cash', { labelFn: modeLabel })}</select></label>` : ''}
      ${type === 'transfer' ? `<label class="field"><span>${esc(t('direction'))}</span><select name="direction"><option value="bank_to_cash">${esc(t('bank_to_cash'))}</option><option value="cash_to_bank">${esc(t('cash_to_bank'))}</option></select></label>` : ''}
      <label class="field span-2"><span>${esc(t('description'))}</span><input name="description" maxlength="120"></label></div>
      <input type="hidden" name="id" value="${crypto.randomUUID ? crypto.randomUUID() : Date.now()}">`,
    onSubmit: (v) => {
      const amountPaise = toPaise(v.amount);
      if (!Number.isInteger(amountPaise) || amountPaise < 0) throw new Error('amount_invalid');
      return act(() => S.repo.addCashEntry({ id: v.id, type, amountPaise, date: v.date, mode: v.mode, direction: v.direction, description: v.description }), t('saved'));
    },
  });
}

function cash(S, body, root) {
  const r = getRange(S, 'cash', 'month');
  const from = r.from || '0000-01-01';
  const to = r.to || todayISO();
  const rep = cashbookReport(data(S), { from, to });
  const entries = sortBy(S.data.cashbook.filter((c) => !c.deleted && inRange(c.date, from, to)), 'date').reverse();
  body.innerHTML = `
    <div class="card filters">${rangeBar(S, 'cash', 'month')}
      <div class="row gap wrap">
        <button class="btn btn-sm" data-cash="opening">${esc(t('set_opening_balance'))}</button>
        <button class="btn btn-sm" data-cash="income">＋ ${esc(t('add_other_income'))}</button>
        <button class="btn btn-sm" data-cash="transfer">⇄ ${esc(t('add_transfer'))}</button>
        <button class="btn btn-sm" data-cash="count">🧮 ${esc(t('record_cash_count'))}</button>
        <button class="btn btn-sm" id="cashPdf">⬇ PDF</button><button class="btn btn-sm" id="cashCsv">⬇ CSV</button>
      </div></div>
    <section class="kpis">
      ${kpi(t('opening_cash'), inr(rep.openingPaise), from)}
      ${kpi(t('other_cash_income'), inr(rep.otherIncomePaise + rep.transfersInPaise), rep.transfersInPaise ? `${t('incl_bank_withdrawals')}: ${inr(rep.transfersInPaise)}` : '')}
      ${kpi(t('cash_worker_payments'), inr(rep.cashWorkerPaymentsPaise))}
      ${kpi(t('cash_factory_expenses'), inr(rep.cashFactoryExpensesPaise + rep.transfersOutPaise), rep.transfersOutPaise ? `${t('incl_bank_deposits')}: ${inr(rep.transfersOutPaise)}` : '')}
      ${kpi(t('closing_cash'), inr(rep.closingPaise), to, rep.closingPaise < 0 ? 'bad' : 'good')}
    </section>
    ${rep.resetInsideRange ? `<p class="notice">${esc(t('opening_reset_note'))}</p>` : ''}
    ${rep.counts.length ? `<div class="card"><h2>${esc(t('physical_counts'))}</h2>${table([t('date'), { label: t('counted'), num: true }, { label: t('expected'), num: true }, { label: t('difference'), num: true }], rep.counts.map((c) => [esc(c.date), inr(c.countedPaise), inr(c.expectedPaise), `<strong class="${c.differencePaise ? 'neg' : 'pos'}">${inr(c.differencePaise)}</strong>`]))}</div>` : ''}
    <div class="card"><h2>${esc(t('cash_ledger'))}</h2><p class="muted small">${esc(t('cash_only_note'))}</p>
      ${table([t('date'), t('details'), { label: t('cash_in'), num: true }, { label: t('cash_out'), num: true }, { label: t('balance'), num: true }], [
        [esc(from), `<em>${esc(t('opening_cash'))}</em>`, '', '', `<strong>${inr(rep.openingPaise)}</strong>`],
        ...rep.lines.map((l) => [esc(l.date), `${esc(t(`kind_${l.kind}`))} · ${esc(l.label)}`, l.inPaise ? inr(l.inPaise) : '', l.outPaise ? inr(l.outPaise) : '', inr(l.balancePaise)]),
      ])}</div>
    <div class="card"><h2>${esc(t('cashbook_entries'))}</h2>
      ${table([t('date'), t('type'), t('details'), { label: t('amount'), num: true }, ''], entries.map((c) => [
        esc(c.date), esc(t(`cb_${c.type}`)), `${esc(c.description || '')}${c.type === 'income' ? ` · ${esc(modeLabel(c.mode))}` : ''}${c.type === 'transfer' ? ` · ${esc(t(c.direction))}` : ''}`,
        isActive(c) ? inr(c.amountPaise) : `<s>${inr(c.amountPaise)}</s> <span class="pill bad">${esc(t('void'))}</span>`,
        isActive(c) ? `<button class="btn btn-sm btn-ghost-danger" data-cvoid="${c.id}">${esc(t('void'))}</button>` : '',
      ]), { empty: t('no_cash_entries') })}</div>`;
  bindRange(S, root, render);
  body.onclick = async (e) => {
    const b = e.target.closest('[data-cash]');
    if (b) return cashForm(S, b.dataset.cash);
    const v = e.target.closest('[data-cvoid]');
    if (v) {
      const reason = await askReason(t('void_entry'));
      if (reason) await act(() => S.repo.voidCashEntry(v.dataset.cvoid, reason), t('saved'));
    }
  };
  const lineRows = [[from, 'Opening cash', '', '', plain(rep.openingPaise)], ...rep.lines.map((l) => [l.date, `${l.kind}: ${l.label}`, l.inPaise ? plain(l.inPaise) : '', l.outPaise ? plain(l.outPaise) : '', plain(l.balancePaise)]), [to, 'Closing cash', '', '', plain(rep.closingPaise)]];
  $('#cashPdf', body).onclick = () => tablePDF({ title: 'Cashbook (physical cash)', subtitle: `${from} to ${to}`, headers: ['Date', 'Details', 'Cash in (Rs)', 'Cash out (Rs)', 'Balance (Rs)'], rows: lineRows, filename: `cashbook_${from}_${to}.pdf`, factoryName: S.data.settings.factoryName });
  $('#cashCsv', body).onclick = () => download(`cashbook_${from}_${to}.csv`, toCSV(lineRows.map((x) => ({ d: x[0], l: x[1], i: x[2], o: x[3], b: x[4] })), [{ key: 'd', label: 'Date' }, { key: 'l', label: 'Details' }, { key: 'i', label: 'Cash in (Rs)' }, { key: 'o', label: 'Cash out (Rs)' }, { key: 'b', label: 'Balance (Rs)' }]), 'text/csv');
}

function recon(S, body, root) {
  const r = getRange(S, 'recon', 'month');
  const rc = reconciliation(data(S), r);
  const cashRow = rc.rows.find((x) => x.mode === 'Cash');
  const digital = rc.rows.filter((x) => x.mode !== 'Cash');
  body.innerHTML = `
    <div class="card filters">${rangeBar(S, 'recon', 'month')}</div>
    <section class="grid-2">
      <div class="card recon cash"><h2>💵 ${esc(t('physical_cash'))}</h2>
        <div class="recon-line"><span>${esc(t('in'))}</span><strong>${inr(cashRow.inPaise)}</strong></div>
        <div class="recon-line"><span>${esc(t('out'))}</span><strong>${inr(cashRow.outPaise)}</strong></div>
        <div class="recon-line total"><span>${esc(t('net'))}</span><strong>${inr(cashRow.netPaise)}</strong></div>
      </div>
      <div class="card recon digital"><h2>🏦 ${esc(t('bank_upi_card'))}</h2>
        <div class="recon-line"><span>${esc(t('in'))}</span><strong>${inr(rc.digitalInPaise)}</strong></div>
        <div class="recon-line"><span>${esc(t('out'))}</span><strong>${inr(rc.digitalOutPaise)}</strong></div>
        <div class="recon-line total"><span>${esc(t('net'))}</span><strong>${inr(rc.digitalNetPaise)}</strong></div>
      </div>
    </section>
    <div class="card"><h2>${esc(t('by_payment_mode'))}</h2><p class="muted small">${esc(t('recon_note'))}</p>
      ${table([t('payment_mode'), { label: t('in'), num: true }, { label: t('out'), num: true }, { label: t('net'), num: true }], [cashRow, ...digital].map((x) => [`${x.physical ? '💵 ' : ''}${esc(modeLabel(x.mode))}`, inr(x.inPaise), inr(x.outPaise), `<strong>${inr(x.netPaise)}</strong>`]))}
      <div class="chart-box sm"><canvas id="reconChart"></canvas></div></div>`;
  bindRange(S, root, render);
  chart('reconChart', 'bar', rc.rows.map((x) => modeLabel(x.mode)), [{ label: t('in'), data: rc.rows.map((x) => x.inPaise / 100) }, { label: t('out'), data: rc.rows.map((x) => x.outPaise / 100) }]);
}

function payables(S, body) {
  const pp = pendingPayables(S.data.workers.filter((w) => !w.deleted), S.data);
  const rows = pp.rows.filter((r) => r.earnedPaise || r.netPaidPaise);
  const exp = expenseTotals(S.data.factory);
  body.innerHTML = `
    <p class="notice">${esc(t('accounting_basis_note'))}</p>
    <section class="kpis">
      ${kpi(t('pending_payables'), inr(pp.totalPayablePaise), t('liability'), pp.totalPayablePaise ? 'warn' : '')}
      ${kpi(t('advance_outstanding'), inr(pp.totalAdvanceOutstandingPaise), t('asset_recoverable'))}
      ${kpi(t('factory_cash_outflow_all'), inr(exp.totalPaise), t('cash_basis'))}
    </section>
    <div class="card"><div class="card-head"><h2>${esc(t('worker_payables'))}</h2><div><button class="btn btn-sm" id="payPdf">⬇ PDF</button><button class="btn btn-sm" id="payCsv2">⬇ CSV</button></div></div>
    ${table([t('worker'), { label: t('earned'), num: true }, { label: t('paid'), num: true }, { label: t('payable'), num: true }, { label: t('advance_outstanding'), num: true }], rows.map((r) => [`${esc(r.worker.code)} · ${esc(r.worker.name)}`, inr(r.earnedPaise), inr(r.netPaidPaise), inr(r.payablePaise), inr(r.advanceOutstandingPaise)]), { empty: t('no_earnings_yet') })}</div>`;
  const plainRows = rows.map((r) => [r.worker.code, r.worker.name, plain(r.earnedPaise), plain(r.netPaidPaise), plain(r.payablePaise), plain(r.advanceOutstandingPaise)]);
  const head = ['Worker ID', 'Name', 'Earned (Rs)', 'Paid (Rs)', 'Payable (Rs)', 'Advance due (Rs)'];
  $('#payPdf', body).onclick = () => tablePDF({ title: 'Pending Worker Payables', subtitle: `As of ${todayISO()}`, headers: head, rows: [...plainRows, ['', 'TOTAL', plain(pp.totalEarnedPaise), plain(pp.totalPaidPaise), plain(pp.totalPayablePaise), plain(pp.totalAdvanceOutstandingPaise)]], filename: `payables_${todayISO()}.pdf`, factoryName: S.data.settings.factoryName });
  $('#payCsv2', body).onclick = () => download(`payables_${todayISO()}.csv`, toCSV(plainRows.map((x) => Object.fromEntries(head.map((h, i) => [h, x[i]]))), head.map((h) => ({ key: h, label: h }))), 'text/csv');
}

function outflow(S, body, root) {
  const r = getRange(S, 'outflow', 'year');
  const co = combinedOutflow(S.data.factory, S.data.personal, r);
  const fx = expenseTotals(S.data.factory, r);
  const px = expenseTotals(S.data.personal, r);
  body.innerHTML = `
    <div class="card filters">${rangeBar(S, 'outflow', 'year')}</div>
    <p class="notice">${esc(t('outflow_note'))}</p>
    <section class="kpis">${kpi(t('factory_expenses'), inr(co.factoryPaise))}${kpi(t('personal_expenses'), inr(co.personalPaise))}${kpi(t('total_outflow'), inr(co.totalPaise))}</section>
    <div class="card"><h2>${esc(t('monthly_comparison'))}</h2>${co.months.length ? '<div class="chart-box"><canvas id="ofChart"></canvas></div>' : ''}
      ${table([t('month'), { label: t('factory_expenses'), num: true }, { label: t('personal_expenses'), num: true }], co.months.map((m) => [esc(m.month), inr(m.factoryPaise), inr(m.personalPaise)]), { empty: t('no_records_period') })}</div>
    <section class="grid-2">
      <div class="card"><h2>${esc(t('factory_by_category'))}</h2>${table([t('category'), { label: t('amount'), num: true }], Object.entries(fx.byCategory).map(([k, v]) => [esc(catLabel(k)), inr(v)]), { empty: t('no_records_period') })}</div>
      <div class="card"><h2>${esc(t('personal_by_category'))}</h2>${table([t('category'), { label: t('amount'), num: true }], Object.entries(px.byCategory).map(([k, v]) => [esc(catLabel(k)), inr(v)]), { empty: t('no_records_period') })}</div>
    </section>`;
  bindRange(S, root, render);
  if (co.months.length) chart('ofChart', 'bar', co.months.map((m) => m.month), [{ label: t('factory_expenses'), data: co.months.map((m) => m.factoryPaise / 100) }, { label: t('personal_expenses'), data: co.months.map((m) => m.personalPaise / 100) }]);
}

function exportsTab(S, body) {
  const d = S.data;
  const sets = {
    workers: [d.workers, [{ key: 'code', label: 'Worker ID' }, { key: 'name', label: 'Name' }, { key: 'mobile', label: 'Mobile' }, { key: 'department', label: 'Department' }, { key: 'joiningDate', label: 'Joining date' }, { label: 'Rates', value: (w) => (w.rates || []).map((r) => `${r.category}=${(r.ratePaise / 100).toFixed(2)}/${r.unit}`).join('; ') }, { label: 'Active', value: (w) => (w.active === false ? 'No' : 'Yes') }, { key: 'notes', label: 'Notes' }]],
    attendance: [d.attendance, [{ key: 'date', label: 'Date' }, { key: 'workerName', label: 'Worker' }, { key: 'department', label: 'Department' }, { key: 'status', label: 'Status' }, { key: 'updatedBy', label: 'Edited by' }, { key: 'updatedAt', label: 'Edited at' }]],
    production: [d.production, [{ key: 'date', label: 'Date' }, { key: 'workerCode', label: 'Worker ID' }, { key: 'workerName', label: 'Worker' }, { key: 'category', label: 'Category' }, { key: 'qty', label: 'Qty' }, { key: 'unit', label: 'Unit' }, { label: 'Rate (Rs)', value: (e) => plain(e.appliedRatePaise) }, { label: 'Total (Rs)', value: (e) => plain(e.totalPaise) }, { key: 'batchRef', label: 'Batch' }, { key: 'status', label: 'Status' }]],
    payments: [d.payments, [{ key: 'receiptNo', label: 'Receipt' }, { key: 'date', label: 'Date' }, { key: 'workerName', label: 'Worker' }, { key: 'type', label: 'Type' }, { label: 'Amount (Rs)', value: (p) => plain(p.amountPaise) }, { key: 'mode', label: 'Mode' }, { key: 'status', label: 'Status' }, { key: 'reversalReason', label: 'Reversal reason' }]],
    factory_expenses: [d.factory, [{ key: 'date', label: 'Date' }, { key: 'category', label: 'Category' }, { label: 'Amount (Rs)', value: (e) => plain(e.amountPaise) }, { key: 'mode', label: 'Mode' }, { key: 'vendor', label: 'Vendor/Worker' }, { key: 'linkedPaymentId', label: 'Linked payment' }, { key: 'status', label: 'Status' }, { key: 'notes', label: 'Notes' }]],
    personal_expenses: [d.personal, [{ key: 'date', label: 'Date' }, { key: 'time', label: 'Time' }, { key: 'category', label: 'Category' }, { key: 'subcategory', label: 'Subcategory' }, { label: 'Amount (Rs)', value: (e) => plain(e.amountPaise) }, { key: 'mode', label: 'Mode' }, { key: 'vendor', label: 'Merchant' }, { label: 'Tags', value: (e) => (e.tags || []).join(' ') }, { key: 'status', label: 'Status' }]],
    cashbook: [d.cashbook, [{ key: 'date', label: 'Date' }, { key: 'type', label: 'Type' }, { key: 'direction', label: 'Direction' }, { key: 'mode', label: 'Mode' }, { label: 'Amount (Rs)', value: (c) => plain(c.amountPaise) }, { key: 'description', label: 'Description' }, { key: 'status', label: 'Status' }]],
  };
  body.innerHTML = `<div class="card"><h2>${esc(t('csv_exports'))}</h2><p class="muted small">${esc(t('csv_note'))}</p>
    <div class="quick-grid">${Object.keys(sets).map((k) => `<button class="qa" data-csv="${k}">⬇<span>${esc(t(`csv_${k}`))} (${sets[k][0].length})</span></button>`).join('')}</div></div>
    <div class="card"><h2>${esc(t('full_backup'))}</h2><p class="muted small">${esc(t('backup_where'))}</p><a class="btn" href="#/settings">${esc(t('go_to_backup'))}</a></div>`;
  body.onclick = (e) => {
    const b = e.target.closest('[data-csv]');
    if (!b) return;
    const [rows, cols] = sets[b.dataset.csv];
    download(`${b.dataset.csv}_${todayISO()}.csv`, toCSV(sortBy(rows, 'date'), cols), 'text/csv');
  };
}
