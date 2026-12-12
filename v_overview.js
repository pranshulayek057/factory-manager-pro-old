import { t } from './i18n.js';
import { overview, expenseTotals } from './ledger.js';
import { todayISO, addDays } from './util.js';
import { esc, kpi, emptyState } from './components.js';
import { inr, qty, pageHead, unitLabel } from './common.js';
import { chart } from './charts.js';

export async function renderOverview(S, root) {
  const d = S.data;
  const today = todayISO();
  const o = overview({ workers: d.workers, attendance: d.attendance, production: d.production, payments: d.payments, factory: d.factory, personal: d.personal }, today);
  const empty = !d.workers.length && !d.factory.length && !d.personal.length;
  const units = Object.entries(o.qtyByUnit).map(([u, q]) => `${qty(q)} ${unitLabel(u)}`).join(' · ');
  root.innerHTML = `
    ${pageHead(t('nav_overview'), `<span class="muted small">${esc(today)}${d.settings.factoryName ? ' · ' + esc(d.settings.factoryName) : ''}</span>`)}
    ${empty ? `<div class="card">${emptyState('🏭', t('welcome_title'), t('welcome_text'), `<div class="row gap center"><a class="btn btn-primary" href="#/settings">${esc(t('setup_factory'))}</a><a class="btn" href="#/workers">${esc(t('add_worker'))}</a></div>`)}</div>` : ''}
    <section class="kpis">
      ${kpi(t('active_workers'), String(o.activeWorkers))}
      ${kpi(t('present_today'), String(o.presentToday), `${t('half_day')}: ${o.halfDayToday} · ${t('not_marked')}: ${o.unmarkedToday}`, 'good')}
      ${kpi(t('absent_today'), String(o.absentToday), '', o.absentToday ? 'warn' : '')}
      ${kpi(t('total_production'), qty(o.totalQty), units || t('no_production_yet'))}
      ${kpi(t('total_earnings'), inr(o.totalEarningsPaise))}
      ${kpi(t('total_paid'), inr(o.totalPaidPaise))}
      ${kpi(t('outstanding_payables'), inr(o.outstandingPaise), o.advanceOutstandingPaise ? `${t('advance_outstanding')}: ${inr(o.advanceOutstandingPaise)}` : '', o.outstandingPaise ? 'warn' : '')}
      ${kpi(t('factory_exp_today'), inr(o.factoryTodayPaise), `${t('this_month')}: ${inr(o.factoryMonthPaise)}`)}
      ${kpi(t('personal_exp_today'), inr(o.personalTodayPaise), `${t('this_month')}: ${inr(o.personalMonthPaise)}`)}
    </section>
    <section class="grid-2">
      <div class="card"><h2>${esc(t('mode_split_month'))}</h2>
        <div class="split-row">${Object.entries(o.modeSplitMonth).map(([k, v]) => `<div class="split"><span class="muted small">${esc(t(`split_${k}`))}</span><strong>${inr(v)}</strong></div>`).join('')}</div>
        <div class="chart-box sm"><canvas id="ovMode" aria-label="${esc(t('mode_split_month'))}"></canvas></div>
      </div>
      <div class="card"><h2>${esc(t('expenses_last_14_days'))}</h2><div class="chart-box sm"><canvas id="ovTrend" aria-label="${esc(t('expenses_last_14_days'))}"></canvas></div></div>
    </section>
    <section class="card quick">
      <h2>${esc(t('quick_actions'))}</h2>
      <div class="quick-grid">
        <a class="qa" href="#/attendance">🗓️<span>${esc(t('mark_attendance'))}</span></a>
        <a class="qa" href="#/production">🧵<span>${esc(t('add_production'))}</span></a>
        <a class="qa" href="#/payments">💸<span>${esc(t('pay_worker'))}</span></a>
        <a class="qa" href="#/factory">🏭<span>${esc(t('add_factory_expense'))}</span></a>
        <a class="qa" href="#/personal">👛<span>${esc(t('add_personal_expense'))}</span></a>
        <a class="qa" href="#/reports">📊<span>${esc(t('nav_reports'))}</span></a>
      </div>
    </section>`;

  const split = o.modeSplitMonth;
  if (Object.values(split).some((v) => v > 0)) {
    chart('ovMode', 'doughnut', Object.keys(split).map((k) => t(`split_${k}`)), [{ data: Object.values(split).map((v) => v / 100) }]);
  } else {
    document.getElementById('ovMode')?.closest('.chart-box')?.remove();
  }
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
  const fx = expenseTotals(d.factory, { from: days[0], to: today }).byDay;
  const px = expenseTotals(d.personal, { from: days[0], to: today }).byDay;
  chart('ovTrend', 'bar', days.map((x) => x.slice(5)), [
    { label: t('factory_expenses'), data: days.map((x) => (fx[x] || 0) / 100) },
    { label: t('personal_expenses'), data: days.map((x) => (px[x] || 0) / 100) },
  ]);
}
