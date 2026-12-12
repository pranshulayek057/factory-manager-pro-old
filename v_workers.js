import { t } from './i18n.js';
import { workerSummary, isActive } from './ledger.js';
import { toPaise, formatINR } from './money.js';
import { todayISO } from './util.js';
import { esc, modal, options, table, emptyState, $, $$ } from './components.js';
import { inr, pageHead, deptLabel, catLabel, unitLabel } from './common.js';
import { act } from './app.js';

function rateRow(S, r = {}) {
  const st = S.data.settings;
  return `<div class="rate-row">
    <select class="rr-cat" aria-label="${esc(t('work_category'))}">${options(st.categories, r.category, { blank: true, labelFn: catLabel })}</select>
    <input class="rr-rate" type="text" inputmode="decimal" placeholder="₹/${esc(t('unit'))}" value="${r.ratePaise != null ? (r.ratePaise / 100).toFixed(2) : ''}" aria-label="${esc(t('rate'))}">
    <select class="rr-unit" aria-label="${esc(t('unit'))}">${options(st.units, r.unit || 'pieces', { labelFn: unitLabel })}</select>
    <button type="button" class="icon-btn rr-del" aria-label="${esc(t('remove'))}">✕</button>
  </div>`;
}

export async function workerForm(S, w = null) {
  const st = S.data.settings;
  const rates = w?.rates?.length ? w.rates : [{}];
  return modal({
    title: w ? `${t('edit_worker')} · ${w.code}` : t('add_worker'),
    wide: true,
    body: `
      <div class="form-grid">
        <label class="field"><span>${esc(t('full_name'))} *</span><input name="name" required value="${esc(w?.name || '')}"></label>
        <label class="field"><span>${esc(t('mobile'))}</span><input name="mobile" type="tel" inputmode="tel" pattern="[0-9+ ]{7,15}" value="${esc(w?.mobile || '')}"></label>
        <label class="field"><span>${esc(t('department'))}</span><select name="department">${options(st.departments, w?.department || '', { blank: true, labelFn: deptLabel })}</select></label>
        <label class="field"><span>${esc(t('joining_date'))}</span><input name="joiningDate" type="date" value="${esc(w?.joiningDate || todayISO())}"></label>
        <label class="field span-2"><span>${esc(t('address'))}</span><input name="address" value="${esc(w?.address || '')}"></label>
      </div>
      <fieldset class="rates"><legend>${esc(t('rate_config'))}</legend>
        <p class="muted small">${esc(t('rate_history_note'))}</p>
        <div id="rateRows">${rates.map((r) => rateRow(S, r)).join('')}</div>
        <button type="button" class="btn btn-sm" id="addRate">＋ ${esc(t('add_rate'))}</button>
      </fieldset>
      <div class="form-grid">
        <label class="field"><span>${esc(t('status'))}</span><select name="active"><option value="1" ${w?.active !== false ? 'selected' : ''}>${esc(t('active'))}</option><option value="0" ${w?.active === false ? 'selected' : ''}>${esc(t('inactive'))}</option></select></label>
        <label class="field span-2"><span>${esc(t('notes'))}</span><textarea name="notes" rows="2">${esc(w?.notes || '')}</textarea></label>
      </div>`,
    onOpen: (wrap) => {
      $('#addRate', wrap).onclick = () => $('#rateRows', wrap).insertAdjacentHTML('beforeend', rateRow(S));
      wrap.addEventListener('click', (e) => { if (e.target.closest('.rr-del')) e.target.closest('.rate-row').remove(); });
    },
    onSubmit: async (v, form) => {
      const rates = [];
      for (const row of $$('.rate-row', form)) {
        const category = $('.rr-cat', row).value;
        const raw = $('.rr-rate', row).value;
        if (!category && !raw) continue;
        if (!category) throw new Error('category_required');
        const ratePaise = toPaise(raw);
        if (!Number.isInteger(ratePaise) || ratePaise < 0) throw new Error('rate_invalid');
        if (rates.some((r) => r.category === category)) throw new Error('rate_duplicate_category');
        rates.push({ category, ratePaise, unit: $('.rr-unit', row).value });
      }
      return act(() => S.repo.saveWorker({ ...v, id: w?.id, active: v.active === '1', rates }), t('saved'));
    },
  });
}

export async function renderWorkers(S, root) {
  const d = S.data;
  const f = (S.ui.wf ||= { q: '', dept: '', status: 'active' });
  const list = d.workers
    .filter((w) => isActive(w))
    .filter((w) => (f.status === 'all' ? true : f.status === 'active' ? w.active !== false : w.active === false))
    .filter((w) => !f.dept || w.department === f.dept)
    .filter((w) => !f.q || `${w.code} ${w.name} ${w.mobile}`.toLowerCase().includes(f.q.toLowerCase()))
    .sort((a, b) => a.code.localeCompare(b.code));
  const rows = list.map((w) => {
    const s = workerSummary(w.id, d);
    return [
      `<strong>${esc(w.code)}</strong>`,
      `${esc(w.name)}${w.active === false ? ` <span class="pill">${esc(t('inactive'))}</span>` : ''}<div class="muted small">${esc(w.mobile || '')}</div>`,
      esc(deptLabel(w.department || '-')),
      (w.rates || []).map((r) => `<span class="pill">${esc(catLabel(r.category))} ${formatINR(r.ratePaise)}/${esc(unitLabel(r.unit))}</span>`).join(' ') || '-',
      inr(s.earnedPaise),
      inr(s.netPaidPaise),
      `<strong class="${s.remainingPaise < 0 ? 'neg' : ''}">${inr(s.remainingPaise)}</strong>`,
      `<div class="row-actions"><button class="btn btn-sm" data-edit="${w.id}">${esc(t('edit'))}</button><a class="btn btn-sm" href="#/payments" data-ledger="${w.id}">${esc(t('ledger'))}</a></div>`,
    ];
  });
  root.innerHTML = `
    ${pageHead(t('nav_workers'), `<button class="btn btn-primary" id="addW">＋ ${esc(t('add_worker'))}</button>`)}
    <div class="card filters">
      <input type="search" id="wq" placeholder="${esc(t('search_workers'))}" value="${esc(f.q)}" aria-label="${esc(t('search'))}">
      <select id="wdept" aria-label="${esc(t('department'))}">${options(['', ...d.settings.departments], f.dept, { labelFn: (x) => (x ? deptLabel(x) : t('all_departments')) })}</select>
      <select id="wstatus" aria-label="${esc(t('status'))}">${options(['active', 'inactive', 'all'], f.status, { labelFn: (x) => t(x === 'all' ? 'all' : x) })}</select>
    </div>
    <div class="card">${d.workers.length ? table([t('worker_id'), t('name'), t('department'), t('rates'), { label: t('earned'), num: true }, { label: t('paid'), num: true }, { label: t('payable'), num: true }, ''], rows, { empty: t('no_match') }) : emptyState('👷', t('no_workers_title'), t('no_workers_text'))}</div>`;
  $('#addW', root).onclick = () => workerForm(S);
  root.onclick = (e) => {
    const ed = e.target.closest('[data-edit]');
    if (ed) workerForm(S, d.workers.find((w) => w.id === ed.dataset.edit));
    const lg = e.target.closest('[data-ledger]');
    if (lg) (S.ui.pay ||= {}).workerId = lg.dataset.ledger;
  };
  let tmr;
  $('#wq', root).addEventListener('input', (e) => { clearTimeout(tmr); tmr = setTimeout(() => { f.q = e.target.value; renderWorkers(S, root).then(() => { const i = $('#wq', root); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 250); });
  $('#wdept', root).onchange = (e) => { f.dept = e.target.value; renderWorkers(S, root); };
  $('#wstatus', root).onchange = (e) => { f.status = e.target.value; renderWorkers(S, root); };
}
