// Tiny UI toolkit: modal dialogs, toasts, form helpers, lazy script loading, file downloads.

import { escapeHtml as esc } from './util.js';
import { t } from './i18n.js';

export { esc };

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function toast(msg, type = 'info', ms = 3200) {
  const box = $('#toasts');
  const n = document.createElement('div');
  n.className = `toast toast-${type}`;
  n.setAttribute('role', type === 'error' ? 'alert' : 'status');
  n.textContent = msg;
  box.appendChild(n);
  setTimeout(() => n.classList.add('out'), ms);
  setTimeout(() => n.remove(), ms + 400);
}

/**
 * Open a modal. `body` is HTML; if it contains a <form>, its submit resolves the promise with
 * the form values (or with whatever `onSubmit` returns; throw inside onSubmit to keep it open).
 */
export function modal({ title, body, submitLabel = t('save'), cancelLabel = t('cancel'), onSubmit, wide = false, noFooter = false, onOpen }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `
      <div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <form class="modal-form" novalidate>
          <header class="modal-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="${esc(t('close'))}">✕</button></header>
          <div class="modal-body">${body}</div>
          ${noFooter ? '' : `<footer class="modal-foot">
            <button type="button" class="btn" data-close>${esc(cancelLabel)}</button>
            ${submitLabel ? `<button type="submit" class="btn btn-primary">${esc(submitLabel)}</button>` : ''}
          </footer>`}
        </form>
      </div>`;
    document.body.appendChild(wrap);
    const form = $('form', wrap);
    const close = (val) => {
      wrap.remove();
      document.removeEventListener('keydown', onKey);
      resolve(val);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    $$('[data-close]', wrap).forEach((b) => b.addEventListener('click', () => close(null)));
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(null); });
    let busy = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return; // ignore double taps while saving
      const values = formValues(form);
      const missing = $$('[required]', form).find((i) => !String(i.value || '').trim());
      if (missing) { missing.focus(); toast(t('fill_required'), 'error'); return; }
      busy = true;
      const btn = $('button[type=submit]', form);
      if (btn) btn.disabled = true;
      try {
        const out = onSubmit ? await onSubmit(values, form) : values;
        close(out === undefined ? values : out);
      } catch (err) {
        toast(errorText(err), 'error', 5000);
      } finally {
        busy = false;
        if (btn) btn.disabled = false;
      }
    });
    if (onOpen) onOpen(wrap, close);
    const first = $('input:not([type=hidden]),select,textarea', form);
    if (first) setTimeout(() => first.focus(), 30);
  });
}

export async function askReason(title, hint = '') {
  const v = await modal({
    title,
    body: `${hint ? `<p class="muted">${esc(hint)}</p>` : ''}<label class="field"><span>${esc(t('reason'))} *</span><textarea name="reason" required rows="3"></textarea></label>`,
    submitLabel: t('confirm'),
  });
  return v ? v.reason.trim() : null;
}

export async function confirmBox(title, text) {
  const v = await modal({ title, body: `<p>${esc(text)}</p>`, submitLabel: t('confirm') });
  return !!v;
}

export function formValues(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') {
      if (el.dataset.group) { (o[el.name] ||= []); if (el.checked) o[el.name].push(el.value); }
      else o[el.name] = el.checked;
    } else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else if (el.type === 'file') o[el.name] = el.files;
    else o[el.name] = el.value;
  }
  return o;
}

export function errorText(err) {
  const code = err?.code || err?.message || String(err);
  const map = {
    'auth/invalid-credential': 'err_auth_invalid',
    'auth/wrong-password': 'err_auth_invalid',
    'auth/user-not-found': 'err_auth_invalid',
    'auth/email-already-in-use': 'err_email_in_use',
    'auth/weak-password': 'err_weak_password',
    'auth/invalid-email': 'err_invalid_email',
    'auth/network-request-failed': 'err_network',
    'auth/too-many-requests': 'err_too_many',
  };
  const k = map[code] || `err_${code}`;
  const msg = t(k);
  return msg === k ? `${t('err_generic')} (${code})` : msg;
}

export function options(list, selected, { blank = false, labelFn = (x) => x, valueFn = (x) => x } = {}) {
  const sel = Array.isArray(selected) ? selected : [selected];
  return (blank ? `<option value="">${esc(t('select'))}</option>` : '') +
    list.map((x) => `<option value="${esc(valueFn(x))}" ${sel.includes(valueFn(x)) ? 'selected' : ''}>${esc(labelFn(x))}</option>`).join('');
}

const loaded = new Map();
export function loadScript(src) {
  if (!loaded.has(src)) {
    loaded.set(src, new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => res();
      s.onerror = () => { loaded.delete(src); rej(new Error(`load_failed:${src}`)); };
      document.head.appendChild(s);
    }));
  }
  return loaded.get(src);
}

export async function getJsPDF() {
  await loadScript('./jspdf.umd.min.js');
  return window.jspdf.jsPDF;
}

export function download(filename, blobOrText, type = 'text/plain') {
  const blob = blobOrText instanceof Blob ? blobOrText : new Blob([blobOrText], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Read an image file, scale it down and re-encode as JPEG. Returns a data URL. */
export function compressImage(file, { maxSide = 1000, quality = 0.6 } = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image_unreadable')); };
    img.src = url;
  });
}

export function emptyState(icon, title, text, actionHtml = '') {
  return `<div class="empty"><div class="empty-icon" aria-hidden="true">${icon}</div><h3>${esc(title)}</h3><p class="muted">${esc(text)}</p>${actionHtml}</div>`;
}

export function kpi(label, value, sub = '', tone = '') {
  return `<div class="kpi ${tone}"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value)}</div>${sub ? `<div class="kpi-sub">${esc(sub)}</div>` : ''}</div>`;
}

export function table(headers, rows, { empty = t('no_records'), cls = '' } = {}) {
  if (!rows.length) return `<p class="muted pad">${esc(empty)}</p>`;
  return `<div class="table-wrap"><table class="tbl ${cls}"><thead><tr>${headers.map((h) => `<th${h.num ? ' class="num"' : ''}>${esc(h.label ?? h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c, i) => `<td${headers[i]?.num ? ' class="num"' : ''}${headers[i]?.label ? ` data-label="${esc(headers[i].label)}"` : ` data-label="${esc(headers[i])}"`}>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}
