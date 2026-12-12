// Factory Manager Pro: application shell, account/session switching, sync wiring and router.

import { openDB, LocalStore, GUEST_NS, requestPersistence } from './db.js';
import { Repo } from './repo.js';
import { SyncEngine } from './sync.js';
import { loadFirebase, Auth, FirestoreRemote, firebaseReady } from './cloud.js';
import { t, setLang, getLang, applyStaticLabels } from './i18n.js';
import { uuidv4 } from './util.js';
import { $, $$, esc, toast, modal, confirmBox, errorText } from './components.js';
import { destroyAll as destroyCharts } from './charts.js';
import { VIEWS, NAV } from './views.js';

export const S = {
  db: null,
  store: null,
  repo: null,
  sync: null,
  user: null, // { uid, email } or null for guest
  data: null,
  ui: {},
  firebaseConfigured: false,
  route: 'overview',
};
window.FMP = S; // handy for support/debugging in the console

const deviceId = localStorage.getItem('fmp.deviceId') || (() => { const id = uuidv4(); localStorage.setItem('fmp.deviceId', id); return id; })();
S.deviceId = deviceId;

export function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iOS' : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${os} · ${br} · ${deviceId.slice(0, 8)}`;
}

// ------------------------------------------------------------------ theme & language

function applyTheme(theme) {
  const th = theme || localStorage.getItem('fmp.theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = th;
  localStorage.setItem('fmp.theme', th);
  const meta = $('meta[name=theme-color]');
  if (meta) meta.content = th === 'dark' ? '#0b1220' : '#2563eb';
}

export function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  render();
}

export function toggleLang() {
  setLang(getLang() === 'en' ? 'hi' : 'en');
  buildChrome();
  render();
}

// ------------------------------------------------------------------ data & sync

export async function reload() {
  S.data = await S.repo.loadAll();
  return S.data;
}

let syncTimer = null;
export function scheduleSync(delay = 1500, { pull = false } = {}) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => runSync({ pull }), delay);
  updateSyncBadge();
}

export async function runSync({ manual = false, pull = true } = {}) {
  if (!S.sync) return;
  if (!S.sync.remote) { if (manual) toast(t('sync_local_only'), 'info'); return updateSyncBadge(); }
  if (!navigator.onLine) { if (manual) toast(t('sync_offline'), 'info'); return updateSyncBadge(); }
  // Without a live listener (e.g. it dropped) every sync also pulls.
  const sync = S.sync;
  const res = await sync.syncNow({ pull: pull || manual || !sync.unsubs.length });
  if (S.sync !== sync) return; // logged out or switched account meanwhile
  if (res.pulled > 0) { await reload(); render(); }
  if (manual) {
    if (res.error || res.pushed?.errors) toast(t('sync_failed'), 'error');
    else if (res.pushed?.conflicts) toast(t('sync_conflicts'), 'error', 5000);
    else toast(t('sync_done'), 'success');
  }
  updateSyncBadge();
}

export async function updateSyncBadge() {
  const badge = $('#syncBadge');
  if (!badge || !S.sync) return;
  const st = await S.sync.status();
  S.ui.syncStatus = st;
  const label = {
    local: t('sync_state_local'),
    offline: t('sync_state_offline'),
    syncing: t('sync_state_syncing'),
    conflict: `${t('sync_state_conflict')} (${st.counts.conflict})`,
    error: t('sync_state_error'),
    pending: `${t('sync_state_pending')} (${st.counts.total})`,
    synced: t('sync_state_synced'),
  }[st.state];
  badge.textContent = label;
  badge.className = `sync-badge sync-${st.state}`;
  badge.title = st.lastSyncAt ? `${t('last_sync')}: ${new Date(st.lastSyncAt).toLocaleString()}` : t('never_synced');
  const last = $('#lastSync');
  if (last) last.textContent = st.lastSyncAt ? new Date(st.lastSyncAt).toLocaleString() : t('never_synced');
}

/** Run a write operation, then refresh data, re-render and queue a sync. */
export async function act(fn, successMsg) {
  try {
    const out = await fn();
    await reload();
    render();
    if (successMsg) toast(successMsg, 'success');
    scheduleSync();
    return out;
  } catch (e) {
    toast(errorText(e), 'error', 5000);
    throw e;
  }
}

// ------------------------------------------------------------------ accounts

/** Switch the whole app to one account's namespace. Detaches the previous account's listeners first. */
async function openAccount(user) {
  if (S.sync) S.sync.detachLive();
  destroyCharts();
  S.data = null;
  S.ui = {};
  S.user = user;
  const ns = user ? user.uid : GUEST_NS;
  S.store = new LocalStore(S.db, ns, { deviceId, userLabel: user ? user.email : 'guest' });
  S.repo = new Repo(S.store);
  const remote = user && firebaseReady() ? new FirestoreRemote(user.uid) : null;
  S.sync = new SyncEngine(S.store, remote, { onChange: updateSyncBadge, isOnline: () => navigator.onLine });
  localStorage.setItem('fmp.lastAccount', ns);
  await reload();
  showApp();
  if (user) {
    await offerGuestMerge();
    if (navigator.onLine) startLive();
  }
}

/** First full sync, then live cloud listeners. Called after sign-in and whenever we come back online without them. */
function startLive() {
  const sync = S.sync;
  if (!sync?.remote) return;
  runSync({ pull: true }).then(() => {
    if (S.sync !== sync || sync.unsubs.length) return;
    sync.attachLive(async () => { if (S.sync !== sync) return; await reload(); render(); updateSyncBadge(); });
  });
}

async function offerGuestMerge() {
  const guest = new LocalStore(S.db, GUEST_NS);
  const n = await guest.countRecords();
  if (!n || localStorage.getItem(`fmp.guestMerged.${S.user.uid}`)) return;
  const ok = await confirmBox(t('guest_merge_title'), t('guest_merge_text').replace('{n}', n));
  localStorage.setItem(`fmp.guestMerged.${S.user.uid}`, '1');
  if (!ok) return;
  const copied = await S.store.adoptNamespace(GUEST_NS);
  await reload();
  render();
  toast(`${copied} ${t('records_copied')}`, 'success');
  scheduleSync(200);
}

export async function logout() {
  if (!S.store) return showAuth();
  const counts = await S.store.outboxCounts();
  if (counts.total > 0) {
    const ok = await confirmBox(t('logout_unsynced_title'), t('logout_unsynced_text').replace('{n}', counts.total));
    if (!ok) return;
  }
  S.sync?.detachLive();
  destroyCharts();
  // Drop every in-memory reference to the account; its local copy stays in IndexedDB until it has synced.
  S.data = null;
  S.ui = {};
  S.user = null;
  S.sync = null;
  S.store = null;
  S.repo = null;
  localStorage.removeItem('fmp.lastAccount');
  if (firebaseReady()) { try { await Auth.signOut(); } catch { /* offline sign-out still clears local session */ } }
  showAuth();
}

export function useGuest() {
  return openAccount(null);
}

// ------------------------------------------------------------------ auth screen

function showAuth() {
  $('#app').hidden = true;
  const box = $('#auth');
  box.hidden = false;
  const fb = S.firebaseConfigured;
  box.innerHTML = `
    <div class="auth-card">
      <div class="auth-brand"><img src="./icon-192.png" alt="" width="56" height="56"><div><h1>${esc(t('app_name'))}</h1><p class="muted">${esc(t('tagline'))}</p></div></div>
      <div class="auth-tools"><button class="btn btn-sm" data-a="lang">${getLang() === 'en' ? 'हिन्दी' : 'English'}</button><button class="btn btn-sm" data-a="theme">◐</button></div>
      ${fb ? `
      <form id="authForm" novalidate>
        <label class="field"><span>${esc(t('email'))}</span><input type="email" name="email" autocomplete="email" required></label>
        <label class="field"><span>${esc(t('password'))}</span><input type="password" name="password" autocomplete="current-password" minlength="6" required></label>
        <div class="row gap">
          <button class="btn btn-primary grow" type="submit" data-mode="in">${esc(t('sign_in'))}</button>
          <button class="btn grow" type="button" data-a="signup">${esc(t('create_account'))}</button>
        </div>
        <button class="link-btn" type="button" data-a="reset">${esc(t('forgot_password'))}</button>
      </form>
      <div class="divider"><span>${esc(t('or'))}</span></div>` : `<p class="notice">${esc(t('firebase_not_configured'))}</p>`}
      <button class="btn grow full" data-a="guest">${esc(t('use_on_this_device'))}</button>
      <p class="muted small">${esc(t('guest_note'))}</p>
    </div>`;
  const form = $('#authForm', box);
  const creds = () => { const f = new FormData(form); return { email: String(f.get('email') || '').trim(), password: String(f.get('password') || '') }; };
  box.onclick = async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    if (a === 'lang') { setLang(getLang() === 'en' ? 'hi' : 'en'); showAuth(); }
    if (a === 'theme') { applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); }
    if (a === 'guest') useGuest();
    if (a === 'signup') {
      const { email, password } = creds();
      if (!email || password.length < 6) return toast(t('err_auth/weak-password'), 'error');
      try { await Auth.signUp(email, password); } catch (err) { toast(errorText(err), 'error', 5000); }
    }
    if (a === 'reset') {
      const { email } = creds();
      if (!email) return toast(t('err_auth/invalid-email'), 'error');
      try { await Auth.reset(email); toast(t('reset_sent'), 'success'); } catch (err) { toast(errorText(err), 'error'); }
    }
  };
  if (form) form.onsubmit = async (e) => {
    e.preventDefault();
    const { email, password } = creds();
    if (!email || !password) return toast(t('fill_required'), 'error');
    try { await Auth.signIn(email, password); } catch (err) { toast(errorText(err), 'error', 5000); }
  };
}

// ------------------------------------------------------------------ chrome (header, nav)

function buildChrome() {
  document.documentElement.lang = getLang() === 'hi' ? 'hi' : 'en';
  applyStaticLabels();
  const side = $('#sideNav');
  side.innerHTML = NAV.map((n) => `<a href="#/${n.id}" data-route="${n.id}" class="nav-item"><span class="nav-ico" aria-hidden="true">${n.icon}</span><span class="nav-txt">${esc(t(n.label))}</span></a>`).join('');
  const bottom = $('#bottomNav');
  const main = NAV.filter((n) => n.bottom);
  bottom.innerHTML = main.map((n) => `<a href="#/${n.id}" data-route="${n.id}" class="bn-item"><span aria-hidden="true">${n.icon}</span><span>${esc(t(n.short || n.label))}</span></a>`).join('') +
    `<button class="bn-item" id="moreBtn" type="button"><span aria-hidden="true">☰</span><span>${esc(t('more'))}</span></button>`;
  $('#langBtn').textContent = getLang() === 'en' ? 'हिन्दी' : 'EN';
  $('#moreBtn').onclick = () => document.body.classList.toggle('drawer-open');
}

function markActiveNav() {
  $$('[data-route]').forEach((a) => a.classList.toggle('active', a.dataset.route === S.route));
}

function showApp() {
  $('#auth').hidden = true;
  $('#app').hidden = false;
  buildChrome();
  $('#acctLabel').textContent = S.user ? S.user.email : t('guest_mode');
  route();
}

// ------------------------------------------------------------------ router

function route() {
  const id = (location.hash.replace(/^#\/?/, '') || 'overview').split('?')[0];
  S.route = VIEWS[id] ? id : 'overview';
  document.body.classList.remove('drawer-open');
  render();
}

let renderSeq = 0;
export async function render() {
  if (!S.store || $('#app').hidden) return;
  const seq = ++renderSeq;
  const view = VIEWS[S.route];
  markActiveNav();
  if (!S.data) await reload();
  if (seq !== renderSeq) return;
  destroyCharts();
  // A fresh element per render drops every listener the previous view attached.
  const old = $('#view');
  const root = old.cloneNode(false);
  old.replaceWith(root);
  try {
    await view.render(S, root);
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="card"><h2>${esc(t('err_generic'))}</h2><pre class="small">${esc(e.stack || e.message)}</pre></div>`;
  }
  $('#main').focus({ preventScroll: true });
  updateSyncBadge();
}

// ------------------------------------------------------------------ boot

async function loadConfig() {
  try {
    const m = await import('./firebase-config.js');
    const cfg = m.firebaseConfig || m.default;
    if (cfg && cfg.apiKey && !String(cfg.apiKey).startsWith('YOUR_')) return cfg;
  } catch { /* no config file: local-only mode */ }
  return null;
}

async function boot() {
  applyTheme();
  $('#themeBtn').onclick = toggleTheme;
  $('#langBtn').onclick = toggleLang;
  $('#syncBtn').onclick = () => runSync({ manual: true });
  $('#syncBadge').onclick = () => { location.hash = '#/settings'; };
  $('#logoutBtn').onclick = logout;
  $('#sidebarToggle').onclick = () => { document.body.classList.toggle('sidebar-collapsed'); localStorage.setItem('fmp.sidebar', document.body.classList.contains('sidebar-collapsed') ? 'c' : ''); };
  if (localStorage.getItem('fmp.sidebar') === 'c') document.body.classList.add('sidebar-collapsed');
  $('#drawerShade').onclick = () => document.body.classList.remove('drawer-open');
  window.addEventListener('hashchange', route);
  window.addEventListener('online', () => {
    updateSyncBadge();
    if (S.sync?.remote && !S.sync.unsubs.length) startLive();
    else scheduleSync(300, { pull: true });
  });
  window.addEventListener('offline', updateSyncBadge);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleSync(500, { pull: true }); });
  // Retry queued changes every minute; reads nothing from the cloud when there is nothing to push.
  setInterval(async () => {
    if (!S.sync?.remote || !navigator.onLine) return;
    const c = await S.store?.outboxCounts();
    if (!c) return;
    if (c.total - c.conflict > 0) runSync({ pull: false });
  }, 60000);
  window.addEventListener('beforeunload', (e) => {
    const st = S.ui.syncStatus;
    if (st && S.sync?.remote && st.counts.total > 0 && navigator.onLine) { e.preventDefault(); e.returnValue = ''; }
  });

  try {
    S.db = await openDB();
  } catch (e) {
    document.body.innerHTML = `<div class="fatal"><h1>Factory Manager Pro</h1><p>${esc(t('err_no_indexeddb'))}</p><p class="small">${esc(e.message)}</p></div>`;
    return;
  }
  requestPersistence().then((ok) => { S.persistent = ok; });

  const cfg = await loadConfig();
  if (cfg) {
    try {
      await loadFirebase(cfg);
      S.firebaseConfigured = true;
    } catch (e) {
      console.warn('Firebase failed to load', e);
    }
  }

  const last = localStorage.getItem('fmp.lastAccount');
  if (S.firebaseConfigured) {
    let first = true;
    Auth.onChange(async (u) => {
      if (u) {
        if (S.user?.uid !== u.uid) await openAccount({ uid: u.uid, email: u.email || '' });
      } else if (first && last === GUEST_NS) {
        await openAccount(null);
      } else if (S.user) {
        // Signed out elsewhere (or token revoked): leave this account immediately.
        S.sync?.detachLive();
        S.user = null;
        S.data = null;
        S.ui = {};
        S.sync = null;
        S.store = null;
        S.repo = null;
        showAuth();
      } else if (first) {
        showAuth();
      }
      first = false;
    });
  } else if (last === GUEST_NS) {
    await openAccount(null);
  } else {
    showAuth();
  }

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) toast(t('update_ready'), 'info', 8000);
        });
      });
    }).catch((e) => console.warn('SW registration failed', e));
  }
}

boot();
export { modal };
