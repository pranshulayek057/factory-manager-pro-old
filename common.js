// Helpers shared by several views: date-range bar, tabs, worker pickers, number formatting.

import { t, tOr } from './i18n.js';
import { esc, options } from './components.js';
import { todayISO, addDays, startOfWeek } from './util.js';
import { formatINR, formatQty } from './money.js';
import { isActive } from './ledger.js';

export const inr = (p) => formatINR(p);
export const qty = formatQty;

export const PRESETS = ['today', 'week', 'month', 'last_month', 'year', 'all', 'custom'];

export function presetRange(p, from, to) {
  const today = todayISO();
  const y = today.slice(0, 4);
  const m = today.slice(0, 7);
  if (p === 'today') return { from: today, to: today };
  if (p === 'week') return { from: startOfWeek(today), to: today };
  if (p === 'month') return { from: `${m}-01`, to: today };
  if (p === 'last_month') {
    const first = `${m}-01`;
    const lastEnd = addDays(first, -1);
    return { from: `${lastEnd.slice(0, 7)}-01`, to: lastEnd };
  }
  if (p === 'year') return { from: `${y}-01-01`, to: today };
  if (p === 'all') return { from: '', to: '' };
  return { from: from || `${m}-01`, to: to || today };
}

export function getRange(S, key, def = 'month') {
  const r = (S.ui.ranges ||= {})[key] || { preset: def };
  return { preset: r.preset, ...presetRange(r.preset, r.from, r.to) };
}

export function setRange(S, key, patch) {
  const cur = (S.ui.ranges ||= {})[key] || { preset: 'month' };
  S.ui.ranges[key] = { ...cur, ...patch };
}

export function rangeBar(S, key, def = 'month') {
  const r = getRange(S, key, def);
  return `<div class="range-bar" data-range="${key}">
    <label class="sr-only" for="rp-${key}">${esc(t('period'))}</label>
    <select id="rp-${key}" data-range-preset="${key}">${PRESETS.map((p) => `<option value="${p}" ${p === r.preset ? 'selected' : ''}>${esc(t(`range_${p}`))}</option>`).join('')}</select>
    ${r.preset === 'custom' ? `<input type="date" data-range-from="${key}" value="${r.from}" aria-label="${esc(t('from'))}"><input type="date" data-range-to="${key}" value="${r.to}" aria-label="${esc(t('to'))}">` : `<span class="muted small">${r.from ? `${r.from} → ${r.to}` : esc(t('range_all'))}</span>`}
  </div>`;
}

/** Wire range-bar change events; calls rerender() after a change. */
export function bindRange(S, root, rerender) {
  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.rangePreset) { setRange(S, el.dataset.rangePreset, { preset: el.value }); rerender(); }
    else if (el.dataset.rangeFrom) { setRange(S, el.dataset.rangeFrom, { from: el.value }); rerender(); }
    else if (el.dataset.rangeTo) { setRange(S, el.dataset.rangeTo, { to: el.value }); rerender(); }
  });
}

export function tabs(S, key, list, def) {
  const cur = (S.ui.tabs ||= {})[key] || def || list[0].id;
  return {
    current: cur,
    html: `<div class="tabs" role="tablist">${list.map((x) => `<button type="button" role="tab" class="tab ${x.id === cur ? 'active' : ''}" aria-selected="${x.id === cur}" data-tab="${key}:${x.id}">${esc(t(x.label))}</button>`).join('')}</div>`,
  };
}

export function bindTabs(S, root, rerender) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    const [k, id] = b.dataset.tab.split(':');
    (S.ui.tabs ||= {})[k] = id;
    rerender();
  });
}

export function activeWorkers(S) {
  return S.data.workers.filter((w) => isActive(w) && w.active !== false).sort((a, b) => a.code.localeCompare(b.code));
}

export function workerOptions(S, selected, { includeInactive = false, blank = true } = {}) {
  const list = (includeInactive ? S.data.workers.filter((w) => !w.deleted) : activeWorkers(S)).sort((a, b) => a.code.localeCompare(b.code));
  return options(list, selected, { blank, valueFn: (w) => w.id, labelFn: (w) => `${w.code} · ${w.name}${w.active === false ? ` (${t('inactive')})` : ''}` });
}

export function workerName(S, id) {
  const w = S.data.workers.find((x) => x.id === id);
  return w ? `${w.name}` : '?';
}

export function pageHead(title, actions = '') {
  return `<div class="page-head"><h1>${esc(title)}</h1><div class="page-actions">${actions}</div></div>`;
}

export function modeLabel(m) {
  return tOr(`mode_${m}`, m);
}

export function catLabel(c) {
  return tOr(`cat_${c}`, c);
}

export function statusLabel(s) {
  return tOr(`att_${s}`, s);
}

export function deptLabel(d) {
  return tOr(`dept_${d}`, d);
}

export function unitLabel(u) {
  return tOr(`unit_${u}`, u);
}
