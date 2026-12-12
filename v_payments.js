import { t } from './i18n.js';
import { workerSummary, pendingPayables, receiptData, PAYMENT_MODES, isActive } from './ledger.js';
import { toPaise, formatINR } from './money.js';
import { todayISO, uuidv4, sortBy, inRange } from './util.js';
import { toCSV } from './backup.js';
import { esc, options, table, emptyState, modal, askReason, download, toast, kpi, $ } from './components.js';
import { inr, pageHead, rangeBar, bindRange, getRange, workerOptions, modeLabel, deptLabel } from './common.js';
import { chart } from './charts.js';
import { receiptCanvas, receiptAction } from './receipt.js';
import { act, render } from './app.js';

export async function renderPayments(S, root) {
  const ui = (S.ui.pay ||= { workerId: '', txnId: uuidv4() });
  if (!ui.txnId) ui.txnId = uuidv4();
  const d = S.data;
  const pp = pendingPayables(d.workers.filter((w) => !w.deleted), d);
  root.innerHTML = `
    ${pageHead(t('nav_payments'))}
    <div class="card filters"><label class="field inline grow"><span>${esc(t('worker'))}</span><select id="payWorker"><option value="">${esc(t('all_workers_overview'))}</option>${workerOptions(S, ui.workerId, { includeInactive: true, blank: false })}</select></label></div>
    <div id="payBody"></div>`;
  $('#payWorker', root).onchange = (e) => { ui.workerId = e.target.value; ui.txnId = uuidv4(); render(); };
  const body = $('#payBody', root);
  if (!d.workers.length) {
    body.innerHTML = `<div class="card">${emptyState('💸', t('no_workers_title'), t('pay_need_workers'), `<a class="btn btn-primary" href="#/workers">${esc(t('add_worker'))}</a>`)}</div>`;
    return;
  }
  if (!ui.workerId) return overviewAll(S, body, root, pp);
  return workerAccount(S, body, root);
}

function overviewAll(S, body, root, pp) {
  const rows = pp.rows.filter((r) => r.earnedPaise || r.netPaidPaise).sort((a, b) => b.remainingPaise - a.remainingPaise);
  body.innerHTML = `
    <section class="kpis">
      ${kpi(t('total_earned'), inr(pp.totalEarnedPaise))}
      ${kpi(t('total_paid'), inr(pp.totalPaidPaise))}
      ${kpi(t('pending_payables'), inr(pp.totalPayablePaise), t('liability_note'), pp.totalPayablePaise ? 'warn' : '')}
      ${kpi(t('advance_outstanding'), inr(pp.totalAdvanceOutstandingPaise), t('advance_outstanding_note'))}
    </section>
    <div class="card"><h2>${esc(t('worker_balances'))}</h2>
      ${table([t('worker'), { label: t('earned'), num: true }, { label: t('payments'), num: true }, { label: t('advances'), num: true }, { label: t('remaining'), num: true }, ''], rows.map((r) => [
        `${esc(r.worker.code)} · ${esc(r.worker.name)}`, inr(r.earnedPaise), inr(r.regularPaise), inr(r.advancesPaise),
        `<strong class="${r.remainingPaise < 0 ? 'neg' : ''}">${inr(r.remainingPaise)}</strong>`,
        `<button class="btn btn-sm btn-primary" data-open="${r.worker.id}">${esc(t('pay'))}</button>`,
      ]), { empty: t('no_earnings_yet') })}
      ${rows.length ? '<div class="chart-box"><canvas id="payChart"></canvas></div>' : ''}
    </div>
    ${historyCard(S, null)}`;
  body.onclick = (e) => {
    const o = e.target.closest('[data-open]');
    if (o) { S.ui.pay.workerId = o.dataset.open; S.ui.pay.txnId = uuidv4(); render(); return; }
    historyClick(S, e);
  };
  bindRange(S, root, render);
  bindHistoryCsv(S, body);
  if (rows.length) chart('payChart', 'bar', rows.map((r) => r.worker.name), [
    { label: t('payments'), data: rows.map((r) => r.regularPaise / 100) },
    { label: t('advances'), data: rows.map((r) => r.advancesPaise / 100) },
    { label: t('remaining'), data: rows.map((r) => r.remainingPaise / 100) },
  ], { stacked: false });
}

function workerAccount(S, body, root) {
  const ui = S.ui.pay;
  const w = S.data.workers.find((x) => x.id === ui.workerId);
  if (!w) { ui.workerId = ''; return render(); }
  const s = workerSummary(w.id, S.data);
  body.innerHTML = `
    <div class="card acct">
      <div class="acct-head"><div><h2>${esc(w.name)}</h2><p class="muted small">${esc(w.code)} · ${esc(deptLabel(w.department || '-'))}${w.mobile ? ` · ${esc(w.mobile)}` : ''}</p></div>
        ${s.lastPaymentDate ? `<span class="muted small">${esc(t('last_paid'))}: ${esc(s.lastPaymentDate)}</span>` : ''}</div>
      <section class="kpis tight">
        ${kpi(t('total_work_earnings'), inr(s.earnedPaise))}
        ${kpi(t('previous_payments'), inr(s.regularPaise))}
        ${kpi(t('advance_payments'), inr(s.advancesPaise))}
        ${kpi(t('remaining_payable'), inr(s.remainingPaise), s.remainingPaise < 0 ? t('advance_ahead_note') : '', s.remainingPaise > 0 ? 'warn' : s.remainingPaise < 0 ? 'info' : 'good')}
      </section>
    </div>
    <form class="card" id="payForm" novalidate>
      <h2>${esc(t('record_payment'))}</h2>
      <div class="seg wide" role="radiogroup" aria-label="${esc(t('type'))}">
        <label class="seg-opt"><input type="radio" name="kind" value="full" ${s.payablePaise > 0 ? 'checked' : 'disabled'}><span>${esc(t('full_payment'))}</span></label>
        <label class="seg-opt"><input type="radio" name="kind" value="partial" ${s.payablePaise > 0 ? '' : 'checked'}><span>${esc(t('partial_payment'))}</span></label>
        <label class="seg-opt"><input type="radio" name="kind" value="advance"><span>${esc(t('advance'))}</span></label>
      </div>
      <div class="form-grid">
        <label class="field"><span>${esc(t('current_payment'))} (₹) *</span><input name="amount" inputmode="decimal" required autocomplete="off" value="${s.payablePaise > 0 ? (s.payablePaise / 100).toFixed(2) : ''}"></label>
        <label class="field"><span>${esc(t('payment_mode'))} *</span><select name="mode">${options(PAYMENT_MODES, 'Cash', { labelFn: modeLabel })}</select></label>
        <label class="field"><span>${esc(t('date'))} *</span><input type="date" name="date" value="${todayISO()}" max="${todayISO()}"></label>
        <div class="field total-box"><span>${esc(t('remaining_after'))}</span><strong id="remAfter"></strong></div>
        <label class="field"><span>${esc(t('period_from'))}</span><input type="date" name="periodFrom"></label>
        <label class="field"><span>${esc(t('period_to'))}</span><input type="date" name="periodTo" value="${todayISO()}"></label>
        <label class="field span-2"><span>${esc(t('notes'))}</span><input name="notes" maxlength="200"></label>
      </div>
      <p class="muted small">${esc(t('linked_expense_note'))}</p>
      <div class="row gap end"><button class="btn btn-primary" type="submit">${esc(t('save_payment'))}</button></div>
    </form>
    ${historyCard(S, w.id)}`;
  const form = $('#payForm', body);
  const F = form.elements;
  const upd = () => {
    const a = toPaise(F.amount.value);
    $('#remAfter', body).textContent = Number.isFinite(a) ? formatINR(s.remainingPaise - a) : '—';
  };
  upd();
  F.amount.oninput = upd;
  form.addEventListener('change', (e) => {
    if (e.target.name === 'kind') {
      if (e.target.value === 'full') F.amount.value = (s.payablePaise / 100).toFixed(2);
      if (e.target.value !== 'full' && F.amount.value === (s.payablePaise / 100).toFixed(2)) F.amount.value = '';
      upd();
    }
  });
  let busy = false;
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (busy) return;
    const amountPaise = toPaise(F.amount.value);
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) { F.amount.focus(); return toast(t('err_amount_invalid'), 'error'); }
    const kind = form.querySelector('[name=kind]:checked')?.value || 'partial';
    if (kind !== 'advance' && amountPaise > s.payablePaise && s.payablePaise >= 0) {
      const ok = await modal({ title: t('overpay_title'), body: `<p>${esc(t('overpay_text').replace('{amt}', formatINR(amountPaise - Math.max(0, s.payablePaise))))}</p>`, submitLabel: t('confirm') });
      if (!ok) return;
    }
    busy = true;
    try {
      const res = await act(() => S.repo.recordPayment({ txnId: ui.txnId, workerId: w.id, type: kind === 'advance' ? 'advance' : 'payment', amountPaise, mode: F.mode.value, date: F.date.value, periodFrom: F.periodFrom.value, periodTo: F.periodTo.value, notes: F.notes.value }));
      ui.txnId = uuidv4();
      toast(res.duplicate ? t('payment_already_saved') : t('payment_saved'), res.duplicate ? 'info' : 'success');
      if (!res.duplicate) openReceipt(S, res.payment.id);
    } catch { /* toast shown */ } finally { busy = false; }
  };
  body.onclick = (e) => historyClick(S, e);
  bindRange(S, root, render);
  bindHistoryCsv(S, body);
}

function historyRows(S, workerId) {
  const r = getRange(S, 'payh', 'all');
  return sortBy(S.data.payments.filter((p) => !p.deleted && (!workerId || p.workerId === workerId) && inRange(p.date, r.from, r.to)), 'date', 'createdAt').reverse();
}

function historyCard(S, workerId) {
  const list = historyRows(S, workerId);
  return `<div class="card"><div class="card-head"><h2>${esc(t('payment_history'))}</h2><div class="filters">${rangeBar(S, 'payh', 'all')}<button class="btn btn-sm" id="payCsv">⬇ CSV</button></div></div>
    ${table([t('receipt_no'), t('date'), t('worker'), t('type'), { label: t('amount'), num: true }, t('payment_mode'), t('status'), ''], list.map((p) => [
      `<code>${esc(p.receiptNo)}</code>`,
      esc(p.date),
      esc(p.workerName),
      esc(p.type === 'advance' ? t('advance') : t('payment')),
      isActive(p) ? `<strong>${inr(p.amountPaise)}</strong>` : `<s>${inr(p.amountPaise)}</s>`,
      esc(modeLabel(p.mode)),
      isActive(p) ? `<span class="pill good">${esc(t('active'))}</span>${p.lastEditReason ? ` <span class="pill" title="${esc(p.lastEditReason)}">${esc(t('edited'))}</span>` : ''}` : `<span class="pill bad" title="${esc(p.reversalReason || '')}">${esc(t('reversed'))}</span>`,
      `<div class="row-actions"><button class="btn btn-sm" data-rcpt="${p.id}">🧾 ${esc(t('receipt'))}</button>${isActive(p) ? `<button class="btn btn-sm" data-pyedit="${p.id}">${esc(t('edit'))}</button><button class="btn btn-sm btn-ghost-danger" data-pyrev="${p.id}">${esc(t('reverse'))}</button>` : ''}</div>`,
    ]), { empty: t('no_payments_yet') })}</div>`;
}

function bindHistoryCsv(S, body) {
  const b = $('#payCsv', body);
  if (!b) return;
  b.onclick = () => download('payments.csv', toCSV(historyRows(S, S.ui.pay.workerId), [
    { key: 'receiptNo', label: 'Receipt No' }, { key: 'date', label: 'Date' }, { key: 'workerCode', label: 'Worker ID' }, { key: 'workerName', label: 'Worker' },
    { key: 'type', label: 'Type' }, { label: 'Amount (Rs)', value: (p) => (p.amountPaise / 100).toFixed(2) }, { key: 'mode', label: 'Mode' },
    { key: 'status', label: 'Status' }, { key: 'reversalReason', label: 'Reversal reason' }, { key: 'notes', label: 'Notes' }, { key: 'txnId', label: 'Txn ID' },
  ]), 'text/csv');
}

async function historyClick(S, e) {
  const rc = e.target.closest('[data-rcpt]');
  if (rc) return openReceipt(S, rc.dataset.rcpt);
  const rv = e.target.closest('[data-pyrev]');
  if (rv) {
    const p = S.data.payments.find((x) => x.id === rv.dataset.pyrev);
    const reason = await askReason(t('reverse_payment'), t('reverse_hint').replace('{amt}', formatINR(p.amountPaise)).replace('{name}', p.workerName));
    if (reason) await act(() => S.repo.reversePayment(p.id, reason), t('payment_reversed'));
    return;
  }
  const ed = e.target.closest('[data-pyedit]');
  if (ed) {
    const p = S.data.payments.find((x) => x.id === ed.dataset.pyedit);
    await modal({
      title: `${t('edit_payment')} · ${p.receiptNo}`,
      body: `<p class="notice">${esc(t('edit_payment_note'))}</p><div class="form-grid">
        <label class="field"><span>${esc(t('amount'))} (₹)</span><input name="amount" inputmode="decimal" value="${(p.amountPaise / 100).toFixed(2)}"></label>
        <label class="field"><span>${esc(t('payment_mode'))}</span><select name="mode">${options(PAYMENT_MODES, p.mode, { labelFn: modeLabel })}</select></label>
        <label class="field"><span>${esc(t('date'))}</span><input type="date" name="date" value="${p.date}"></label>
        <label class="field"><span>${esc(t('type'))}</span><select name="type">${options(['payment', 'advance'], p.type, { labelFn: (x) => t(x) })}</select></label>
        <label class="field span-2"><span>${esc(t('notes'))}</span><input name="notes" value="${esc(p.notes || '')}"></label>
        <label class="field span-2"><span>${esc(t('reason'))} *</span><textarea name="reason" rows="2" required></textarea></label></div>`,
      onSubmit: (v) => act(() => S.repo.editPayment(p.id, { amountPaise: toPaise(v.amount), mode: v.mode, date: v.date, type: v.type, notes: v.notes }, v.reason), t('saved')),
    });
  }
}

export async function openReceipt(S, paymentId) {
  const p = S.data.payments.find((x) => x.id === paymentId);
  if (!p) return;
  const data = receiptData(p, { workers: S.data.workers, production: S.data.production, payments: S.data.payments, settings: { ...S.data.settings, factoryName: S.data.settings.factoryName || t('my_factory') } });
  const w = S.data.workers.find((x) => x.id === p.workerId);
  const preview = receiptCanvas(data).toDataURL('image/png');
  await modal({
    title: `${t('receipt')} ${data.receiptNo}`,
    wide: true,
    noFooter: true,
    body: `<img class="receipt-preview" src="${preview}" alt="${esc(t('receipt'))} ${esc(data.receiptNo)}">
      <div class="receipt-actions">
        <button type="button" class="btn btn-primary" data-ra="pdf">⬇ PDF</button>
        <button type="button" class="btn" data-ra="png">⬇ PNG</button>
        <button type="button" class="btn" data-ra="jpg">⬇ JPG</button>
        <button type="button" class="btn" data-ra="print">🖨 ${esc(t('print'))}</button>
        <button type="button" class="btn btn-wa" data-ra="whatsapp">WhatsApp</button>
        <button type="button" class="btn" data-ra="share">↗ ${esc(t('share'))}</button>
      </div>
      <p class="muted small">${esc(t('receipt_readonly_note'))}</p>`,
    onOpen: (wrap) => wrap.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-ra]')?.dataset.ra;
      if (!a) return;
      try { await receiptAction(a, data, w?.mobile); } catch (err) { toast(`${t('err_generic')}: ${err.message}`, 'error'); }
    }),
  });
}
