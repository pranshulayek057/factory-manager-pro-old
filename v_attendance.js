import { t } from './i18n.js';
import { attendanceSummary, attendanceId, isActive } from './ledger.js';
import { todayISO, daysInMonth } from './util.js';
import { toCSV } from './backup.js';
import { esc, options, table, emptyState, download, toast, $, $$ } from './components.js';
import { pageHead, tabs, bindTabs, rangeBar, bindRange, getRange, activeWorkers, workerOptions, statusLabel, deptLabel } from './common.js';
import { chart } from './charts.js';
import { tablePDF } from './receipt.js';
import { act, render } from './app.js';

const SHORT = { Present: 'P', Absent: 'A', 'Half Day': 'H', Leave: 'L', 'Weekly Off': 'W' };
const short = (s) => SHORT[s] || s.slice(0, 2).toUpperCase();

export async function renderAttendance(S, root) {
  const tb = tabs(S, 'att', [{ id: 'register', label: 'att_register' }, { id: 'calendar', label: 'att_calendar' }, { id: 'summary', label: 'att_dashboard' }, { id: 'history', label: 'edit_history' }]);
  root.innerHTML = `${pageHead(t('nav_attendance'))}${tb.html}<div id="attBody"></div>`;
  bindTabs(S, root, render);
  const body = $('#attBody', root);
  if (!activeWorkers(S).length && tb.current !== 'history') {
    body.innerHTML = `<div class="card">${emptyState('🗓️', t('no_workers_title'), t('att_need_workers'), `<a class="btn btn-primary" href="#/workers">${esc(t('add_worker'))}</a>`)}</div>`;
    return;
  }
  if (tb.current === 'register') return register(S, body);
  if (tb.current === 'calendar') return calendar(S, body);
  if (tb.current === 'summary') return summary(S, body, root);
  return history(S, body);
}

function register(S, body) {
  const ui = (S.ui.att ||= { date: todayISO(), dept: '' });
  const statuses = S.data.settings.attendanceStatuses;
  const workers = activeWorkers(S).filter((w) => !ui.dept || w.department === ui.dept);
  const existing = new Map(S.data.attendance.filter((a) => isActive(a) && a.date === ui.date).map((a) => [a.workerId, a]));
  const draft = ((S.ui.attDraft ||= {})[ui.date] ||= {});
  const cur = (w) => draft[w.id] ?? existing.get(w.id)?.status ?? '';
  const markedCount = workers.filter((w) => cur(w)).length;
  body.innerHTML = `
    <div class="card filters">
      <label class="field inline"><span>${esc(t('date'))}</span><input type="date" id="attDate" value="${ui.date}" max="${todayISO()}"></label>
      <select id="attDept" aria-label="${esc(t('department'))}">${options(['', ...S.data.settings.departments], ui.dept, { labelFn: (x) => (x ? deptLabel(x) : t('all_departments')) })}</select>
      <div class="row gap wrap">${statuses.map((s) => `<button type="button" class="btn btn-sm" data-bulk="${esc(s)}">${esc(t('mark_all'))} ${esc(statusLabel(s))}</button>`).join('')}</div>
    </div>
    <div class="card">
      <div class="att-list">${workers.map((w) => `
        <div class="att-row" data-w="${w.id}">
          <div class="att-name"><strong>${esc(w.name)}</strong><span class="muted small">${esc(w.code)} · ${esc(deptLabel(w.department || '-'))}</span></div>
          <div class="seg" role="radiogroup" aria-label="${esc(w.name)}">${statuses.map((s) => `<button type="button" role="radio" aria-checked="${cur(w) === s}" class="seg-btn st-${esc(short(s))} ${cur(w) === s ? 'on' : ''}" data-st="${esc(s)}" title="${esc(statusLabel(s))}">${esc(short(s))}<span class="seg-txt">${esc(statusLabel(s))}</span></button>`).join('')}</div>
        </div>`).join('')}</div>
      <div class="sticky-save"><span class="muted small" id="attCount">${markedCount}/${workers.length} ${esc(t('marked'))}</span><button class="btn btn-primary" id="attSave">${esc(t('save_attendance'))}</button></div>
    </div>`;
  const updateCount = () => { $('#attCount', body).textContent = `${workers.filter((w) => cur(w)).length}/${workers.length} ${t('marked')}`; };
  body.onclick = async (e) => {
    const b = e.target.closest('[data-st]');
    if (b) {
      const row = b.closest('[data-w]');
      draft[row.dataset.w] = b.dataset.st;
      $$('.seg-btn', row).forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
      updateCount();
      return;
    }
    const bulk = e.target.closest('[data-bulk]');
    if (bulk) {
      for (const w of workers) draft[w.id] = bulk.dataset.bulk;
      register(S, body);
      return;
    }
    if (e.target.closest('#attSave')) {
      const entries = Object.entries(draft).map(([workerId, status]) => ({ workerId, status }));
      if (!entries.length) return toast(t('nothing_to_save'), 'info');
      const n = await act(() => S.repo.markAttendance(ui.date, entries));
      delete S.ui.attDraft[ui.date];
      toast(`${n} ${t('att_saved')}`, 'success');
    }
  };
  $('#attDate', body).onchange = (e) => { ui.date = e.target.value || todayISO(); register(S, body); };
  $('#attDept', body).onchange = (e) => { ui.dept = e.target.value; register(S, body); };
}

function calendar(S, body) {
  const ui = (S.ui.attCal ||= { month: todayISO().slice(0, 7), workerId: '' });
  const n = daysInMonth(ui.month);
  const first = new Date(`${ui.month}-01T00:00:00`).getDay();
  const lead = (first + 6) % 7; // Monday first
  const recs = S.data.attendance.filter((a) => isActive(a) && a.date.startsWith(ui.month));
  const byDate = new Map();
  for (const a of recs) { if (!byDate.has(a.date)) byDate.set(a.date, []); byDate.get(a.date).push(a); }
  const total = activeWorkers(S).length;
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<div class="cal-cell blank"></div>');
  for (let d = 1; d <= n; d++) {
    const date = `${ui.month}-${String(d).padStart(2, '0')}`;
    const list = byDate.get(date) || [];
    let inner = '';
    if (ui.workerId) {
      const a = list.find((x) => x.workerId === ui.workerId);
      inner = a ? `<span class="cal-st st-${esc(short(a.status))}">${esc(short(a.status))}</span>` : '';
    } else if (list.length) {
      const p = list.filter((x) => x.status === 'Present').length + 0.5 * list.filter((x) => x.status === 'Half Day').length;
      inner = `<span class="cal-count">${p}/${total}</span>`;
    }
    cells.push(`<button type="button" class="cal-cell ${date === todayISO() ? 'today' : ''}" data-day="${date}"><span class="cal-d">${d}</span>${inner}</button>`);
  }
  body.innerHTML = `
    <div class="card filters">
      <label class="field inline"><span>${esc(t('month'))}</span><input type="month" id="calMonth" value="${ui.month}"></label>
      <select id="calWorker" aria-label="${esc(t('worker'))}"><option value="">${esc(t('all_workers'))}</option>${workerOptions(S, ui.workerId, { includeInactive: true, blank: false })}</select>
    </div>
    <div class="card">
      <div class="cal-head">${['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((x) => `<div>${esc(t(`dow_${x}`))}</div>`).join('')}</div>
      <div class="cal-grid">${cells.join('')}</div>
      <p class="muted small">${esc(ui.workerId ? t('cal_legend_worker') : t('cal_legend_all'))}</p>
    </div>`;
  $('#calMonth', body).onchange = (e) => { ui.month = e.target.value || todayISO().slice(0, 7); calendar(S, body); };
  $('#calWorker', body).onchange = (e) => { ui.workerId = e.target.value; calendar(S, body); };
  body.onclick = (e) => {
    const c = e.target.closest('[data-day]');
    if (!c) return;
    (S.ui.att ||= {}).date = c.dataset.day;
    S.ui.tabs.att = 'register';
    render();
  };
}

function summary(S, body, root) {
  const r = getRange(S, 'att', 'month');
  const ui = (S.ui.attSum ||= { workerId: '', dept: '' });
  const statuses = S.data.settings.attendanceStatuses;
  const sum = attendanceSummary(S.data.attendance, { from: r.from, to: r.to, workerId: ui.workerId, department: ui.dept, workers: S.data.workers });
  const workers = S.data.workers.filter((w) => sum.byWorker[w.id]).sort((a, b) => a.code.localeCompare(b.code));
  const rows = workers.map((w) => [esc(w.code), esc(w.name), ...statuses.map((s) => String(sum.byWorker[w.id].counts[s] || 0)), String(sum.byWorker[w.id].presentEquivalent)]);
  const headers = [t('worker_id'), t('name'), ...statuses.map((s) => ({ label: statusLabel(s), num: true })), { label: t('present_equiv'), num: true }];
  body.innerHTML = `
    <div class="card filters">${rangeBar(S, 'att', 'month')}
      <select id="sumWorker" aria-label="${esc(t('worker'))}"><option value="">${esc(t('all_workers'))}</option>${workerOptions(S, ui.workerId, { includeInactive: true, blank: false })}</select>
      <select id="sumDept" aria-label="${esc(t('department'))}">${options(['', ...S.data.settings.departments], ui.dept, { labelFn: (x) => (x ? deptLabel(x) : t('all_departments')) })}</select>
      <button class="btn btn-sm" id="attPdf">⬇ PDF</button><button class="btn btn-sm" id="attCsv">⬇ CSV</button>
    </div>
    <section class="kpis">${statuses.map((s) => `<div class="kpi"><div class="kpi-label">${esc(statusLabel(s))}</div><div class="kpi-value">${sum.byStatus[s] || 0}</div></div>`).join('')}</section>
    <section class="grid-2">
      <div class="card"><h2>${esc(t('status_split'))}</h2><div class="chart-box sm"><canvas id="attPie"></canvas></div></div>
      <div class="card"><h2>${esc(t('by_department'))}</h2>${table([t('department'), ...statuses.map((s) => ({ label: statusLabel(s), num: true }))], Object.entries(sum.byDepartment).map(([d, c]) => [esc(deptLabel(d)), ...statuses.map((s) => String(c[s] || 0))]))}</div>
    </section>
    <div class="card"><h2>${esc(t('worker_wise'))}</h2>${table(headers, rows)}</div>`;
  bindRange(S, root, render);
  $('#sumWorker', body).onchange = (e) => { ui.workerId = e.target.value; render(); };
  $('#sumDept', body).onchange = (e) => { ui.dept = e.target.value; render(); };
  if (sum.rows.length) chart('attPie', 'doughnut', Object.keys(sum.byStatus).map(statusLabel), [{ data: Object.values(sum.byStatus) }]);
  const plainRows = workers.map((w) => [w.code, w.name, ...statuses.map((s) => sum.byWorker[w.id].counts[s] || 0), sum.byWorker[w.id].presentEquivalent]);
  const plainHead = ['Worker ID', 'Name', ...statuses, 'Present equiv.'];
  $('#attPdf', body).onclick = () => tablePDF({ title: 'Attendance Report', subtitle: `${r.from || 'start'} to ${r.to || 'today'}`, headers: plainHead, rows: plainRows, filename: `attendance_${r.from || 'all'}_${r.to || ''}.pdf`, landscape: statuses.length > 5, factoryName: S.data.settings.factoryName });
  $('#attCsv', body).onclick = () => {
    const detail = [...sum.rows].sort((a, b) => (a.date + a.workerId).localeCompare(b.date + b.workerId));
    download(`attendance_${r.from || 'all'}_${r.to || ''}.csv`, toCSV(detail, [
      { key: 'date', label: 'Date' }, { key: 'workerName', label: 'Worker' },
      { label: 'Worker ID', value: (a) => S.data.workers.find((w) => w.id === a.workerId)?.code || '' },
      { key: 'department', label: 'Department' }, { key: 'status', label: 'Status' }, { key: 'updatedBy', label: 'Last edited by' }, { key: 'updatedAt', label: 'Last edited at' },
    ]), 'text/csv');
  };
}

async function history(S, body) {
  const logs = (await S.repo.auditLog(500)).filter((l) => l.entity === 'attendance');
  body.innerHTML = `<div class="card"><h2>${esc(t('edit_history'))}</h2><p class="muted small">${esc(t('att_history_note'))}</p>${table([t('when'), t('worker'), t('date'), t('change'), t('by')], logs.map((l) => [
    esc(new Date(l.at).toLocaleString()),
    esc(l.after?.workerName || ''),
    esc(l.after?.date || ''),
    `${esc(statusLabel(l.before?.status || '-'))} → <strong>${esc(statusLabel(l.after?.status || '-'))}</strong>`,
    esc(l.by || ''),
  ]), { empty: t('no_edits_yet') })}</div>`;
}

export { attendanceId };
