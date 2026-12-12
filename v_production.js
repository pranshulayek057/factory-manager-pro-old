import { t } from './i18n.js';
import { productionStats, rateStats, currentRate, isActive } from './ledger.js';
import { toPaise, lineTotalPaise, formatINR } from './money.js';
import { todayISO, inRange, sortBy } from './util.js';
import { toCSV } from './backup.js';
import { esc, options, table, emptyState, modal, askReason, download, toast, kpi, $ } from './components.js';
import { inr, qty, pageHead, tabs, bindTabs, rangeBar, bindRange, getRange, activeWorkers, workerOptions, catLabel, deptLabel, unitLabel } from './common.js';
import { chart } from './charts.js';
import { act, render } from './app.js';


export async function renderProduction(S, root) {
  const tb = tabs(S, 'prod', [{ id: 'entry', label: 'prod_entries' }, { id: 'qty', label: 'prod_qty_dashboard' }, { id: 'rate', label: 'rate_dashboard' }]);
  root.innerHTML = `${pageHead(t('nav_production'))}${tb.html}<div id="pBody"></div>`;
  bindTabs(S, root, render);
  const body = $('#pBody', root);
  if (tb.current === 'entry') return entry(S, body, root);
  if (tb.current === 'qty') return qtyDash(S, body, root);
  return rateDash(S, body, root);
}

function entry(S, body, root) {
  const st = S.data.settings;
  const ui = (S.ui.prodForm ||= { workerId: '', date: todayISO(), category: '' });
  const r = getRange(S, 'prod', 'month');
  const lf = (S.ui.prodList ||= { workerId: '' });
  const list = sortBy(S.data.production.filter((e) => !e.deleted && inRange(e.date, r.from, r.to) && (!lf.workerId || e.workerId === lf.workerId)), (e) => e.date, (e) => e.createdAt).reverse();
  const noWorkers = !activeWorkers(S).length;
  body.innerHTML = `
    ${noWorkers ? `<div class="card">${emptyState('🧵', t('no_workers_title'), t('prod_need_workers'), `<a class="btn btn-primary" href="#/workers">${esc(t('add_worker'))}</a>`)}</div>` : `
    <form class="card" id="prodForm" novalidate>
      <h2>${esc(t('add_production'))}</h2>
      <div class="form-grid">
        <label class="field"><span>${esc(t('worker'))} *</span><select name="workerId" required>${workerOptions(S, ui.workerId)}</select></label>
        <label class="field"><span>${esc(t('date'))} *</span><input type="date" name="date" value="${ui.date}" max="${todayISO()}" required></label>
        <label class="field"><span>${esc(t('work_category'))} *</span><select name="category" required></select></label>
        <label class="field"><span>${esc(t('department'))}</span><select name="department">${options(st.departments, '', { blank: true, labelFn: deptLabel })}</select></label>
        <label class="field"><span>${esc(t('quantity'))} *</span><input name="qty" type="text" inputmode="decimal" required autocomplete="off"></label>
        <label class="field"><span>${esc(t('unit'))}</span><select name="unit">${options(st.units, 'pieces', { labelFn: unitLabel })}</select></label>
        <label class="field"><span>${esc(t('rate_per_unit'))} (₹) *</span><input name="rate" type="text" inputmode="decimal" required autocomplete="off"></label>
        <div class="field total-box"><span>${esc(t('total'))}</span><strong id="pTotal">₹0.00</strong></div>
        <label class="field span-2"><span>${esc(t('work_description'))}</span><input name="description" maxlength="200"></label>
        <label class="field"><span>${esc(t('batch_ref'))}</span><input name="batchRef" maxlength="60"></label>
        <label class="field"><span>${esc(t('notes'))}</span><input name="notes" maxlength="200"></label>
      </div>
      <p class="muted small" id="rateHint"></p>
      <div class="row gap end"><button class="btn btn-primary" type="submit">${esc(t('save_entry'))}</button></div>
    </form>`}
    <div class="card">
      <div class="filters">${rangeBar(S, 'prod', 'month')}<select id="plWorker" aria-label="${esc(t('worker'))}"><option value="">${esc(t('all_workers'))}</option>${workerOptions(S, lf.workerId, { includeInactive: true, blank: false })}</select><button class="btn btn-sm" id="pCsv">⬇ CSV</button></div>
      ${table([t('date'), t('worker'), t('work_category'), { label: t('quantity'), num: true }, { label: t('rate'), num: true }, { label: t('total'), num: true }, t('batch_ref'), ''], list.map((e) => [
        esc(e.date),
        `${esc(e.workerName)}<div class="muted small">${esc(e.workerCode || '')}</div>`,
        `${esc(catLabel(e.category))}${e.description ? `<div class="muted small">${esc(e.description)}</div>` : ''}`,
        `${qty(e.qty)} ${esc(unitLabel(e.unit))}`,
        formatINR(e.appliedRatePaise),
        `${isActive(e) ? `<strong>${inr(e.totalPaise)}</strong>` : `<s>${inr(e.totalPaise)}</s> <span class="pill bad">${esc(t('void'))}</span>`}`,
        esc(e.batchRef || ''),
        isActive(e) ? `<div class="row-actions"><button class="btn btn-sm" data-pedit="${e.id}">${esc(t('edit'))}</button><button class="btn btn-sm btn-ghost-danger" data-pvoid="${e.id}">${esc(t('void'))}</button></div>` : `<span class="muted small">${esc(e.voidReason || '')}</span>`,
      ]), { empty: t('no_production_period') })}
    </div>`;
  bindRange(S, root, render);
  $('#plWorker', body).onchange = (e) => { lf.workerId = e.target.value; render(); };
  $('#pCsv', body).onclick = () => download(`production_${r.from || 'all'}_${r.to || ''}.csv`, toCSV(list, [
    { key: 'date', label: 'Date' }, { key: 'workerCode', label: 'Worker ID' }, { key: 'workerName', label: 'Worker' }, { key: 'department', label: 'Department' },
    { key: 'category', label: 'Category' }, { key: 'description', label: 'Description' }, { key: 'qty', label: 'Quantity' }, { key: 'unit', label: 'Unit' },
    { label: 'Rate (Rs)', value: (e) => (e.appliedRatePaise / 100).toFixed(2) }, { label: 'Total (Rs)', value: (e) => (e.totalPaise / 100).toFixed(2) },
    { key: 'batchRef', label: 'Batch' }, { key: 'status', label: 'Status' }, { key: 'notes', label: 'Notes' },
  ]), 'text/csv');
  body.onclick = async (e) => {
    const ed = e.target.closest('[data-pedit]');
    if (ed) return editEntry(S, S.data.production.find((x) => x.id === ed.dataset.pedit));
    const vd = e.target.closest('[data-pvoid]');
    if (vd) {
      const reason = await askReason(t('void_entry'), t('void_entry_hint'));
      if (reason) await act(() => S.repo.voidProduction(vd.dataset.pvoid, reason), t('saved'));
    }
  };
  const form = $('#prodForm', body);
  if (!form) return;
  const F = form.elements;
  const fillCats = () => {
    const w = S.data.workers.find((x) => x.id === F.workerId.value);
    const mine = (w?.rates || []).map((r) => r.category);
    const others = st.categories.filter((c) => !mine.includes(c));
    F.category.innerHTML = `<option value="">${esc(t('select'))}</option>` +
      (mine.length ? `<optgroup label="${esc(t('worker_rates'))}">${options(mine, ui.category, { labelFn: catLabel })}</optgroup>` : '') +
      `<optgroup label="${esc(t('other_categories'))}">${options(others, ui.category, { labelFn: catLabel })}</optgroup>`;
    if (w) F.department.value = w.department || '';
  };
  const fillRate = () => {
    const w = S.data.workers.find((x) => x.id === F.workerId.value);
    const cr = w && F.category.value ? currentRate(w, F.category.value) : null;
    if (cr) { F.rate.value = (cr.ratePaise / 100).toFixed(2); F.unit.value = cr.unit; }
    $('#rateHint', body).textContent = cr ? `${t('default_rate')}: ${formatINR(cr.ratePaise)}/${unitLabel(cr.unit)} · ${t('rate_editable_hint')}` : (F.category.value ? t('no_default_rate') : '');
    calc();
  };
  const calc = () => {
    const p = toPaise(F.rate.value);
    const q = Number(String(F.qty.value).replace(/,/g, ''));
    $('#pTotal', body).textContent = Number.isFinite(p) && q > 0 ? formatINR(lineTotalPaise(q, p)) : '₹0.00';
  };
  fillCats();
  if (ui.category) fillRate();
  F.workerId.onchange = () => { ui.workerId = F.workerId.value; fillCats(); fillRate(); };
  F.category.onchange = () => { ui.category = F.category.value; fillRate(); };
  F.qty.oninput = calc;
  F.rate.oninput = calc;
  F.date.onchange = () => { ui.date = F.date.value; };
  let busy = false;
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (busy) return;
    const q = Number(String(F.qty.value).replace(/,/g, ''));
    const ratePaise = toPaise(F.rate.value);
    if (!F.workerId.value || !F.category.value) return toast(t('fill_required'), 'error');
    if (!(q > 0)) { F.qty.focus(); return toast(t('err_qty_invalid'), 'error'); }
    if (!Number.isInteger(ratePaise) || ratePaise < 0) { F.rate.focus(); return toast(t('err_rate_invalid'), 'error'); }
    busy = true;
    try {
      await act(() => S.repo.addProduction({ workerId: F.workerId.value, date: F.date.value, category: F.category.value, department: F.department.value, qty: q, unit: F.unit.value, ratePaise, description: F.description.value, batchRef: F.batchRef.value, notes: F.notes.value }), t('entry_saved'));
      setTimeout(() => document.querySelector('#prodForm [name=qty]')?.focus(), 50);
    } catch { /* toast shown */ } finally { busy = false; }
  };
}

async function editEntry(S, e) {
  if (!e) return;
  await modal({
    title: `${t('edit_entry')} · ${e.workerName} · ${e.date}`,
    body: `<p class="notice">${esc(t('edit_mode_warning'))}</p>
      <div class="form-grid">
        <label class="field"><span>${esc(t('date'))}</span><input type="date" name="date" value="${e.date}"></label>
        <label class="field"><span>${esc(t('quantity'))}</span><input name="qty" inputmode="decimal" value="${e.qty}"></label>
        <label class="field"><span>${esc(t('rate_per_unit'))} (₹)</span><input name="rate" inputmode="decimal" value="${(e.appliedRatePaise / 100).toFixed(2)}"></label>
        <label class="field"><span>${esc(t('batch_ref'))}</span><input name="batchRef" value="${esc(e.batchRef || '')}"></label>
        <label class="field span-2"><span>${esc(t('work_description'))}</span><input name="description" value="${esc(e.description || '')}"></label>
        <label class="field span-2"><span>${esc(t('reason'))} *</span><textarea name="reason" rows="2" required></textarea></label>
      </div>`,
    onSubmit: (v) => act(() => S.repo.editProduction(e.id, { date: v.date, qty: Number(v.qty), appliedRatePaise: toPaise(v.rate), batchRef: v.batchRef, description: v.description }, v.reason), t('saved')),
  });
}

function qtyDash(S, body, root) {
  const r = getRange(S, 'prodq', 'month');
  const s = productionStats(S.data.production, r);
  const days = Object.keys(s.byDay).sort();
  const cats = Object.values(s.byCategory).sort((a, b) => b.qty - a.qty);
  const workers = Object.values(s.byWorker).sort((a, b) => b.totalPaise - a.totalPaise);
  const months = Object.keys(s.byMonth).sort();
  body.innerHTML = `
    <div class="card filters">${rangeBar(S, 'prodq', 'month')}</div>
    ${!s.rows.length ? `<div class="card">${emptyState('📦', t('no_production_period'), t('prod_empty_hint'))}</div>` : `
    <section class="kpis">
      ${kpi(t('total_output'), qty(s.totalQty), Object.entries(s.qtyByUnit).map(([u, q]) => `${qty(q)} ${unitLabel(u)}`).join(' · '))}
      ${kpi(t('entries'), String(s.rows.length))}
      ${kpi(t('workers_producing'), String(workers.length))}
      ${kpi(t('earnings_in_period'), inr(s.totalEarningsPaise))}
    </section>
    <section class="grid-2">
      <div class="card"><h2>${esc(t('daily_trend'))}</h2><div class="chart-box"><canvas id="pqDaily"></canvas></div></div>
      <div class="card"><h2>${esc(t('by_category'))}</h2><div class="chart-box"><canvas id="pqCat"></canvas></div></div>
    </section>
    <section class="grid-2">
      <div class="card"><h2>${esc(t('worker_wise'))}</h2>${table([t('worker'), t('quantity'), { label: t('entries'), num: true }, { label: t('earned'), num: true }], workers.map((w) => [esc(w.workerName), Object.entries(w.qtyByUnit).map(([u, q]) => `${qty(q)} ${esc(unitLabel(u))}`).join(', '), String(w.entries), inr(w.totalPaise)]))}</div>
      <div class="card"><h2>${esc(t('category_wise'))}</h2>${table([t('work_category'), { label: t('quantity'), num: true }, { label: t('entries'), num: true }, { label: t('total'), num: true }], cats.map((c) => [esc(catLabel(c.category)), `${qty(c.qty)} ${esc(unitLabel(c.unit))}`, String(c.entries), inr(c.totalPaise)]))}</div>
    </section>
    ${months.length > 1 ? `<div class="card"><h2>${esc(t('monthly_trend'))}</h2><div class="chart-box"><canvas id="pqMonth"></canvas></div></div>` : ''}`}`;
  bindRange(S, root, render);
  if (!s.rows.length) return;
  chart('pqDaily', 'line', days, [{ label: t('quantity'), data: days.map((d) => s.byDay[d]), fill: true }]);
  chart('pqCat', 'bar', cats.map((c) => `${catLabel(c.category)} (${unitLabel(c.unit)})`), [{ label: t('quantity'), data: cats.map((c) => c.qty) }], { horizontal: true });
  if (months.length > 1) chart('pqMonth', 'bar', months, [{ label: t('quantity'), data: months.map((m) => s.byMonth[m]) }]);
}

function rateDash(S, body, root) {
  const r = getRange(S, 'prodr', 'all');
  const rs = rateStats(S.data.production, r);
  const cur = [];
  for (const w of activeWorkers(S)) for (const x of w.rates || []) cur.push({ w, ...x });
  body.innerHTML = `
    <div class="card filters">${rangeBar(S, 'prodr', 'all')}</div>
    <div class="card"><h2>${esc(t('category_benchmarks'))}</h2><p class="muted small">${esc(t('weighted_avg_note'))}</p>
      ${table([t('work_category'), t('unit'), { label: t('weighted_avg'), num: true }, { label: t('min_rate'), num: true }, { label: t('max_rate'), num: true }, { label: t('quantity'), num: true }, { label: t('total'), num: true }],
        rs.byCategory.sort((a, b) => a.category.localeCompare(b.category)).map((c) => [esc(catLabel(c.category)), esc(unitLabel(c.unit)), `<strong>${formatINR(c.weightedAvgRatePaise)}</strong>`, formatINR(c.minRatePaise), formatINR(c.maxRatePaise), qty(c.qty), inr(c.totalPaise)]), { empty: t('no_production_period') })}
      ${rs.byCategory.length ? `<div class="chart-box"><canvas id="rateChart"></canvas></div>` : ''}
    </div>
    <div class="card"><h2>${esc(t('worker_rate_benchmarks'))}</h2>
      ${table([t('worker'), t('work_category'), { label: t('weighted_avg'), num: true }, { label: t('min_rate'), num: true }, { label: t('max_rate'), num: true }, { label: t('quantity'), num: true }],
        rs.byWorkerCategory.sort((a, b) => a.workerName.localeCompare(b.workerName)).map((c) => [esc(c.workerName), esc(catLabel(c.category)), formatINR(c.weightedAvgRatePaise), formatINR(c.minRatePaise), formatINR(c.maxRatePaise), `${qty(c.qty)} ${esc(unitLabel(c.unit))}`]), { empty: t('no_production_period') })}
    </div>
    <div class="card"><h2>${esc(t('current_rate_card'))}</h2><p class="muted small">${esc(t('rate_history_note'))}</p>
      ${table([t('worker'), t('work_category'), { label: t('rate'), num: true }, t('unit')], cur.map((x) => [`${esc(x.w.code)} · ${esc(x.w.name)}`, esc(catLabel(x.category)), formatINR(x.ratePaise), esc(unitLabel(x.unit))]), { empty: t('no_rates_yet') })}
    </div>`;
  bindRange(S, root, render);
  if (rs.byCategory.length) {
    chart('rateChart', 'bar', rs.byCategory.map((c) => `${catLabel(c.category)} (${unitLabel(c.unit)})`), [
      { label: t('weighted_avg'), data: rs.byCategory.map((c) => c.weightedAvgRatePaise / 100) },
      { label: t('min_rate'), data: rs.byCategory.map((c) => c.minRatePaise / 100) },
      { label: t('max_rate'), data: rs.byCategory.map((c) => c.maxRatePaise / 100) },
    ]);
  }
}
