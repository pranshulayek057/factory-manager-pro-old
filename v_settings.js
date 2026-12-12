import { t, getLang } from './i18n.js';
import { LABOUR_CATEGORY } from './ledger.js';
import { exportBackup, mergeRestore, validateBackup } from './backup.js';
import { todayISO } from './util.js';
import { esc, table, modal, toast, download, confirmBox, compressImage, $ } from './components.js';
import { pageHead } from './common.js';
import { act, reload, render, runSync, logout, toggleLang, toggleTheme, deviceLabel, S as APP } from './app.js';

export const APP_VERSION = '1.0.0';

function lines(arr) {
  return (arr || []).join('\n');
}
function parseLines(s) {
  return [...new Set(String(s || '').split(/\n|,/).map((x) => x.trim()).filter(Boolean))];
}

export async function renderSettings(S, root) {
  const st = S.data.settings;
  const status = await S.sync.status();
  const outbox = await S.store.outboxAll();
  const conflicts = outbox.filter((o) => o.status === 'conflict');
  const errors = outbox.filter((o) => o.status === 'error');
  let usage = '';
  try {
    const e = await navigator.storage?.estimate?.();
    if (e) usage = `${(e.usage / 1048576).toFixed(1)} MB / ${(e.quota / 1048576).toFixed(0)} MB`;
  } catch { /* ignore */ }
  const audit = await S.repo.auditLog(100);
  root.innerHTML = `
    ${pageHead(t('nav_settings'))}
    <section class="card" id="acct">
      <h2>${esc(t('account_sync'))}</h2>
      <div class="info-grid">
        <div><span class="muted small">${esc(t('account'))}</span><strong>${esc(S.user ? S.user.email : t('guest_mode'))}</strong></div>
        <div><span class="muted small">${esc(t('this_device'))}</span><strong>${esc(deviceLabel())}</strong></div>
        <div><span class="muted small">${esc(t('sync_status'))}</span><strong class="sync-${status.state}">${esc(t(`sync_state_${status.state}`))}</strong></div>
        <div><span class="muted small">${esc(t('last_sync'))}</span><strong id="lastSync">${esc(status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString() : t('never_synced'))}</strong></div>
        <div><span class="muted small">${esc(t('waiting_to_sync'))}</span><strong>${status.counts.total}</strong></div>
        <div><span class="muted small">${esc(t('storage'))}</span><strong>${esc(usage || '-')} ${S.persistent ? '· 🔒 ' + esc(t('persistent')) : ''}</strong></div>
      </div>
      ${!S.user ? `<p class="notice">${esc(APP.firebaseConfigured ? t('guest_sync_hint') : t('firebase_not_configured'))}</p>` : ''}
      ${status.lastError ? `<p class="notice bad">${esc(t('last_error'))}: ${esc(status.lastError)}</p>` : ''}
      <div class="row gap wrap">
        ${S.user ? `<button class="btn btn-primary" id="syncNow">⟳ ${esc(t('sync_now'))}</button>` : ''}
        <button class="btn" id="logout2">${esc(S.user ? t('logout') : t('switch_account'))}</button>
        <button class="btn btn-ghost-danger" id="clearLocal">${esc(t('remove_local_copy'))}</button>
      </div>
      ${errors.length ? `<h3>${esc(t('sync_errors'))}</h3>${table([t('collection'), t('record'), t('attempts'), t('error')], errors.map((o) => [esc(o.col), `<code>${esc(o.docId.slice(0, 18))}</code>`, String(o.attempts), esc(o.lastError)]))}` : ''}
      ${conflicts.length ? `<h3>${esc(t('conflicts'))}</h3><p class="muted small">${esc(t('conflict_explain'))}</p>
        <div class="conflicts">${(await Promise.all(conflicts.map(async (o) => {
          const mine = await S.store.get(o.col, o.docId);
          const theirs = o.conflict?.remote || {};
          return `<div class="conflict"><div><strong>${esc(o.col)}</strong> · <code>${esc(o.docId.slice(0, 18))}</code></div>
            <div class="grid-2 small"><div><em>${esc(t('this_device_version'))}</em><pre>${esc(summary(mine))}</pre><span class="muted">${esc(mine?.updatedAt || '')} · ${esc(mine?.updatedBy || '')}</span></div>
            <div><em>${esc(t('cloud_version'))}</em><pre>${esc(summary(theirs))}</pre><span class="muted">${esc(theirs.updatedAt || '')} · ${esc(theirs.updatedBy || '')}</span></div></div>
            <div class="row gap"><button class="btn btn-sm" data-keep="mine" data-key="${esc(o.key)}">${esc(t('keep_mine'))}</button><button class="btn btn-sm" data-keep="cloud" data-key="${esc(o.key)}">${esc(t('keep_cloud'))}</button></div></div>`;
        }))).join('')}</div>` : ''}
    </section>

    <form class="card" id="profile">
      <h2>${esc(t('factory_profile'))}</h2>
      <div class="form-grid">
        <label class="field"><span>${esc(t('factory_name'))}</span><input name="factoryName" value="${esc(st.factoryName)}" maxlength="80"></label>
        <label class="field"><span>${esc(t('phone'))}</span><input name="factoryPhone" value="${esc(st.factoryPhone)}" maxlength="30"></label>
        <label class="field span-2"><span>${esc(t('address'))}</span><input name="factoryAddress" value="${esc(st.factoryAddress)}" maxlength="160"></label>
        <label class="field"><span>${esc(t('logo'))}</span><input type="file" name="logo" accept="image/*"></label>
        <div class="field">${st.logo ? `<img src="${st.logo}" alt="logo" class="logo-prev"> <button type="button" class="btn btn-sm" id="rmLogo">${esc(t('remove'))}</button>` : `<span class="muted small">${esc(t('no_logo'))}</span>`}</div>
      </div>
      <div class="row gap end"><button class="btn btn-primary" type="submit">${esc(t('save'))}</button></div>
    </form>

    <form class="card" id="lists">
      <h2>${esc(t('lists_title'))}</h2><p class="muted small">${esc(t('lists_hint'))}</p>
      <div class="form-grid three">
        ${[['departments', 'departments'], ['categories', 'work_categories'], ['units', 'units'], ['attendanceStatuses', 'attendance_statuses'], ['factoryExpenseCategories', 'factory_expense_categories'], ['personalExpenseCategories', 'personal_expense_categories']]
          .map(([k, label]) => `<label class="field"><span>${esc(t(label))}</span><textarea name="${k}" rows="6">${esc(lines(st[k]))}</textarea></label>`).join('')}
      </div>
      <div class="row gap end"><button class="btn btn-primary" type="submit">${esc(t('save'))}</button></div>
    </form>

    <section class="card">
      <h2>${esc(t('backup_restore'))}</h2>
      <ol class="steps small">${['backup_step1', 'backup_step2', 'backup_step3', 'backup_step4'].map((k) => `<li>${esc(t(k))}</li>`).join('')}</ol>
      <div class="row gap wrap">
        <button class="btn btn-primary" id="bkExport">⬇ ${esc(t('export_backup'))}</button>
        <label class="btn" for="bkFile">⬆ ${esc(t('restore_merge'))}</label><input type="file" id="bkFile" accept="application/json,.json" hidden>
      </div>
      <p class="muted small">${esc(t('last_backup'))}: ${esc(localStorage.getItem(`fmp.lastBackup.${S.store.ns}`) || t('never'))}</p>
    </section>

    <section class="card">
      <h2>${esc(t('preferences'))}</h2>
      <div class="row gap wrap">
        <button class="btn" id="prefLang">🌐 ${getLang() === 'en' ? 'हिन्दी' : 'English'}</button>
        <button class="btn" id="prefTheme">◐ ${esc(t(document.documentElement.dataset.theme === 'dark' ? 'light_mode' : 'dark_mode'))}</button>
      </div>
    </section>

    <section class="card">
      <h2>${esc(t('audit_log'))}</h2>
      ${table([t('when'), t('record'), t('action'), t('reason'), t('by')], audit.map((a) => [esc(new Date(a.at).toLocaleString()), esc(t(`ent_${a.entity}`) === `ent_${a.entity}` ? a.entity : t(`ent_${a.entity}`)), esc(t(`act_${a.action}`) === `act_${a.action}` ? a.action : t(`act_${a.action}`)), esc(a.reason || ''), esc(a.by || '')]), { empty: t('no_edits_yet') })}
    </section>

    <section class="card small muted">
      <p>Factory Manager Pro v${APP_VERSION} · ${esc(t('about_text'))}</p>
    </section>`;

  const $r = (s) => $(s, root);
  if ($r('#syncNow')) $r('#syncNow').onclick = async () => { await runSync({ manual: true }); render(); };
  $r('#logout2').onclick = logout;
  $r('#prefLang').onclick = toggleLang;
  $r('#prefTheme').onclick = toggleTheme;
  $r('#clearLocal').onclick = async () => {
    const c = await S.store.outboxCounts();
    if (c.total > 0) return toast(t('err_unsynced_items'), 'error', 6000);
    if (!S.user) {
      const ok = await confirmBox(t('remove_local_copy'), t('remove_guest_warning'));
      if (!ok) return;
    } else {
      const ok = await confirmBox(t('remove_local_copy'), t('remove_local_text'));
      if (!ok) return;
    }
    await S.store.clearLocal();
    toast(t('local_removed'), 'success');
    await logout();
  };
  root.onclick = async (e) => {
    const k = e.target.closest('[data-keep]');
    if (!k) return;
    if (k.dataset.keep === 'mine') await S.store.resolveKeepMine(k.dataset.key);
    else await S.store.resolveKeepCloud(k.dataset.key);
    await reload();
    await runSync();
    render();
  };
  const rm = $r('#rmLogo');
  if (rm) rm.onclick = () => act(() => S.repo.saveSettings({ logo: '' }), t('saved'));
  $r('#profile').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    let logo = st.logo;
    if (f.logo.files[0]) logo = await compressImage(f.logo.files[0], { maxSide: 256, quality: 0.8 });
    await act(() => S.repo.saveSettings({ factoryName: f.factoryName.value.trim(), factoryPhone: f.factoryPhone.value.trim(), factoryAddress: f.factoryAddress.value.trim(), logo }), t('saved'));
  };
  $r('#lists').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    const patch = {};
    for (const k of ['departments', 'categories', 'units', 'attendanceStatuses', 'factoryExpenseCategories', 'personalExpenseCategories']) patch[k] = parseLines(f[k].value);
    if (!patch.factoryExpenseCategories.includes(LABOUR_CATEGORY)) patch.factoryExpenseCategories.push(LABOUR_CATEGORY);
    for (const s of ['Present', 'Absent']) if (!patch.attendanceStatuses.includes(s)) patch.attendanceStatuses.unshift(s);
    if (!patch.units.length) patch.units = ['pieces'];
    await act(() => S.repo.saveSettings(patch), t('saved'));
  };
  $r('#bkExport').onclick = async () => {
    const b = await exportBackup(S.store);
    download(`factory-manager-pro-backup_${todayISO()}.json`, JSON.stringify(b), 'application/json');
    localStorage.setItem(`fmp.lastBackup.${S.store.ns}`, new Date().toLocaleString());
    toast(t('backup_done'), 'success');
  };
  $r('#bkFile').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let obj;
    try {
      obj = JSON.parse(await file.text());
      validateBackup(obj);
    } catch (err) {
      return toast(`${t('err_backup_format_invalid')} (${err.message})`, 'error', 6000);
    }
    const ok = await modal({
      title: t('restore_merge'),
      body: `<p>${esc(t('restore_confirm'))}</p>${table([t('collection'), { label: t('records'), num: true }], Object.entries(obj.counts || {}).map(([k, v]) => [esc(k), String(v)]))}<p class="muted small">${esc(t('exported_at'))}: ${esc(obj.exportedAt || '')}</p>`,
      submitLabel: t('restore_merge'),
    });
    if (!ok) return;
    const res = await act(() => mergeRestore(S.store, obj));
    toast(`${t('restored')}: +${res.added} · ↻${res.updated} · =${res.skipped}`, 'success', 6000);
  };
}

function summary(r) {
  if (!r) return '';
  const pick = ['name', 'workerName', 'date', 'status', 'category', 'qty', 'amountPaise', 'totalPaise', 'mode', 'type', 'notes'];
  return pick.filter((k) => r[k] !== undefined && r[k] !== '').map((k) => `${k}: ${k.endsWith('Paise') ? (r[k] / 100).toFixed(2) : r[k]}`).join('\n');
}
