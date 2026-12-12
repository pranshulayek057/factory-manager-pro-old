import { t } from './i18n.js';
import { expenseTotals, weeklyTotals, PAYMENT_MODES, LABOUR_CATEGORY, isActive, receiptNumber } from './ledger.js';
import { toPaise } from './money.js';
import { todayISO, inRange, sortBy, startOfWeek } from './util.js';
import { toCSV } from './backup.js';
import { esc, options, table, emptyState, modal, askReason, download, toast, kpi, compressImage, $ } from './components.js';
import { inr, pageHead, tabs, bindTabs, rangeBar, bindRange, getRange, modeLabel, catLabel } from './common.js';
import { chart } from './charts.js';
import { act, render } from './app.js';

export const renderFactory = (S, root) => renderExpenses(S, root, 'factory');
export const renderPersonal = (S, root) => renderExpenses(S, root, 'personal');

function cfg(S, kind) {
  return kind === 'factory'
    ? { list: S.data.factory, cats: S.data.settings.factoryExpenseCategories.filter((c) => c !== LABOUR_CATEGORY), allCats: S.data.settings.factoryExpenseCategories, title: 'nav_factory', add: 'add_factory_expense', icon: '🏭' }
    : { list: S.data.personal, cats: S.data.settings.personalExpenseCategories, allCats: S.data.settings.personalExpenseCategories, title: 'nav_personal', add: 'add_personal_expense', icon: '👛' };
}

async function addForm(S, kind) {
  const c = cfg(S, kind);
  const now = new Date();
  return modal({
    title: t(c.add),
    wide: true,
    body: `
      <div class="form-grid">
        <label class="field"><span>${esc(t('amount'))} (₹) *</span><input name="amount" inputmode="decimal" required autocomplete="off"></label>
        <label class="field"><span>${esc(t('category'))} *</span><select name="category" required>${options(c.cats, '', { blank: true, labelFn: catLabel })}</select></label>
        <label class="field"><span>${esc(t('date'))} *</span><input type="date" name="date" value="${todayISO()}" required></label>
        <label class="field"><span>${esc(t('time'))}</span><input type="time" name="time" value="${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}"></label>
        <label class="field"><span>${esc(t('payment_mode'))} *</span><select name="mode">${options(PAYMENT_MODES, 'Cash', { labelFn: modeLabel })}</select></label>
        <label class="field"><span>${esc(t('subcategory'))}</span><input name="subcategory" maxlength="60"></label>
        <label class="field"><span>${esc(t('vendor'))}</span><input name="vendor" maxlength="80"></label>
        <label class="field"><span>${esc(t('tags'))}</span><input name="tags" placeholder="${esc(t('tags_hint'))}" maxlength="120"></label>
        <label class="field span-2"><span>${esc(t('notes'))}</span><input name="notes" maxlength="200"></label>
        ${kind === 'personal' ? `<label class="field span-2"><span>${esc(t('bill_photo'))}</span><input type="file" name="photo" accept="image/*" capture="environment"><small class="muted">${esc(t('bill_photo_note'))}</small></label>` : ''}
      </div>
      ${kind === 'factory' ? `<p class="muted small">${esc(t('labour_via_payments'))}</p>` : ''}
      <input type="hidden" name="id" value="${crypto.randomUUID ? crypto.randomUUID() : Date.now()}">`,
    onSubmit: async (v) => {
      const amountPaise = toPaise(v.amount);
      if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new Error('amount_invalid');
      let photo = '';
      if (v.photo && v.photo[0]) photo = await compressImage(v.photo[0]);
      return act(() => S.repo.addExpense(kind, { id: v.id, amountPaise, category: v.category, date: v.date, time: v.time, mode: v.mode, subcategory: v.subcategory, vendor: v.vendor, tags: String(v.tags || '').split(',').map((x) => x.trim()), notes: v.notes }, photo), t('saved'));
    },
  });
}

async function renderExpenses(S, root, kind) {
  const c = cfg(S, kind);
  const tb = tabs(S, `exp_${kind}`, [{ id: 'dash', label: kind === 'factory' ? 'factory_dashboard' : 'personal_dashboard' }, { id: 'list', label: 'entries' }]);
  root.innerHTML = `${pageHead(t(c.title), `<button class="btn btn-primary" id="addExp">＋ ${esc(t(c.add))}</button>`)}${tb.html}<div id="expBody"></div>`;
  bindTabs(S, root, render);
  $('#addExp', root).onclick = () => addForm(S, kind);
  const body = $('#expBody', root);
  if (!c.list.length) {
    body.innerHTML = `<div class="card">${emptyState(c.icon, t('no_expenses_title'), t(kind === 'factory' ? 'no_factory_exp_text' : 'no_personal_exp_text'))}</div>`;
    return;
  }
  if (tb.current === 'dash') return dash(S, body, root, kind);
  return list(S, body, root, kind);
}

function dash(S, body, root, kind) {
  const c = cfg(S, kind);
  const key = `exp_${kind}`;
  const r = getRange(S, key, 'month');
  const tot = expenseTotals(c.list, r);
  const days = Object.keys(tot.byDay).sort();
  const weeks = weeklyTotals(c.list, r, startOfWeek);
  const months = Object.keys(tot.byMonth).sort();
  const dayCount = days.length ? Math.max(1, Math.round((new Date(days[days.length - 1]) - new Date(days[0])) / 864e5) + 1) : 1;
  const labour = tot.byCategory[LABOUR_CATEGORY] || 0;
  body.innerHTML = `
    <div class="card filters">${rangeBar(S, key, 'month')}</div>
    <section class="kpis">
      ${kpi(t('total_spent'), inr(tot.totalPaise), `${tot.count} ${t('entries')}`)}
      ${kpi(t('avg_per_day'), inr(Math.round(tot.totalPaise / dayCount)))}
      ${kind === 'factory' ? kpi(t('worker_payouts'), inr(labour), t('cash_basis_note')) : kpi(t('top_category'), Object.entries(tot.byCategory).sort((a, b) => b[1] - a[1])[0]?.[0] ? catLabel(Object.entries(tot.byCategory).sort((a, b) => b[1] - a[1])[0][0]) : '-')}
      ${kpi(t('cash_vs_digital'), `${inr(tot.byMode.Cash || 0)}`, `${t('digital')}: ${inr(tot.totalPaise - (tot.byMode.Cash || 0))}`)}
    </section>
    <section class="grid-2">
      <div class="card"><h2>${esc(t('by_category'))}</h2>${tot.count ? '<div class="chart-box sm"><canvas id="exCat"></canvas></div>' : ''}
        ${table([t('category'), { label: t('amount'), num: true }, { label: '%', num: true }], Object.entries(tot.byCategory).sort((a, b) => b[1] - a[1]).map(([k, v]) => [esc(catLabel(k)), inr(v), tot.totalPaise ? `${((v / tot.totalPaise) * 100).toFixed(1)}%` : '0%']), { empty: t('no_records_period') })}</div>
      <div class="card"><h2>${esc(t('by_payment_mode'))}</h2>${tot.count ? '<div class="chart-box sm"><canvas id="exMode"></canvas></div>' : ''}
        ${table([t('payment_mode'), { label: t('amount'), num: true }], Object.entries(tot.byMode).sort((a, b) => b[1] - a[1]).map(([k, v]) => [esc(modeLabel(k)), inr(v)]), { empty: t('no_records_period') })}</div>
    </section>
    <div class="card"><h2>${esc(t('daily_trend'))}</h2>${days.length ? '<div class="chart-box"><canvas id="exDay"></canvas></div>' : `<p class="muted">${esc(t('no_records_period'))}</p>`}</div>
    <section class="grid-2">
      <div class="card"><h2>${esc(t('weekly_breakdown'))}</h2>${table([t('week_of'), { label: t('amount'), num: true }], Object.keys(weeks).sort().reverse().map((k) => [esc(k), inr(weeks[k])]), { empty: t('no_records_period') })}</div>
      <div class="card"><h2>${esc(t('monthly_breakdown'))}</h2>${table([t('month'), { label: t('amount'), num: true }], months.reverse().map((k) => [esc(k), inr(tot.byMonth[k])]), { empty: t('no_records_period') })}</div>
    </section>`;
  bindRange(S, root, render);
  if (!tot.count) return;
  chart('exCat', 'doughnut', Object.keys(tot.byCategory).map(catLabel), [{ data: Object.values(tot.byCategory).map((v) => v / 100) }]);
  chart('exMode', 'bar', Object.keys(tot.byMode).map(modeLabel), [{ label: t('amount'), data: Object.values(tot.byMode).map((v) => v / 100) }]);
  chart('exDay', 'bar', days, [{ label: t('amount'), data: days.map((d) => tot.byDay[d] / 100) }]);
}

function list(S, body, root, kind) {
  const c = cfg(S, kind);
  const key = `expl_${kind}`;
  const r = getRange(S, key, 'month');
  const f = ((S.ui.expf ||= {})[kind] ||= { q: '', cat: '', mode: '' });
  const rows = sortBy(c.list.filter((e) => !e.deleted && inRange(e.date, r.from, r.to) && (!f.cat || e.category === f.cat) && (!f.mode || e.mode === f.mode) &&
    (!f.q || `${e.vendor} ${e.notes} ${(e.tags || []).join(' ')} ${e.subcategory} ${e.workerName || ''}`.toLowerCase().includes(f.q.toLowerCase()))), 'date', 'time', 'createdAt').reverse();
  const total = rows.filter(isActive).reduce((s, e) => s + e.amountPaise, 0);
  body.innerHTML = `
    <div class="card filters">${rangeBar(S, key, 'month')}
      <input type="search" id="exQ" placeholder="${esc(t('search_expenses'))}" value="${esc(f.q)}" aria-label="${esc(t('search'))}">
      <select id="exCatF" aria-label="${esc(t('category'))}">${options(['', ...c.allCats], f.cat, { labelFn: (x) => (x ? catLabel(x) : t('all_categories')) })}</select>
      <select id="exModeF" aria-label="${esc(t('payment_mode'))}">${options(['', ...PAYMENT_MODES], f.mode, { labelFn: (x) => (x ? modeLabel(x) : t('all_modes')) })}</select>
      <button class="btn btn-sm" id="exCsv">⬇ CSV</button>
    </div>
    <div class="card"><p class="muted small">${rows.length} ${esc(t('entries'))} · ${esc(t('total'))} <strong>${inr(total)}</strong></p>
    ${table([t('date'), t('category'), t('details'), t('payment_mode'), { label: t('amount'), num: true }, ''], rows.map((e) => [
      `${esc(e.date)}${e.time ? `<div class="muted small">${esc(e.time)}</div>` : ''}`,
      `${esc(catLabel(e.category))}${e.subcategory ? `<div class="muted small">${esc(e.subcategory)}</div>` : ''}`,
      `${e.linkedPaymentId ? `🔗 ${esc(e.workerName || '')} · <code>${esc(receiptNumber({ date: e.date, txnId: e.linkedPaymentId }))}</code>` : esc(e.vendor || '')}${e.notes ? `<div class="muted small">${esc(e.notes)}</div>` : ''}${(e.tags || []).length ? `<div>${e.tags.map((x) => `<span class="pill">#${esc(x)}</span>`).join(' ')}</div>` : ''}`,
      esc(modeLabel(e.mode)),
      isActive(e) ? `<strong>${inr(e.amountPaise)}</strong>` : `<s>${inr(e.amountPaise)}</s> <span class="pill bad">${esc(e.status === 'reversed' ? t('reversed') : t('void'))}</span>`,
      `<div class="row-actions">${e.hasPhoto ? `<button class="btn btn-sm" data-photo="${e.id}">📷</button>` : ''}${e.linkedPaymentId ? `<a class="btn btn-sm" href="#/payments" data-goto="${e.workerId}">${esc(t('open_payment'))}</a>` : isActive(e) ? `<button class="btn btn-sm btn-ghost-danger" data-void="${e.id}">${esc(t('void'))}</button>` : ''}</div>`,
    ]), { empty: t('no_records_period') })}</div>`;
  bindRange(S, root, render);
  let tmr;
  $('#exQ', body).oninput = (e) => { clearTimeout(tmr); tmr = setTimeout(() => { f.q = e.target.value; render().then(() => { const i = document.getElementById('exQ'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 300); };
  $('#exCatF', body).onchange = (e) => { f.cat = e.target.value; render(); };
  $('#exModeF', body).onchange = (e) => { f.mode = e.target.value; render(); };
  $('#exCsv', body).onclick = () => download(`${kind}_expenses_${r.from || 'all'}_${r.to || ''}.csv`, toCSV(rows, [
    { key: 'date', label: 'Date' }, { key: 'time', label: 'Time' }, { key: 'category', label: 'Category' }, { key: 'subcategory', label: 'Subcategory' },
    { label: 'Amount (Rs)', value: (e) => (e.amountPaise / 100).toFixed(2) }, { key: 'mode', label: 'Mode' }, { key: 'vendor', label: 'Vendor' },
    { key: 'workerName', label: 'Worker' }, { key: 'linkedPaymentId', label: 'Linked payment' }, { label: 'Tags', value: (e) => (e.tags || []).join(' ') },
    { key: 'status', label: 'Status' }, { key: 'notes', label: 'Notes' },
  ]), 'text/csv');
  body.onclick = async (e) => {
    const v = e.target.closest('[data-void]');
    if (v) {
      const reason = await askReason(t('void_expense'), t('void_expense_hint'));
      if (reason) await act(() => S.repo.voidExpense(kind, v.dataset.void, reason), t('saved'));
      return;
    }
    const ph = e.target.closest('[data-photo]');
    if (ph) {
      const url = await S.repo.photo(ph.dataset.photo);
      if (!url) return toast(t('photo_missing'), 'info');
      modal({ title: t('bill_photo'), body: `<img class="receipt-preview" src="${url}" alt="${esc(t('bill_photo'))}">`, noFooter: true });
      return;
    }
    const g = e.target.closest('[data-goto]');
    if (g) { (S.ui.pay ||= {}).workerId = g.dataset.goto; }
  };
}
