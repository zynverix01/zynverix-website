// Zynverix POS — frontend
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }, del: (k) => { try { localStorage.removeItem(k); } catch {} } };

const state = { token: store.get('pos_token'), user: null, settings: null, items: [], cat: 'All', order: null, back: 'tables', whTab: 'stock', staffTab: 'payroll' };
const fmt = (n) => Number(n || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 });
const money = (n) => `${Number(n) < 0 ? '−' : ''}${state.settings?.currency || 'Rs'} ${Math.round(Math.abs(Number(n) || 0)).toLocaleString('en-PK')}`;
const pad = (n) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const thisMonth = () => today().slice(0, 7);
const monthName = (m) => new Date(m + '-01T00:00:00').toLocaleString('en-US', { month: 'long', year: 'numeric' });
const TYPE_LABEL = { dine_in: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' };
const STATUS_LABEL = { preparing: 'Preparing', ready: 'Ready for pickup', out_for_delivery: 'Out for delivery', delivered: 'Delivered' };
const ROLE_LABEL = { admin: 'Admin (owner)', manager: 'Manager', cashier: 'Cashier', waiter: 'Waiter', delivery: 'Delivery & Takeaway', rider: 'Rider', kitchen: 'Kitchen', warehouse: 'Warehouse' };
const NEW_ROLES = ['admin', 'cashier', 'waiter', 'delivery', 'warehouse']; // the roles a new login can get
const tile = (k, v, cls = '') => `<div class="tile ${cls}"><div class="k">${k}</div><div class="v">${v}</div></div>`;

const M = ['admin', 'manager'];
// [view, label, roles, feature needed in the Zynverix plan]
// [view, label, roles, feature, section]
const NAV = [
  ['dashboard', 'Dashboard', M, null, 'Today'],
  ['live', 'Live view', M, 'live_dashboard', 'Today'],
  ['tables', 'Tables (dine-in)', [...M, 'cashier', 'waiter'], null, 'Today'],
  ['board', 'Delivery & Takeaway', [...M, 'delivery', 'cashier', 'waiter'], 'takeaway_delivery', 'Today'],
  ['orders', 'All orders', M, null, 'Today'],
  ['menu', 'Menu', M, null, 'Menu & stock'],
  ['warehouse', 'Warehouse', [...M, 'warehouse', 'kitchen'], 'inventory', 'Menu & stock'],
  ['sales', 'Sales report', M, null, 'Money'],
  ['cash', 'Day closing', M, 'cash', 'Money'],
  ['expenses', 'Expenses', M, 'expenses', 'Money'],
  ['staff', 'Staff & salaries', ['admin'], 'staff', 'Money'],
  ['report', 'Monthly report', M, 'monthly_report', 'Money'],
  ['audit', 'Activity log', M, 'audit', 'Money'],
  ['users', 'Staff logins', ['admin'], null, 'Setup'],
  ['settings', 'Settings & license', ['admin'], null, 'Setup'],
];
const HOME = { admin: 'dashboard', manager: 'dashboard', cashier: 'tables', waiter: 'tables', delivery: 'board', rider: 'rider', kitchen: 'kitchen', warehouse: 'warehouse' };
const hasF = (f) => !f || (state.license && ['active', 'grace', 'trial'].includes(state.license.status) && state.license.features.includes(f));

async function api(method, url, body) {
  const res = await fetch(url, {
    method, headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/login') { logoutLocal(); throw new Error(data.error || 'Please log in'); }
  if (!res.ok) { const err = new Error(data.error || 'Something went wrong'); err.code = data.code; if (data.code === 'LICENSE') licenseBanner(true); throw err; }
  return data;
}
let toastT;
function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastT); toastT = setTimeout(() => (t.className = 'toast'), 2800);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

// ---------------- dialogs (replace confirm/prompt) ----------------
function dlg({ title, msg = '', fields = [], ok = 'OK', danger = false, html = '', onRender }) {
  return new Promise((resolve) => {
    const m = $('#dlg');
    const field = (f) => {
      if (f.type === 'select') return `<label>${esc(f.label)}<select name="${f.name}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(f.value ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
      return `<label>${esc(f.label)}<input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${f.step ? `step="${f.step}"` : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}></label>`;
    };
    m.innerHTML = `<form class="dlg-card"><h3>${esc(title)}</h3>${msg ? `<p>${esc(msg)}</p>` : ''}${html}${fields.map(field).join('')}
      <div class="dlg-actions"><button type="button" class="btn ghost" data-x>Back</button><button data-ok class="btn ${danger ? 'danger' : 'primary'}">${esc(ok)}</button></div></form>`;
    m.classList.remove('hidden');
    const f = $('form', m);
    const done = (v) => { m.classList.add('hidden'); m.innerHTML = ''; resolve(v); };
    $('[data-x]', m).onclick = () => done(null);
    f.onsubmit = (e) => { e.preventDefault(); done(fields.length || html ? Object.fromEntries(new FormData(f).entries()) : true); };
    onRender && onRender(f);
    ($('input:not([type=hidden]),select', f) || $('[data-ok]', f)).focus();
  });
}

// ---------------- auth ----------------
function logoutLocal() {
  state.token = null; state.user = null; store.del('pos_token'); clearInterval(state.onlineTimer);
  $('#appView').classList.add('hidden'); $('#loginView').classList.remove('hidden');
}
// "Who's working?": pick your role, then your name, then type your password
const ROLE_ICON = { admin: '👑', manager: '🧑‍💼', cashier: '💵', waiter: '🍽️', delivery: '🛵', kitchen: '👨‍🍳', warehouse: '📦', rider: '🏍️' };
const ROLE_ORDER = ['cashier', 'waiter', 'delivery', 'warehouse', 'admin', 'manager', 'kitchen', 'rider'];
const loginUI = (() => {
  let users = [], chosen = null, manual = false;
  const steps = (k) => { ['Role', 'User', 'Pass'].forEach((x) => $('#lgStep' + x).classList.toggle('hidden', x !== k)); $('#lgErr').textContent = ''; };
  const initials = (n) => String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const pass = (u) => { chosen = u; manual = !u; steps('Pass');
    $('#lgUserWrap').classList.toggle('hidden', !manual); $('#lgAvatar').textContent = u ? initials(u.full_name) : '?';
    $('#lgMeName').textContent = u ? u.full_name : 'Sign in'; $('#lgMeRole').textContent = u ? ROLE_LABEL[u.role] : 'with your username';
    setTimeout(() => (manual ? $('#lgUser') : $('#lgPass')).focus(), 30); };
  const pickRole = (role) => { const list = users.filter((u) => u.role === role);
    if (list.length === 1) return pass(list[0]);
    steps('User'); $('#lgRoleTitle').textContent = `${ROLE_LABEL[role]}: who are you?`;
    $('#lgPeople').innerHTML = list.map((u) => `<button type="button" class="person" data-u="${esc(u.username)}"><span class="lg-avatar">${esc(initials(u.full_name))}</span>${esc(u.full_name)}</button>`).join('');
    $$('#lgPeople [data-u]').forEach((b) => (b.onclick = () => pass(users.find((u) => u.username === b.dataset.u)))); };
  const show = async () => {
    try { users = await (await fetch('/api/public/login-users')).json(); } catch { users = []; }
    if (!Array.isArray(users) || !users.length) return pass(null);
    const roles = ROLE_ORDER.filter((r) => users.some((u) => u.role === r));
    $('#lgRoles').innerHTML = roles.map((r) => `<button type="button" class="role" data-r="${r}"><span>${ROLE_ICON[r] || '👤'}</span>${esc(ROLE_LABEL[r])}</button>`).join('');
    $$('#lgRoles [data-r]').forEach((b) => (b.onclick = () => pickRole(b.dataset.r)));
    steps('Role');
  };
  $('#lgBack').onclick = () => show();
  $('#lgManual').onclick = () => pass(null);
  // sign in with another account: this restaurant is saved (on this PC and online) and the sign-in screen opens
  {
    const card = (on) => { $('#loginForm').classList.toggle('hidden', on); $('#soCard').classList.toggle('hidden', !on); };
    fetch('/api/public/backup-status').then((r) => r.json()).then((b) => {
      if (b && b.ok && b.at) $('#lgSaved').textContent = '✓ Saved to your account ' + new Date(b.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }).catch(() => {});
    $('#lgOther').onclick = async () => {
      if (window.DEMO) return toast('Not in the demo. Use "Reset demo" at the bottom instead.', true);
      let b = {}; try { b = await fetch('/api/public/backup-status').then((r) => r.json()); } catch {}
      $('#soMsg').innerHTML = `<b>${esc(b.restaurant || 'This restaurant')}</b> is kept safe. It comes back when you sign in${b.email ? ` with <b>${esc(b.email)}</b>` : ''} again.`;
      $('#soErr').textContent = ''; card(true);
    };
    $('#soBack').onclick = () => card(false);
    $('#soGo').onclick = async () => {
      $('#soErr').textContent = ''; const btn = $('#soGo'); btn.disabled = true; btn.textContent = 'Saving…';
      try {
        const r = await fetch('/api/public/sign-out', { method: 'POST' });
        const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Could not sign out');
        localStorage.removeItem('pos_token');
        for (let i = 0; i < 60; i++) { await new Promise((ok) => setTimeout(ok, 1000)); // wait until the sign-in screen is ready
          try { const x = await fetch('/api/public/setup', { cache: 'no-store' }).then((y) => y.json()); if (x && x.needs_setup === true) { location.reload(); return; } } catch { /* restarting */ } }
        location.reload();
      } catch (e) { $('#soErr').textContent = e.message; btn.disabled = false; btn.textContent = 'Continue'; }
    };
  }
  // owner forgot the password: Zynverix account sign-in, or a code for the account's mobile number
  {
    let c = null, pollT = null;
    const card = (on) => { $('#loginForm').classList.toggle('hidden', on); $('#fpCard').classList.toggle('hidden', !on); };
    const step = (id) => ['fpStart', 'fpWait', 'fpCode', 'fpNew'].forEach((x) => $('#' + x).classList.toggle('hidden', x !== id));
    const err = (m) => { $('#fpErr').textContent = m || ''; };
    const call = async (method, url, body) => { const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Something went wrong'); return d; };
    const begin = async () => { if (!c) { const d = await call('POST', '/api/public/owner-reset/start'); c = d.code; $('#fpLink').href = d.url; begin.d = d; } return begin.d; };
    const approved = (d) => { clearInterval(pollT); $('#fpUser').innerHTML = d.owners.map((o) => `<option value="${esc(o.username)}">${esc(o.full_name)} (${esc(o.username)})</option>`).join(''); step('fpNew'); $('#fpPw').focus(); };
    $('#lgForgot').onclick = () => { if (window.DEMO) return toast('In the demo the owner logs in as admin / admin123', true); c = null; err(); step('fpStart'); card(true); };
    $('#fpBack').onclick = () => { clearInterval(pollT); card(false); };
    $('#fpAcct').onclick = async () => { err(); try { const d = await begin(); window.open(d.url, '_blank'); step('fpWait');
      clearInterval(pollT); pollT = setInterval(async () => { try { const r = await call('GET', '/api/public/owner-reset/poll?c=' + c); if (r.status === 'approved') approved(r); } catch (e) { clearInterval(pollT); err(e.message); step('fpStart'); } }, 2500);
    } catch (e) { err(e.message); } };
    $('#fpSms').onclick = async () => { err(); try { await begin(); const d = await call('POST', '/api/public/owner-reset/otp', { c });
      $('#fpCodeMsg').innerHTML = d.sent === false ? `We could not send the email right now. Contact Zynverix and we will give you the code. It works for 30 minutes.`
        : `We emailed a 6-digit code to <b>${esc(d.email_hint)}</b>, the email of your online account. Check your inbox (and spam), then type it here. It works for 30 minutes.`;
      step('fpCode'); $('#fpOtp').focus(); } catch (e) { err(e.message); } };
    $('#fpOtpGo').onclick = async () => { err(); try { approved(await call('POST', '/api/public/owner-reset/verify', { c, otp: $('#fpOtp').value })); } catch (e) { err(e.message); } };
    $('#fpSave').onclick = async () => { err(); if ($('#fpPw').value !== $('#fpPw2').value) return err('The two passwords are not the same');
      try { const r = await call('POST', '/api/public/owner-reset/set', { c, username: $('#fpUser').value, password: $('#fpPw').value });
        toast(`Password changed. Log in as ${r.full_name}.`); card(false); c = null; } catch (e) { err(e.message); } };
  }
  return { show, user: () => (manual ? $('#lgUser').value : chosen?.username || '') };
})();
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#lgErr').textContent = '';
  try {
    const r = await api('POST', '/api/login', { username: loginUI.user(), password: $('#lgPass').value });
    state.token = r.token; store.set('pos_token', r.token); $('#lgPass').value = ''; await boot();
  } catch (err) { $('#lgErr').textContent = err.message; }
});
$('#btnLogout').onclick = guard(async () => { await api('POST', '/api/logout').catch(() => {}); logoutLocal(); preLogin(); });
$('#btnPw').onclick = guard(async () => {
  const r = await dlg({ title: 'Change password', fields: [{ name: 'o', label: 'Current password', type: 'password' }, { name: 'n', label: 'New password', type: 'password' }], ok: 'Save' });
  if (!r || !r.o || !r.n) return;
  await api('POST', '/api/me/password', { old_password: r.o, new_password: r.n }); toast('Password changed');
});

// ---------------- restaurant branding: logo, name and colour scheme ----------------
const PRESETS = [
  { id: 'zynverix', name: 'Zynverix purple', primary: '#4b2fe0', sidebar: '#17123a', highlight: '#2ee6a6', accent: '#ff7a45' },
  { id: 'crimson', name: 'Fast food red', primary: '#d32f2f', sidebar: '#2a0d0d', highlight: '#ffc107', accent: '#ff7043' },
  { id: 'royal', name: 'Royal blue', primary: '#1f4fd1', sidebar: '#0f1d4d', highlight: '#f7d117', accent: '#f26a1b' },
  { id: 'emerald', name: 'Emerald green', primary: '#0f8a5f', sidebar: '#0b2b22', highlight: '#ffd54f', accent: '#ff8a3d' },
  { id: 'saffron', name: 'Saffron orange', primary: '#e8590c', sidebar: '#1f1b18', highlight: '#ffd43b', accent: '#c2410c' },
  { id: 'maroon', name: 'Desi maroon', primary: '#8e1b3a', sidebar: '#2b0a14', highlight: '#f0b429', accent: '#e0622b' },
  { id: 'teal', name: 'Café teal', primary: '#0e7c86', sidebar: '#0c2a30', highlight: '#ffcf5c', accent: '#ff7b54' },
  { id: 'gold', name: 'Black & gold', primary: '#a87b06', sidebar: '#111111', highlight: '#f4c430', accent: '#d4572a' },
  { id: 'berry', name: 'Bakery berry', primary: '#c2185b', sidebar: '#2d0b1d', highlight: '#ffc1d6', accent: '#ff8a65' },
];
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbHex = (r) => '#' + r.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
const lum = (h) => { const c = hexRgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const onColor = (h) => (lum(h) > 0.45 ? '#141a33' : '#ffffff');
const shade = (h, f) => rgbHex(hexRgb(h).map((v) => (f < 0 ? v * (1 + f) : v + (255 - v) * f)));
function applyTheme(t) {
  if (!t || !t.primary) return;
  const r = document.documentElement.style, darkSide = lum(t.sidebar) < 0.35;
  r.setProperty('--blue', t.primary); r.setProperty('--blue-d', shade(t.primary, -0.25)); r.setProperty('--on-blue', onColor(t.primary));
  r.setProperty('--navy', t.sidebar); r.setProperty('--side-ink', darkSide ? '#eef0fb' : '#141a33'); r.setProperty('--side-muted', darkSide ? 'rgba(238,240,251,.72)' : 'rgba(20,26,51,.7)');
  r.setProperty('--side-hover', darkSide ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.06)');
  r.setProperty('--yellow', t.highlight); r.setProperty('--on-yellow', onColor(t.highlight));
  r.setProperty('--orange', t.accent); r.setProperty('--on-orange', onColor(t.accent));
  r.setProperty('--tint', shade(t.primary, 0.9));
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t.sidebar;
}
const themeFromSettings = (s) => ({ primary: s.theme_primary, sidebar: s.theme_sidebar, highlight: s.theme_highlight, accent: s.theme_accent });
function applyBranding(s) {
  applyTheme(themeFromSettings(s));
  document.title = s.restaurant_name ? `${s.restaurant_name} · POS` : 'Zynverix POS';
  const fav = document.querySelector('link[rel=icon]'); if (fav) fav.href = s.logo || 'zynverix.svg';
}
// shrink an uploaded logo to at most 320 px so it stays small (receipts, screens, online menu)
const readLogo = (file) => new Promise((res, rej) => {
  if (!file.type.startsWith('image/')) return rej(new Error('Choose a picture file (PNG or JPG)'));
  const img = new Image(), url = URL.createObjectURL(file);
  img.onload = () => { const k = Math.min(1, 320 / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
    const png = c.toDataURL('image/png'); res(png.length < 380000 ? png : c.toDataURL('image/jpeg', 0.85)); };
  img.onerror = () => rej(new Error('That picture could not be read'));
  img.src = url;
});
// the most common strong colour in the logo, for "take colours from my logo"
function logoColours(src) {
  return new Promise((res) => { const img = new Image(); img.onload = () => {
    const c = document.createElement('canvas'); c.width = c.height = 48; const g = c.getContext('2d'); g.drawImage(img, 0, 0, 48, 48);
    const d = g.getImageData(0, 0, 48, 48).data, bins = {};
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 200) continue; const [r, gg, b] = [d[i], d[i + 1], d[i + 2]], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
      if (mx - mn < 40 || mx < 50 || mn > 225) continue; const k = [r, gg, b].map((v) => Math.round(v / 32) * 32).join(','); bins[k] = (bins[k] || 0) + 1; }
    const top = Object.entries(bins).sort((a, b) => b[1] - a[1])[0]; if (!top) return res(null);
    const main = rgbHex(top[0].split(',').map(Number)), primary = lum(main) > 0.5 ? shade(main, -0.35) : main;
    res({ primary, sidebar: shade(primary, -0.75), highlight: lum(main) > 0.4 ? main : shade(main, 0.55), accent: shade(primary, 0.25) }); };
    img.onerror = () => res(null); img.src = src; });
}
function brandPreview(el, name, logo, t) {
  el.innerHTML = `<div class="pv" style="--pv-p:${t.primary};--pv-s:${t.sidebar};--pv-h:${t.highlight};--pv-a:${t.accent};--pv-hi:${onColor(t.highlight)};--pv-si:${lum(t.sidebar) < 0.35 ? '#eef0fb' : '#141a33'};--pv-pi:${onColor(t.primary)}">
    <div class="pv-side"><div class="pv-brand"><img src="${esc(logo || 'zynverix.svg')}" alt=""><b>${esc(name || 'Your restaurant')}</b></div>
      <div class="pv-nav on">Dashboard</div><div class="pv-nav">Tables</div><div class="pv-nav">Kitchen</div><div class="pv-nav">Menu</div></div>
    <div class="pv-main"><div class="pv-title">Today</div><div class="pv-tiles"><div class="pv-tile hl">Rs 48,250</div><div class="pv-tile">126 orders</div></div>
      <div class="pv-btns"><span class="pv-btn">Pay</span><span class="pv-btn2">+ Add</span></div></div></div>`;
}

async function boot() {
  if (!state.token) return preLogin();
  try {
    state.user = await api('GET', '/api/me');
    [state.settings, state.license] = await Promise.all([api('GET', '/api/settings'), api('GET', '/api/license')]);
    state.items = ['warehouse', 'rider'].includes(state.user.role) ? [] : await api('GET', '/api/items');
  } catch { return; }
  $$('.view').forEach((v) => { if (v.id !== 'view-order') { v.innerHTML = ''; delete v.dataset.ready; } });
  $('#loginView').classList.add('hidden'); $('#setupView').classList.add('hidden'); $('#appView').classList.remove('hidden');
  // the user's name once; the role only when the name doesn't already say it
  const roleL = ROLE_LABEL[state.user.role], nm = (state.user.full_name || '').trim() || roleL;
  $('#whoName').textContent = nm; $('#whoRole').textContent = roleL;
  $('#whoRole').classList.toggle('hidden', nm.toLowerCase().includes(roleL.toLowerCase()) || roleL.toLowerCase().includes(nm.toLowerCase()));
  $('#brandName').textContent = state.settings.restaurant_name;
  $('#brandLogo').src = state.settings.logo || 'zynverix.svg';
  $('#brandSub').textContent = state.settings.address || '';
  applyBranding(state.settings);
  const navItems = NAV.filter(([, , roles, f]) => roles.includes(state.user.role) && hasF(f));
  const showSec = new Set(navItems.map((n) => n[4])).size > 1;
  $('#nav').innerHTML = navItems.map(([v, l, , , sec], i) => (showSec && (i === 0 || navItems[i - 1][4] !== sec) ? `<div class="navsec">${sec}</div>` : '') + `<button data-view="${v}">${l}</button>`).join('');
  $$('#nav button').forEach((b) => (b.onclick = () => show(b.dataset.view)));
  licenseBanner();
  startOnlinePoll();
  const home = HOME[state.user.role];
  show($(`#nav button[data-view="${home}"]`) ? home : $('#nav button')?.dataset.view || 'orders');
}
// Shown on top of every screen when the trial or subscription is ending, has ended, or the plan lacks a page
function licenseBanner(force) {
  const L = state.license, el = $('#licBanner'); if (!el || !L) return;
  let msg = '', cls = '';
  if (['expired', 'revoked', 'none'].includes(L.status) || force) { msg = L.status === 'revoked' ? 'This license was cancelled by Zynverix. Contact support.' : 'Your Zynverix subscription has ended. You can still see your data, but new orders are blocked until you renew.'; cls = 'bad'; }
  if (L.status === 'revoked') msg = 'This license key was cancelled or moved to another PC. Enter a new key, or contact Zynverix.';
  else if (L.status === 'expired' && L.kind === 'monthly') msg = 'Your monthly key has ended. Buy next month\'s key from Zynverix and enter it here. Your data is safe; new orders are blocked until then.';
  else if (L.status === 'grace') { msg = `Your monthly key ended on ${L.expires_at.slice(0, 10)}. Enter next month's key before ${L.grace_until.slice(0, 10)} to keep taking orders.`; cls = 'bad'; }
  else if (L.status === 'trial' && L.days_left <= 14) msg = `Free trial · ${L.days_left} day${L.days_left === 1 ? '' : 's'} left. All features are on.`;
  else if (L.status === 'active' && L.kind !== 'lifetime' && L.days_left <= 5) { msg = `Your monthly key ends in ${L.days_left} day${L.days_left === 1 ? '' : 's'} (${L.expires_at.slice(0, 10)}). Buy next month's key now so nothing stops.`; cls = L.days_left <= 2 ? 'bad' : ''; }
  el.className = 'licbanner ' + cls + (msg ? '' : ' hidden');
  el.innerHTML = msg ? `${esc(msg)} ${state.user?.role === 'admin' ? '<button class="btn small" id="licGo">Enter or buy a key</button>' : '<span class="muted">Ask the owner to renew.</span>'}` : '';
  const g = $('#licGo'); if (g) g.onclick = () => { state.setTab = 'license'; show('settings'); };
}
// Before login: first-run setup wizard, or the login screen with the restaurant's branding
async function preLogin() {
  logoutLocal();
  try {
    const st = await (await fetch('/api/public/setup')).json();
    if (st.needs_setup) { $('#loginView').classList.add('hidden'); $('#setupView').classList.remove('hidden'); wizard.go(0); return; }
    const b = await (await fetch('/api/public/branding')).json();
    applyTheme(b.theme); if (b.restaurant_name) document.title = `${b.restaurant_name} · POS`;
    $('#lgName').textContent = b.restaurant_name || 'Zynverix POS';
    if (b.logo) $('#lgLogo').src = b.logo;
    $('#lgLic').textContent = b.license ? (b.license.status === 'trial' ? `Free trial · ${b.license.days_left} days left` : ['expired', 'revoked', 'none'].includes(b.license.status) ? 'License ended: the owner signs in to enter a new key' : b.license.kind === 'lifetime' ? `${b.license.plan_name} · lifetime` : `${b.license.plan_name} · ${b.license.days_left} days left`) : '';
    await loginUI.show();
  } catch {}
}
// first-run wizard: restaurant, logo & colours, owner login, finish
const wizard = (() => {
  const f = $('#setupForm'), panes = $$('.wz-pane', f), dots = $$('.wz-steps li', f);
  let step = 0, logo = '', theme = { ...PRESETS[0] }, preset = PRESETS[0].id;
  const val = (n) => (f.elements[n].value || '').trim();
  const preview = () => brandPreview($('#wzPreview'), val('restaurant_name'), logo, theme);
  const drawPresets = () => { $('#wzPresets').innerHTML = PRESETS.map((p) => `<button type="button" class="preset ${p.id === preset ? 'on' : ''}" data-p="${p.id}" title="${esc(p.name)}">
      <span style="background:${p.sidebar}"></span><span style="background:${p.primary}"></span><span style="background:${p.highlight}"></span><span style="background:${p.accent}"></span><small>${esc(p.name)}</small></button>`).join('');
    $$('[data-p]', f).forEach((b) => (b.onclick = () => { const p = PRESETS.find((x) => x.id === b.dataset.p); preset = p.id; theme = { primary: p.primary, sidebar: p.sidebar, highlight: p.highlight, accent: p.accent }; sync(); }));
    $$('[data-c]', f).forEach((i) => { i.value = theme[i.dataset.c]; });
  };
  const sync = () => { drawPresets(); preview(); applyTheme(theme); };
  const need = { 2: ['restaurant_name'], 4: ['owner_name', 'username', 'password'] };
  let conn = null, lic = null, pollT = null;
  const check = () => {
    for (const n of need[step] || []) if (!val(n)) { f.elements[n].focus(); throw new Error('Please fill in the fields marked *'); }
    if (step === 0 && !conn) throw new Error('Sign in first');
    if (step === 1 && !lic) throw new Error('Enter your license key, or start the free trial');
    if (step === 4 && val('password').length < 6) throw new Error('The password needs at least 6 characters');
    if (step === 4 && val('pin') && !/^\d{4,6}$/.test(val('pin'))) throw new Error('The PIN must be 4 to 6 digits');
  };
  const go = (n) => { if (n === 4) pwNote();
    step = Math.max(0, Math.min(4, n)); $('#setupErr').textContent = '';
    panes.forEach((p, i) => p.classList.toggle('hidden', i !== step)); dots.forEach((d, i) => { d.classList.toggle('on', i === step); d.classList.toggle('done', i < step); });
    $('#wzBack').classList.toggle('invisible', step === 0 || (step === 1 && !!conn));
    $('#wzNext').classList.toggle('hidden', step === 4 || (step === 0 && !conn) || (step === 1 && !lic)); $('#wzFinish').classList.toggle('hidden', step !== 4);
    if (step === 3) sync();
    const first = panes[step].querySelector('input:not([type=hidden])'); if (first && step !== 3) setTimeout(() => first.focus(), 30);
  };
  // step 1: sign up / sign in on zynverix.com (Google or email); this PC waits and then collects the license
  const connState = (html) => { const el = $('#wzConnState'); el.innerHTML = html; el.classList.remove('hidden'); };
  const pwNote = () => { const n = $('#wzPwNote'); if (!n) return;
    n.innerHTML = conn ? `🔑 <b>This is the only password you need on this PC.</b> If you ever forget it, press <b>Owner forgot the password?</b> on the sign-in screen. A reset code is emailed to <b>${esc(conn.email)}</b>.`
      : '⚠️ Write this password down. This PC is not linked to an online account yet, so a forgotten password can only be reset online after you sign in or activate a license key here.';
    n.className = 'wz-note ' + (conn ? 'ok' : 'warn'); };
  const finishConnect = (d) => {
    conn = d; clearInterval(pollT);
    if (!val('restaurant_name') && d.restaurant) f.elements.restaurant_name.value = d.restaurant;
    if (!val('phone') && d.phone) f.elements.phone.value = d.phone;
    if (!val('owner_name') && d.name) f.elements.owner_name.value = d.name;
    if (!val('username') && d.email) f.elements.username.value = d.email.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 20);
    connState(`<b>✓ Signed in as ${esc(d.email)}</b>`);
    const p = d.pay || {}, rs = (n) => 'Rs ' + Number(n || 0).toLocaleString('en-PK');
    $('#wzPay').innerHTML = `<b>No key yet?</b> Choose one:
      <div class="wz-plans"><div><b>Monthly</b><span>${rs(p.monthly_price)}</span><small>new key every 30 days</small></div><div><b>One-time</b><span>${rs(p.lifetime_price)}</span><small>never ends</small></div></div>
      ${p.instructions ? `<div class="small" style="white-space:pre-line">${esc(p.instructions)}</div>` : ''}
      ${p.whatsapp ? `<div class="small">Send the payment screenshot on WhatsApp to <b>${esc(p.whatsapp)}</b> with your email <b>${esc(d.email)}</b>. We send your key, and it also shows in your account.</div>` : ''}`;
    $('#wzTrial').classList.toggle('hidden', !d.trial_available);
    $('#wzConnect').classList.add('hidden'); $('#wzEmailBox').classList.add('hidden'); $('#wzEmailShow').classList.add('hidden');
    // this account already has a restaurant (on this PC or online)? open it straight away
    api('POST', '/api/public/open-mine').then(async (o) => {
      if (!o || !o.found) return setTimeout(() => go(1), 600);
      connState(`<span class="spin"></span> Opening <b>${esc(o.restaurant)}</b>…`);
      for (let i = 0; i < 90; i++) { await new Promise((ok) => setTimeout(ok, 1000));
        try { const x = await fetch('/api/public/setup', { cache: 'no-store' }).then((y) => y.json()); if (x && x.needs_setup === false) { localStorage.removeItem('pos_token'); location.reload(); return; } } catch { /* restarting */ } }
      location.reload();
    }).catch((e) => { $('#setupErr').textContent = e.message; setTimeout(() => go(1), 600); });
  };
  const licDone = (k) => {
    lic = k; f.elements.license_key.value = k.license_key;
    const until = k.expires_at ? String(k.expires_at).slice(0, 10) : '';
    $('#wzLicDone').innerHTML = k.kind === 'lifetime' ? '<b>✓ One-time license activated</b><div class="small muted">It never ends.</div>'
      : k.kind === 'trial' ? `<b>✓ Free trial started</b><div class="small muted">14 days, every feature, until ${esc(until)}.</div>`
      : `<b>✓ Your monthly license has started</b><div class="small muted">30 days, until ${esc(until)}. We email you 4 days before it ends.</div>`;
    $('#wzLicDone').classList.remove('hidden'); $('#wzLicForm').classList.add('hidden'); setTimeout(() => go(2), 900);
  };
  $('#wzKeyGo').onclick = async () => { $('#setupErr').textContent = ''; const btn = $('#wzKeyGo'); btn.disabled = true;
    try { licDone(await api('POST', '/api/public/license/activate', { code: $('#wzKey').value, account_token: conn?.account_token })); } catch (e) { $('#setupErr').textContent = e.message; } finally { btn.disabled = false; } };
  $('#wzKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); $('#wzKeyGo').click(); } });
  $('#wzTrial').onclick = async () => { $('#setupErr').textContent = '';
    try { licDone(await api('POST', '/api/public/license/trial', { account_token: conn?.account_token, restaurant: val('restaurant_name') })); } catch (e) { $('#setupErr').textContent = e.message; } };
  $('#wzConnect').onclick = async () => {
    $('#setupErr').textContent = '';
    const tab = window.open('about:blank', '_blank');
    try {
      const r = await api('POST', '/api/public/connect/start');
      if (tab) tab.location = r.url; else window.open(r.url, '_blank');
      connState(`<span class="spin"></span> Waiting for you to sign in on the page that just opened… <a href="${esc(r.url)}" target="_blank" rel="noopener">Open it again</a>`);
      clearInterval(pollT); const until = Date.now() + 15 * 60000;
      pollT = setInterval(async () => {
        if (Date.now() > until) { clearInterval(pollT); return connState('The sign-in link expired. Press the button again.'); }
        try { const d = await api('GET', '/api/public/connect/poll?code=' + encodeURIComponent(r.code)); if (d.status === 'approved') finishConnect(d); } catch {}
      }, 2500);
    } catch (err) { if (tab) tab.close(); $('#setupErr').textContent = err.message; }
  };
  $('#wzEmailShow').onclick = () => { $('#wzEmailBox').classList.remove('hidden'); $('#wzEmailShow').classList.add('hidden'); $('#wzEmail').focus(); };
  $('#wzEmailGo').onclick = async () => {
    $('#setupErr').textContent = ''; const btn = $('#wzEmailGo'); btn.disabled = true;
    try { finishConnect(await api('POST', '/api/public/connect/password', { email: $('#wzEmail').value.trim(), password: $('#wzPass').value })); }
    catch (e) { $('#setupErr').textContent = e.message; } finally { btn.disabled = false; }
  };
  ['#wzEmail', '#wzPass'].forEach((s) => $(s).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); $('#wzEmailGo').click(); } }));
  $('#wzCreate').onclick = () => $('#wzConnect').click(); // the sign-in page in the browser also creates email accounts
  $('#wzForgotAcct').onclick = async () => { const p = await api('GET', '/api/public/portal').catch(() => ({ url: 'https://pos.zynverix.com' })); window.open(p.url.replace(/\/$/, '') + '/forgot.html', '_blank'); };
  $('#wzNext').onclick = () => { try { check(); go(step + 1); } catch (e) { $('#setupErr').textContent = e.message; } };
  $('#wzBack').onclick = () => go(step - 1);
  dots.forEach((d, i) => (d.onclick = () => { if (i < step) go(i); }));
  f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && step < 4 && step !== 1) { e.preventDefault(); $('#wzNext').click(); } });
  f.elements.restaurant_name.addEventListener('input', preview);
  $('#wzLogoFile').onchange = async (e) => { const file = e.target.files[0]; if (!file) return;
    try { logo = await readLogo(file); $('#wzLogoImg').src = logo; const t = await logoColours(logo); if (t && preset === PRESETS[0].id) { theme = t; preset = 'logo'; } sync(); } catch (err) { $('#setupErr').textContent = err.message; } };
  $('#wzLogoClear').onclick = () => { logo = ''; $('#wzLogoImg').src = 'zynverix.svg'; sync(); };
  $('#wzFromLogo').onclick = async () => { if (!logo) return ($('#setupErr').textContent = 'Upload your logo first'); const t = await logoColours(logo); if (t) { theme = t; preset = 'logo'; sync(); } };
  $$('[data-c]', f).forEach((i) => (i.oninput = () => { theme[i.dataset.c] = i.value; preset = 'custom'; sync(); }));
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); $('#setupErr').textContent = '';
    const b = Object.fromEntries(new FormData(f).entries());
    if (!b.license_key) delete b.license_key; if (!b.pin) delete b.pin; if (conn) { b.owner_email = conn.email; b.account_token = conn.account_token; }
    Object.assign(b, { logo: logo || undefined, theme_preset: preset, theme_primary: theme.primary, theme_sidebar: theme.sidebar, theme_highlight: theme.highlight, theme_accent: theme.accent });
    const btn = $('#wzFinish'); btn.disabled = true;
    try {
      await api('POST', '/api/public/setup', b);
      const r = await api('POST', '/api/login', { username: b.username, password: b.password });
      state.token = r.token; store.set('pos_token', r.token); await boot();
      toast(`Welcome to ${b.restaurant_name}! Next: add your menu.`);
    } catch (err) { $('#setupErr').textContent = err.message; } finally { btn.disabled = false; }
  });
  return { go };
})();

// ---------------- navigation ----------------
const RENDER = {};
async function show(view) {
  if (state.order?.dirty && view !== 'order' && !(await dlg({ title: 'Order not saved', msg: 'Leave without saving your changes?', ok: 'Leave', danger: true }))) return;
  if (view !== 'order') state.order = null;
  $$('.view').forEach((v) => v.classList.remove('active'));
  $('#view-' + view).classList.add('active');
  const navKey = view === 'order' ? state.back : view;
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === navKey));
  window.scrollTo(0, 0);
  if (RENDER[view]) RENDER[view]();
}

// ================= DASHBOARD (admin) =================
// first steps for a new restaurant; disappears when all are done or the owner hides it
async function gettingStarted() {
  if (store.get('zyn_gs_hidden') === '1') return '';
  const users = await api('GET', '/api/users').catch(() => []);
  const L = state.license || {}, S = state.settings;
  const steps = [
    ['Add your logo and colours', S.branding_set === '1' || !!S.logo, 'settings:brand'],
    ['Add your menu items and prices', state.items.length > 0, 'menu'],
    ['Make logins for your staff (cashier, kitchen…)', users.length > 1, 'users'],
    ['Set restaurant details, tables and receipt', !!(S.address || S.phone), 'settings'],
    ...(hasF('inventory') ? [['Add your warehouses and kitchen stores', true, 'warehouse']] : []),
    ['Set up PRA invoices (Punjab)', S.pra_enabled === '1', 'settings'],
    ['Activate your license', L.status === 'active', 'settings'],
  ];
  const done = steps.filter((x) => x[1]).length;
  if (done === steps.length) return '';
  return `<div class="panel gs"><div class="row" style="justify-content:space-between"><h3>Getting started · ${done} of ${steps.length} done</h3><button class="btn small" data-gs-hide>Hide</button></div>
    <div class="gsl">${steps.map(([t, ok, v]) => `<button class="gsi ${ok ? 'ok' : ''}" data-gs="${v}"><span>${ok ? '✓' : '○'}</span>${t}</button>`).join('')}</div></div>`;
}
document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-gs]'); if (g) { const [v, t] = g.dataset.gs.split(':'); if (t) state.setTab = t; if ($(`#nav button[data-view="${v}"]`)) show(v); }
  if (e.target.closest('[data-gs-hide]')) { store.set('zyn_gs_hidden', '1'); e.target.closest('.gs').remove(); }
});
RENDER.dashboard = guard(async () => {
  const d = await api('GET', '/api/dashboard');
  const open = (t) => d.open.find((o) => o.order_type === t) || { n: 0, amount: 0 };
  const maxS = Math.max(1, ...d.last7.map((x) => x.sales));
  const m = d.month;
  const gs = state.user.role === 'admin' ? await gettingStarted() : '';
  $('#view-dashboard').innerHTML = `${gs}
    <h2>Today · ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
    <div class="tiles">
      ${tile('Sales today', money(d.day.sales), 'hl')}${tile('Paid orders', d.day.orders)}${tile('Cash', money(d.day.cash))}
      ${tile('Card', money(d.day.card))}${tile('Online', money(d.day.online))}${tile('Stock used today', money(d.day.stock_used))}
    </div>
    <div class="tiles">
      ${tile('Tables occupied', `${open('dine_in').n} / ${state.settings.table_count}`, 'yl')}
      ${tile('Open takeaway', open('takeaway').n, 'yl')}${tile('Open delivery', open('delivery').n, 'yl')}
      ${['dine_in', 'takeaway', 'delivery'].map((t) => { const b = d.byType.find((x) => x.order_type === t); return tile(`${TYPE_LABEL[t]} sales`, money(b ? b.amount : 0)); }).join('')}
    </div>
    <div class="grid2">
      <div class="panel"><h3>${monthName(m.month)} so far</h3>
        <table class="tbl pnl"><tbody>
          <tr><td>Sales (${m.orders} orders)</td><td class="n">${money(m.sales)}</td></tr>
          <tr><td>Warehouse stock used</td><td class="n">− ${money(m.cogs)}</td></tr>
          <tr><td>Salaries paid</td><td class="n">− ${money(m.salaries)}</td></tr>
          <tr><td>Expenses</td><td class="n">− ${money(m.expenses)}</td></tr>
          <tr class="sum"><td>Net profit / loss</td><td class="n ${m.net_profit < 0 ? 'neg' : 'pos'}">${money(m.net_profit)}</td></tr>
        </tbody></table>
        <p class="muted">Sales here include tax; the monthly report shows the full breakdown.</p>
        <button class="btn small" data-go="report">Open monthly report</button>
      </div>
      <div class="panel"><h3>Last 7 days</h3><div class="bars">
        ${d.last7.length ? d.last7.map((x) => `<div class="bar"><span>${new Date(x.day + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</span><div class="track"><div class="fill" style="width:${(x.sales / maxS) * 100}%"></div></div><b class="n">${money(x.sales)}</b></div>`).join('') : '<div class="empty">No sales yet</div>'}
      </div></div>
    </div>
    <div class="panel"><h3>Low stock in warehouse ${d.low_stock.length ? `<span class="pill bad">${d.low_stock.length}</span>` : ''}</h3>
      ${d.low_stock.length ? `<div class="scroll"><table class="tbl"><thead><tr><th>Code</th><th>Item</th><th class="n">In stock</th><th class="n">Reorder level</th></tr></thead><tbody>
        ${d.low_stock.map((x) => `<tr class="low"><td>${esc(x.code)}</td><td>${esc(x.name)}</td><td class="n">${fmt(x.qty)} ${esc(x.unit)}</td><td class="n">${fmt(x.min_qty)} ${esc(x.unit)}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="muted">All stock items are above their reorder level.</div>'}
    </div>`;
  $$('[data-go]', $('#view-dashboard')).forEach((b) => (b.onclick = () => show(b.dataset.go)));
});

// ================= TABLES (dine-in) =================
RENDER.tables = guard(async () => {
  const v = $('#view-tables'), tab = state.tTab || 'tables';
  const [{ tables, print_failures }, list] = await Promise.all([api('GET', '/api/tables'), api('GET', '/api/orders')]);
  const running = list.orders.filter((o) => o.status === 'open'), done = list.orders.filter((o) => o.status === 'paid');
  const busy = tables.filter((t) => t.order).length;
  const who = (o) => o.order_type === 'dine_in' ? `Table ${o.table_no}` : o.car_no ? `🚗 ${esc(o.car_no)}${o.customer_name ? ' · ' + esc(o.customer_name) : ''}` : `${TYPE_LABEL[o.order_type]} · ${esc(o.customer_name || 'token ' + (o.token_no || ''))}`;
  const row = (o) => `<tr data-o="${o.id}"><td>#${o.id}</td><td>${o.created_at.slice(11, 16)}</td><td><b>${who(o)}</b></td><td>${esc(o.waiter_name || o.created_by_name || '')}</td>
    <td class="n"><b>${money(o.total)}</b></td><td>${o.status === 'paid' ? esc(o.payment_method || '') : '<span class="pill warn">running</span>'}</td></tr>`;
  v.innerHTML = `<div class="row-between"><div class="tabs">
      <button data-tt="tables" class="${tab === 'tables' ? 'active' : ''}">Tables <span class="muted">${busy}/${tables.length}</span></button>
      <button data-tt="running" class="${tab === 'running' ? 'active' : ''}">Running orders <span class="pill warn">${running.length}</span></button>
      <button data-tt="done" class="${tab === 'done' ? 'active' : ''}">Completed today <span class="pill ok">${done.length}</span></button></div>
      <span class="muted">Today's sales <b>${money(list.summary.sales)}</b></span></div>
    ${print_failures ? `<div class="banner bad">${print_failures} kitchen ticket(s) failed to print. Check the printer.</div>` : ''}
    ${tab === 'tables' ? `<div class="tables-grid">${tables.map((t) => `
      <div class="table-card ${t.order ? 'busy' : ''}" data-t="${t.table_no}">
        <div class="tno">Table ${t.table_no}</div>
        ${t.order ? `<div><div class="tinfo">#${t.order.id} · ${t.order.created_at.slice(11, 16)}${t.order.waiter ? ' · 🧑‍🍳 ' + esc(t.order.waiter) : ''}</div><div class="tamt">${money(t.order.total)}</div></div>`
                  : '<div class="tinfo">Free · tap for new order</div>'}
      </div>`).join('')}</div>`
    : `<div class="scroll"><table class="tbl"><thead><tr><th>#</th><th>Time</th><th>Table / customer</th><th>Waiter</th><th class="n">Total</th><th>${tab === 'done' ? 'Paid by' : 'Status'}</th></tr></thead><tbody>
      ${(tab === 'done' ? done : running).map(row).join('') || `<tr><td colspan="6" class="empty">${tab === 'done' ? 'No completed orders yet today' : 'No running orders'}</td></tr>`}</tbody></table></div>`}`;
  $$('[data-tt]', v).forEach((b) => (b.onclick = () => { state.tTab = b.dataset.tt; RENDER.tables(); }));
  $$('.table-card', v).forEach((c) => (c.onclick = () => openTable(Number(c.dataset.t))));
  $$('tr[data-o]', v).forEach((r) => (r.onclick = () => { state.back = 'tables'; openOrderById(Number(r.dataset.o)); }));
});
// the cashier says which waiter serves the table; a waiter who opens a table serves it
async function pickWaiter(current) {
  const ws = await api('GET', '/api/waiters');
  if (!ws.length) return { none: true };
  let chosen = null;
  const r = await dlg({ title: 'Which waiter?', ok: 'No waiter', msg: "Tap the waiter who is serving this table.",
    html: `<div class="waiter-pick">${ws.map((w) => `<button type="button" class="btn ${w.id === current ? 'primary' : ''}" data-w="${w.id}">🧑‍🍳 ${esc(w.full_name)}</button>`).join('')}</div>`,
    onRender(f) { $$('[data-w]', f).forEach((b) => (b.onclick = () => { chosen = ws.find((x) => x.id === Number(b.dataset.w)); f.requestSubmit(); })); } });
  return r ? chosen || { id: null, full_name: '' } : null;
}
const openTable = guard(async (n) => {
  const o = await api('GET', '/api/orders/open?table=' + n);
  state.back = 'tables';
  state.order = o ? fromServer(o) : blankOrder('dine_in', n);
  if (!o && state.user.role !== 'waiter') { const w = await pickWaiter(); if (w === null) return; if (!w.none) { state.order.waiter_id = w.id; state.order.waiter_name = w.full_name; } }
  openOrderScreen();
});

// ================= TAKEAWAY & DELIVERY BOARD =================
const TK_ICON = { car: '🚗', counter: '🧍', phone: '☎' };
const tkTitle = (o) => o.order_type === 'delivery' ? `🛵 ${esc(o.customer_name || 'Delivery')}` : o.takeaway_mode === 'car' ? `🚗 ${esc(o.car_no || '')}` : `${TK_ICON[o.takeaway_mode] || '🧍'} ${esc(o.customer_name || 'Walk-in')}`;
RENDER.board = guard(async () => {
  const b = await api('GET', '/api/board'), role = state.user.role, canPay = ['admin', 'manager', 'cashier', 'delivery'].includes(role);
  const tk = b.open.filter((o) => o.order_type === 'takeaway'), dl = b.open.filter((o) => o.order_type === 'delivery');
  const ready = (o) => o.board_status === 'ready' || o.kitchen_status === 'ready';
  const card = (o) => `
    <div class="ocard ${o.order_type} ${ready(o) ? 'is-ready' : ''}" data-id="${o.id}">
      <div class="top"><b class="tk-title">${tkTitle(o)}</b><span class="amt">${money(o.total)}</span></div>
      <div class="muted small">Token ${o.token_no || '-'} · #${o.id} · ${o.item_count || 0} items · ${o.created_at.slice(11, 16)}${o.order_type === 'takeaway' && o.takeaway_mode === 'car' && o.customer_name ? ' · ' + esc(o.customer_name) : ''}${o.customer_phone ? ' · ' + esc(o.customer_phone) : ''}</div>
      ${o.customer_address ? `<div class="small">📍 ${esc(o.customer_address)}</div>` : ''}
      <div>${o.order_type === 'delivery' ? `<span class="pill ${o.board_status === 'out_for_delivery' ? 'warn' : ''}">${o.board_status === 'out_for_delivery' ? 'Out for delivery' : ready(o) ? 'Ready to send' : 'Cooking'}</span>`
        : `<span class="pill ${ready(o) ? 'ok' : ''}">${ready(o) ? 'Ready · take it out' : 'Cooking'}</span>`}</div>
      <div class="row">
        ${o.order_type === 'takeaway' && !ready(o) && canPay ? '<button class="btn small" data-a="ready">Mark ready</button>' : ''}
        ${o.order_type === 'delivery' && o.board_status !== 'out_for_delivery' && canPay ? '<button class="btn small" data-a="out">Sent with rider</button>' : ''}
        ${canPay ? `<button class="btn small accent" data-a="pay">${o.order_type === 'delivery' ? 'Delivered · money in' : 'Take payment'}</button>` : ''}
        <button class="btn small ghost" data-a="open">Open</button></div>
    </div>`;
  const v = $('#view-board');
  v.innerHTML = `
    <div class="row-between"><h2>Delivery &amp; Takeaway</h2>
      <div class="row new-btns"><button class="btn hot" data-new="car">🚗 Car order</button><button class="btn hot" data-new="counter">🧍 Counter order</button>
        <button class="btn" data-new="phone">☎ Phone order</button><button class="btn primary" data-new="delivery">🛵 Delivery</button></div></div>
    <div class="tiles">${tile('Paid today', b.today.n)}${tile('Sales today', money(b.today.amount), 'hl')}${tile('Cash', money(b.today.cash))}${tile('Card', money(b.today.card))}</div>
    <div class="board two">
      <div class="col"><h3>Takeaway · cars &amp; counter<span class="pill">${tk.length}</span></h3>${tk.map(card).join('') || '<div class="empty small">No takeaway orders running</div>'}</div>
      <div class="col"><h3>Delivery<span class="pill">${dl.length}</span></h3>${dl.map(card).join('') || '<div class="empty small">No deliveries running</div>'}</div></div>
    <h3 class="mt">Completed today</h3>
    <div class="scroll"><table class="tbl"><thead><tr><th>#</th><th>Time</th><th>Order</th><th class="n">Total</th><th>Payment</th><th>Status</th><th></th></tr></thead><tbody>
      ${b.done.map((o) => `<tr class="${o.status === 'cancelled' ? 'off' : ''}"><td>${o.id}</td><td>${o.created_at.slice(11, 16)}</td><td>${tkTitle(o)}</td>
        <td class="n">${money(o.total)}</td><td>${esc(o.payment_method || '')}</td>
        <td><span class="pill ${o.status === 'paid' ? 'ok' : 'bad'}">${o.status}</span></td><td>${canPay ? `<button class="btn small" data-print="${o.id}">Bill</button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="7" class="empty">Nothing completed yet today</td></tr>'}</tbody></table></div>`;
  $$('[data-new]', v).forEach((btn) => (btn.onclick = () => { state.back = 'board'; const m = btn.dataset.new;
    state.order = m === 'delivery' ? blankOrder('delivery', null) : Object.assign(blankOrder('takeaway', null), { takeaway_mode: m }); openOrderScreen(); }));
  $$('.ocard', v).forEach((c) => {
    const id = Number(c.dataset.id), on = (a, fn) => { const el = $(`[data-a=${a}]`, c); if (el) el.onclick = fn; };
    on('ready', guard(async () => { await api('POST', `/api/orders/${id}/status`, { board_status: 'ready' }); RENDER.board(); }));
    on('out', guard(async () => { await api('POST', `/api/orders/${id}/status`, { board_status: 'out_for_delivery' }); RENDER.board(); }));
    on('open', () => { state.back = 'board'; openOrderById(id); });
    on('pay', guard(async () => { const o = await api('GET', '/api/orders/' + id);
      if (await payFlow(o)) { if (o.order_type === 'delivery') await api('POST', `/api/orders/${id}/status`, { board_status: 'delivered' }).catch(() => {}); RENDER.board(); } }));
  });
  $$('[data-print]', v).forEach((x) => (x.onclick = guard(async () => printReceipt(await api('GET', '/api/orders/' + x.dataset.print)))));
});

// ================= ORDER SCREEN =================
let uidSeq = 0;
function blankOrder(type, tableNo) {
  return { kots: [], id: null, version: null, order_type: type, table_no: tableNo, status: 'new', lines: [], discount: 0, note: '', customer_name: '', customer_phone: '', customer_address: '', dirty: false };
}
function fromServer(o) {
  return { ...o, dirty: false,
    lines: o.items.filter((i) => i.status === 'active').map((i) => ({ uid: ++uidSeq, id: i.id, item_id: i.item_id, code: i.item_code, name: i.item_name, name_ur: i.name_ur,
      price: i.price, qty: i.qty, sent_qty: i.sent_qty, refunded_qty: i.refunded_qty, modifiers: i.modifiers || [], note: i.note || '' })) };
}
const openOrderById = guard(async (id) => { state.order = fromServer(await api('GET', '/api/orders/' + id)); openOrderScreen(); });
const reloadOrder = guard(async () => { if (state.order?.id) { state.order = fromServer(await api('GET', '/api/orders/' + state.order.id)); renderCart(); } });
$('#btnBack').onclick = () => show(state.back);

async function openOrderScreen() {
  const o = state.order;
  await show('order');
  $('#orderTitle').textContent = o.order_type === 'dine_in' ? `Table ${o.table_no}` : `${TYPE_LABEL[o.order_type]} order${o.token_no ? ' · token ' + o.token_no : ''}`;
  $('#btnBack').textContent = { board: '← Delivery & Takeaway', orders: '← Orders', tables: '← Tables' }[state.back] || '← Back';
  $('#custFields').classList.toggle('hidden', o.order_type === 'dine_in');
  if (o.order_type === 'takeaway' && !o.takeaway_mode) o.takeaway_mode = 'counter';
  const mode = () => {
    const m = o.order_type === 'takeaway' ? o.takeaway_mode : null;
    $('#tkMode').classList.toggle('hidden', o.order_type !== 'takeaway' || !!o.id);
    $$('#tkMode button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
    $('#custCar').classList.toggle('hidden', m !== 'car');
    $('#custName').placeholder = o.order_type === 'delivery' || m === 'phone' ? 'Customer name *' : 'Customer name (optional)';
    $('#custPhone').placeholder = o.order_type === 'delivery' || m === 'phone' ? 'Phone *' : 'Phone (optional)';
    $('#custAddr').classList.toggle('hidden', o.order_type !== 'delivery');
    $('#orderTitle').textContent = o.order_type === 'delivery' ? `🛵 Delivery${o.token_no ? ' · token ' + o.token_no : ''}` : o.order_type === 'takeaway'
      ? `${TK_ICON[m]} ${m === 'car' ? 'Car order' : m === 'phone' ? 'Phone order' : 'Counter order'}${o.token_no ? ' · token ' + o.token_no : ''}` : $('#orderTitle').textContent;
  };
  $$('#tkMode button').forEach((b) => (b.onclick = () => { o.takeaway_mode = b.dataset.m; o.dirty = true; mode(); (b.dataset.m === 'car' ? $('#custCar') : $('#custName')).focus(); }));
  mode();
  $('#custCar').value = o.car_no || '';
  $('#custName').value = o.customer_name || ''; $('#custPhone').value = o.customer_phone || ''; $('#custAddr').value = o.customer_address || '';
  $('#tDisc').value = o.discount || 0; $('#orderNote').value = o.note || '';
  $('#itemSearch').value = ''; state.cat = 'All';
  renderMenu(); renderCart(); (o.takeaway_mode === 'car' && !o.id ? $('#custCar') : $('#itemSearch')).focus();
}
function renderMenu() {
  const cats = ['All', ...new Set(state.items.map((i) => i.category))];
  $('#catChips').innerHTML = cats.map((c) => `<span class="chip ${c === state.cat ? 'active' : ''}" data-c="${esc(c)}">${esc(c)}</span>`).join('');
  $$('#catChips .chip').forEach((ch) => (ch.onclick = () => { state.cat = ch.dataset.c; renderMenu(); }));
  const list = filteredItems();
  $('#itemGrid').innerHTML = list.length ? list.map((i) => `
    <div class="item-card ${i.sold_out ? 'soldout' : ''}" data-id="${i.id}"><span class="code">${esc(i.code)}${i.modifiers?.length ? ' · options' : ''}</span>
      <span class="nm">${esc(i.name)}</span>${i.name_ur ? `<span class="ur" dir="rtl" lang="ur">${esc(i.name_ur)}</span>` : ''}
      <span class="pr">${i.sold_out ? 'Sold out' : money(i.price)}</span></div>`).join('')
    : '<div class="empty">No items found. A manager adds items under Menu items.</div>';
  $$('#itemGrid .item-card').forEach((c) => (c.onclick = () => addItem(Number(c.dataset.id))));
}
function filteredItems() {
  const q = $('#itemSearch').value.trim().toLowerCase();
  return state.items.filter((i) => (state.cat === 'All' || i.category === state.cat) &&
    (!q || i.name.toLowerCase().includes(q) || (i.code || '').toLowerCase().includes(q) || (i.name_ur || '').includes(q)));
}
$('#itemSearch').addEventListener('input', renderMenu);
$('#itemSearch').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const q = $('#itemSearch').value.trim().toLowerCase();
  const first = state.items.find((i) => (i.code || '').toLowerCase() === q) || filteredItems().find((i) => !i.sold_out);
  if (first) { addItem(first.id); $('#itemSearch').value = ''; renderMenu(); }
});
const editable = () => state.order && (state.order.status === 'new' || state.order.status === 'open');
const sameMods = (a, b) => JSON.stringify((a || []).map((m) => m.group + ':' + m.name).sort()) === JSON.stringify((b || []).map((m) => m.group + ':' + m.name).sort());

async function addItem(id) {
  if (!editable()) return toast('This order is already closed', true);
  const it = state.items.find((i) => i.id === id);
  if (it.sold_out) return toast(`${it.name} is sold out`, true);
  let mods = [], note = '';
  if (it.modifiers?.length) {
    const r = await chooseOptionsSafe(it); if (!r) return;
    mods = r.mods; note = r.note;
  }
  const o = state.order;
  const line = o.lines.find((l) => l.item_id === id && !l.sent_qty && sameMods(l.modifiers, mods) && (l.note || '') === note);
  if (line) line.qty++;
  else o.lines.push({ uid: ++uidSeq, id: null, item_id: id, code: it.code, name: it.name, name_ur: it.name_ur, price: it.price + mods.reduce((a, m) => a + m.price, 0), qty: 1, sent_qty: 0, modifiers: mods, note });
  o.dirty = true; renderCart();
}
// Reads every checked option (a group can have several), then closes the dialog
function chooseOptionsSafe(it) {
  const groups = it.modifiers || [];
  return new Promise((resolve) => {
    dlg({ title: it.name, ok: 'Add to order', html: optionsHtml(it), onRender(f) {
      const read = () => { const mods = []; groups.forEach((g, gi) => $$(`[name=g${gi}]:checked`, f).forEach((x) => { const o = g.options[Number(x.value)]; mods.push({ group: g.name, name: o.name, price: o.price }); })); return mods; };
      const upd = () => {
        $('#optPrice', f).textContent = money(it.price + read().reduce((a, m) => a + m.price, 0));
        groups.forEach((g, gi) => { if (g.max > 1) { const n = $$(`[name=g${gi}]:checked`, f).length; $$(`[name=g${gi}]:not(:checked)`, f).forEach((x) => (x.disabled = n >= g.max)); } });
      };
      f.addEventListener('change', upd); upd();
      f.addEventListener('submit', (e) => {
        const miss = groups.find((g, gi) => g.required && !$$(`[name=g${gi}]:checked`, f).length);
        if (miss) { e.stopImmediatePropagation(); e.preventDefault(); toast(`Choose ${miss.name}`, true); return; }
        f._mods = read(); f._note = f.note.value.trim();
      }, true);
      state._optForm = f;
    } }).then((r) => resolve(r ? { mods: state._optForm._mods, note: state._optForm._note } : null));
  });
}
function optionsHtml(it) {
  return `${(it.modifiers || []).map((g, gi) => `<fieldset class="optgrp"><legend>${esc(g.name)} ${g.required ? '<span class="pill warn">required</span>' : ''} <span class="muted">${g.max === 1 ? 'choose one' : g.max ? 'up to ' + g.max : 'any'}</span></legend>
      ${g.options.map((o, oi) => `<label class="opt"><input type="${g.max === 1 ? 'radio' : 'checkbox'}" name="g${gi}" value="${oi}"> <span>${esc(o.name)}</span><b>${o.price ? '+' + money(o.price) : ''}</b></label>`).join('')}</fieldset>`).join('')}
    <label>Note for the kitchen<input name="note" placeholder="e.g. no onion, extra crispy"></label>
    <div class="row-between"><span class="muted">Price each</span><b id="optPrice">${money(it.price)}</b></div>`;
}
function changeQty(uid, d) {
  if (!editable()) return;
  const o = state.order, l = o.lines.find((x) => x.uid === uid); if (!l) return;
  l.qty = Math.max(0, l.qty + d);
  if (l.qty === 0 && !l.sent_qty) o.lines = o.lines.filter((x) => x !== l);
  o.dirty = true; renderCart();
}
const editNote = guard(async (uid) => {
  const l = state.order.lines.find((x) => x.uid === uid);
  if (l.sent_qty) return toast('This item is already in the kitchen. Add a new line with the note instead.', true);
  const r = await dlg({ title: `Note · ${l.name}`, fields: [{ name: 'note', label: 'Note for the kitchen', value: l.note }], ok: 'Save' });
  if (r) { l.note = r.note.trim(); state.order.dirty = true; renderCart(); }
});
function calc() {
  const s = state.settings, o = state.order;
  const sub = o.lines.reduce((a, l) => a + l.price * l.qty, 0);
  const disc = Math.min(Number($('#tDisc').value) || 0, sub);
  const tax = Math.round((((sub - disc) * s.tax_percent) / 100) * 100) / 100;
  const dc = o.order_type === 'delivery' ? s.delivery_charges : 0;
  return { sub, disc, tax, dc, total: sub - disc + tax + dc };
}
const KS_LABEL = { none: '', sent: 'Sent to kitchen', preparing: 'Preparing', partial: 'Partly ready', ready: 'Food ready' };
function renderCart() {
  const o = state.order, s = state.settings;
  $('#orderNo').innerHTML = (o.id ? `Order #${o.id}` : 'New order') + (o.kitchen_status && o.kitchen_status !== 'none' ? ` <span class="pill ks-${o.kitchen_status}">${KS_LABEL[o.kitchen_status]}</span>` : '')
    + (o.order_type === 'dine_in' && state.user.role !== 'waiter' ? ` <button class="linkbtn" id="btnWaiter">🧑‍🍳 ${o.waiter_name ? esc(o.waiter_name) : 'Choose waiter'}</button>` : o.waiter_name ? ` · 🧑‍🍳 ${esc(o.waiter_name)}` : '');
  const bw = $('#btnWaiter'); if (bw) bw.onclick = guard(async () => { if (!editable()) return; const w = await pickWaiter(o.waiter_id); if (!w || w.none) return;
    o.waiter_id = w.id; o.waiter_name = w.full_name; o.dirty = true; renderCart(); });
  $('#orderStatus').textContent = o.status === 'new' ? 'not sent' : o.status + (o.dirty ? ' · unsent changes' : '');
  $('#cartLines').innerHTML = o.lines.length ? o.lines.map((l) => {
    const cut = l.sent_qty && l.qty < l.sent_qty;
    return `<div class="cart-line ${l.qty === 0 ? 'gone' : ''}">
      <div><div class="ln">${esc(l.name)} ${l.name_ur ? `<span class="ur" dir="rtl" lang="ur">${esc(l.name_ur)}</span>` : ''}</div>
        ${l.modifiers.length ? `<div class="lp">+ ${l.modifiers.map((m) => esc(m.name)).join(', ')}</div>` : ''}
        ${l.note ? `<div class="lnote">“${esc(l.note)}”</div>` : ''}
        <div class="lp">${money(l.price)} ${l.sent_qty ? `<span class="pill">sent ${l.sent_qty}</span>` : '<span class="pill warn">new</span>'}
          ${cut ? `<span class="pill bad">cancel ${l.sent_qty - l.qty} · needs manager</span>` : ''}${l.refunded_qty ? `<span class="pill bad">refunded ${l.refunded_qty}</span>` : ''}
          ${editable() && !l.sent_qty ? `<button class="linkbtn" data-note="${l.uid}">${l.note ? 'edit note' : '+ note'}</button>` : ''}</div></div>
      <div class="qty"><button data-uid="${l.uid}" data-d="-1" aria-label="Less">−</button><span>${l.qty}</span><button data-uid="${l.uid}" data-d="1" aria-label="More">+</button></div>
      <div class="lt">${money(l.price * l.qty)}</div></div>`;
  }).join('') : '<div class="empty">Tap an item, or search and press Enter</div>';
  $$('#cartLines .qty button').forEach((b) => (b.onclick = () => changeQty(Number(b.dataset.uid), Number(b.dataset.d))));
  $$('#cartLines [data-note]').forEach((b) => (b.onclick = () => editNote(Number(b.dataset.note))));
  const t = calc();
  $('#tSub').textContent = money(t.sub); $('#tTax').textContent = money(t.tax); $('#tDc').textContent = money(t.dc); $('#tTotal').textContent = money(t.total);
  $('#taxLbl').textContent = `Tax (${s.tax_percent}%)`;
  $('#taxRow').classList.toggle('hidden', !s.tax_percent);
  $('#dcRow').classList.toggle('hidden', o.order_type !== 'delivery' || !s.delivery_charges);
  const ed = editable(), role = state.user.role, canPay = ['admin', 'manager', 'cashier', 'delivery'].includes(role);
  $('#btnSave').textContent = o.id ? 'Send changes & print kitchen slip' : 'Send to kitchen & print slip';
  $('#btnPrint').classList.toggle('hidden', role === 'waiter' || !o.lines.length);
  $('#btnSave').disabled = !ed; $('#btnPay').disabled = !ed || !canPay; $('#btnPay').classList.toggle('hidden', !canPay);
  $('#btnCancel').classList.toggle('hidden', o.status !== 'open'); $('#tDisc').disabled = !ed;
  $('#btnRefund').classList.toggle('hidden', !(o.status === 'paid' && canPay));
  $('#btnTrack').classList.toggle('hidden', !(o.id && hasF('tracking') && (o.order_type !== 'dine_in' || o.public_token)));
  $('#refundInfo').innerHTML = o.refunded ? `<span class="pill bad">Refunded ${money(o.refunded)}</span>` : '';
}
$('#tDisc').addEventListener('input', () => { state.order.dirty = true; renderCart(); });
['#custCar', '#custName', '#custPhone', '#custAddr', '#orderNote'].forEach((s) => $(s).addEventListener('input', () => { if (state.order) state.order.dirty = true; }));

// Runs a request; when the server says a manager must approve, asks for the PIN (or a reason, for managers) and tries again
async function withApproval(what, fn) {
  let extra = {};
  for (let i = 0; i < 3; i++) {
    try { return await fn(extra); } catch (e) {
      if (e.code === 'STALE') { toast(e.message, true); await reloadOrder(); return null; }
      if (e.code !== 'APPROVAL' && e.code !== 'REASON') throw e;
      const mgr = ['admin', 'manager'].includes(state.user.role);
      const r = await dlg({ title: mgr ? 'Reason needed' : 'Manager approval', msg: e.message + (i && !mgr ? ' · try again' : ''), ok: 'Approve',
        fields: [...(mgr ? [] : [{ name: 'pin', label: 'Manager PIN', type: 'password' }]), { name: 'reason', label: 'Reason', placeholder: what }] });
      if (!r) return null;
      extra = { approval: { pin: r.pin, reason: r.reason } };
    }
  }
  return null;
}
async function saveOrder() {
  const o = state.order;
  if (!o.lines.some((l) => l.qty > 0)) throw new Error('Add items first');
  const body = { order_type: o.order_type, table_no: o.table_no, version: o.version ?? undefined,
    items: o.lines.map((l) => (l.id ? { id: l.id, qty: l.qty, note: l.note } : { item_id: l.item_id, qty: l.qty, note: l.note, modifiers: l.modifiers.map((m) => ({ group: m.group, name: m.name })) })),
    discount: Number($('#tDisc').value) || 0, note: $('#orderNote').value };
  if (o.waiter_id !== undefined) body.waiter_id = o.waiter_id;
  if (o.order_type !== 'dine_in') Object.assign(body, { customer_name: $('#custName').value, customer_phone: $('#custPhone').value, customer_address: $('#custAddr').value });
  if (o.order_type === 'takeaway') { Object.assign(body, { takeaway_mode: o.takeaway_mode, car_no: $('#custCar').value });
    if (o.takeaway_mode === 'car' && !$('#custCar').value.trim()) { $('#custCar').focus(); throw new Error('Write the car number plate'); }
    if (o.takeaway_mode === 'phone' && (!$('#custName').value.trim() || !$('#custPhone').value.trim())) throw new Error('Phone orders need the customer name and phone'); }
  const saved = await withApproval('e.g. guest changed order', (extra) => (o.id ? api('PUT', '/api/orders/' + o.id, { ...body, ...extra }) : api('POST', '/api/orders', { ...body, ...extra })));
  if (!saved) return null;
  const before = new Set((o.kots || []).map((k) => k.id));
  state.order = fromServer(saved); renderCart();
  const fresh = (saved.kots || []).filter((k) => !before.has(k.id));
  if (fresh.length && String(state.settings.kot_browser_print ?? '1') === '1') { // the kitchen slip goes to the kitchen counter
    const ks = await Promise.all(fresh.map((k) => api('GET', '/api/kots/' + k.id).catch(() => null)));
    showKots(ks.filter(Boolean));
  }
  return saved;
}
$('#btnSave').onclick = guard(async () => { const s = await saveOrder(); if (s) toast(`Order #${s.id} sent${s.token_no ? ' · token ' + s.token_no : ''}`); });
$('#btnPrint').onclick = guard(async () => {
  if (editable() && (state.order.dirty || !state.order.id)) { if (!(await saveOrder())) return; }
  printReceipt(await api('GET', '/api/orders/' + state.order.id));
});
$('#btnPay').onclick = guard(async () => {
  if (state.order.dirty || !state.order.id) { if (!(await saveOrder())) return; }
  const paid = await payFlow(await api('GET', '/api/orders/' + state.order.id));
  if (paid) { state.order = null; show(state.back); }
});
$('#btnCancel').onclick = guard(async () => {
  if (!(await dlg({ title: 'Cancel this order?', msg: `Order #${state.order.id} will be cancelled. Anything already sent gets a CANCEL ticket in the kitchen.`, ok: 'Continue', danger: true }))) return;
  const r = await withApproval('e.g. guests left', (extra) => api('POST', `/api/orders/${state.order.id}/cancel`, extra));
  if (r) { toast('Order cancelled'); state.order = null; show(state.back); }
});
$('#btnTrack').onclick = guard(async () => {
  const r = await api('POST', `/api/orders/${state.order.id}/tracking-link`);
  const url = window.DEMO ? new URL('track.html?t=' + r.token, location.href).href : r.url.startsWith('http') ? r.url : location.origin + '/track/' + r.token;
  const msg = `Your order at ${state.settings.restaurant_name}: follow it here ${url}`;
  await dlg({ title: 'Customer tracking link', ok: 'Done', msg: 'Send this to the customer. It shows cooking, ready, the rider on the way and delivery.',
    html: `<input value="${esc(url)}" readonly onclick="this.select()"><div class="row"><button type="button" class="btn small" id="cpLink">Copy</button>
      <a class="btn small accent" target="_blank" rel="noopener" href="https://wa.me/${esc((state.order.customer_phone || '').replace(/\D/g, '').replace(/^0/, '92'))}?text=${encodeURIComponent(msg)}">Send on WhatsApp</a></div>
      ${!state.settings.public_url ? '<p class="muted small">Set the public address under Settings → Online ordering so this link works on mobile data.</p>' : ''}`,
    onRender(f) { $('#cpLink', f).onclick = () => navigator.clipboard.writeText(url).then(() => toast('Copied'), () => toast('Select the link and copy it', true)); } });
});
$('#btnRefund').onclick = guard(async () => {
  const o = await api('GET', '/api/orders/' + state.order.id);
  const lines = o.items.filter((l) => l.status === 'active' && l.qty - l.refunded_qty > 0);
  const r = await dlg({ title: `Refund · order #${o.id}`, ok: 'Continue', msg: `Paid ${money(o.total)}${o.refunded ? ', already refunded ' + money(o.refunded) : ''}. Discount and tax are shared out automatically.`,
    html: `${lines.map((l) => `<label class="opt"><span>${esc(l.item_name)}${l.modifiers.length ? ' + ' + esc(l.modifiers.map((m) => m.name).join(', ')) : ''} <span class="muted">(${l.qty - l.refunded_qty} left)</span></span>
      <input name="q${l.id}" type="number" min="0" max="${l.qty - l.refunded_qty}" value="0" style="width:80px"></label>`).join('')}
      ${o.delivery_charges ? '<label class="opt"><input type="checkbox" name="dc"> <span>Refund delivery charge too</span></label>' : ''}
      <label>Refund by<select name="method"><option value="cash">Cash from drawer</option><option value="card">Card reversal</option><option value="online">Online / wallet</option></select></label>` });
  if (!r) return;
  const body = { method: r.method, include_delivery: !!r.dc, lines: lines.map((l) => ({ order_item_id: l.id, qty: Number(r['q' + l.id]) || 0 })).filter((x) => x.qty > 0) };
  const res = await withApproval('e.g. burger was cold', (extra) => api('POST', `/api/orders/${o.id}/refund`, { ...body, ...extra }));
  if (res) { toast(`Refunded · total refunded on this bill ${money(res.refunded)}`); state.order = fromServer(res); renderCart(); }
});

// ---------------- receipt ----------------
function receiptHtml(o, copyNo) {
  const s = state.settings;
  const lines = o.items.filter((i) => i.status === 'active').map((i) => `<tr><td colspan="3">${esc(i.item_name)}</td></tr>
    ${(i.modifiers || []).map((m) => `<tr><td colspan="3">&nbsp; + ${esc(m.name)}</td></tr>`).join('')}
    <tr><td>${i.qty} x ${fmt(i.price)}</td><td></td><td class="r">${fmt(i.line_total)}</td></tr>`).join('');
  const row = (k, v) => `<tr><td colspan="2">${k}</td><td class="r">${v}</td></tr>`;
  const payRows = o.status !== 'paid' ? row('Status', 'UNPAID') : [
    row('Paid by', esc((o.payment_method || '').toUpperCase())),
    o.payment_method === 'split' ? row('  Cash', fmt(o.paid_cash)) + row('  Card', fmt(o.paid_card)) : '',
    o.cash_received ? row('Cash received', fmt(o.cash_received)) + row('Change', fmt(o.change_given)) : '',
    o.refunded ? row('Refunded', '-' + fmt(o.refunded)) : '',
  ].join('');
  return `${copyNo > 1 ? `<div class="c dup">*** DUPLICATE COPY ${copyNo} ***</div>` : ''}
    ${s.logo ? `<img class="rlogo" src="${esc(s.logo)}" alt="">` : ''}
    <div class="c rname">${esc(s.restaurant_name)}</div>
    <div class="c">${esc(s.address)}</div>${s.phone ? `<div class="c">Ph: ${esc(s.phone)}</div>` : ''}
    ${o.status !== 'paid' ? '<div class="c dup">BILL · NOT A TAX RECEIPT</div>' : ''}
    <hr><table>
      ${row('Order #', o.id)}${o.token_no ? row('Token', `<b>${o.token_no}</b>`) : ''}${row('Date', o.created_at)}
      ${row('Type', o.order_type === 'dine_in' ? 'DINE-IN · Table ' + o.table_no : TYPE_LABEL[o.order_type].toUpperCase())}
      ${o.customer_name ? row('Customer', esc(o.customer_name)) : ''}${o.customer_phone ? row('Phone', esc(o.customer_phone)) : ''}
      ${o.rider_name ? row('Rider', esc(o.rider_name)) : ''}${row('Served by', esc(o.created_by_name || ''))}
    </table>
    ${o.customer_address ? `<div>Address: ${esc(o.customer_address)}</div>` : ''}
    <hr><table>${lines}</table><hr>
    <table>
      ${row('Subtotal', fmt(o.subtotal))}${o.discount ? row('Discount', '-' + fmt(o.discount)) : ''}
      ${o.tax ? row(`Tax (${s.tax_percent}%)`, fmt(o.tax)) : ''}${o.delivery_charges ? row('Delivery', fmt(o.delivery_charges)) : ''}
      <tr class="grand"><td colspan="2">TOTAL ${esc(s.currency)}</td><td class="r">${fmt(o.total)}</td></tr>${payRows}
    </table>
    ${o.note ? `<hr><div>Note: ${esc(o.note)}</div>` : ''}${praBlock(o)}
    <hr><div class="c">${esc(s.receipt_footer)}</div><div class="c">Printed ${new Date().toLocaleString('en-GB')}</div>`;
}
function printReceipt(o) {
  state.rcpt = o;
  $('#receipt').innerHTML = receiptHtml(o, o.print_count ? o.print_count + 1 : 0);
  $('#btnDoPrint').textContent = o.print_count ? `Print duplicate (${o.print_count} printed)` : 'Print';
  $('#rcptModal').classList.remove('hidden');
}
$('#btnClosePrev').onclick = () => $('#rcptModal').classList.add('hidden');
$('#btnDoPrint').onclick = guard(async () => {
  const o = state.rcpt;
  if (o && o.id && !o._kot) {
    const r = await api('POST', `/api/orders/${o.id}/print`, {});
    o.print_count = r.print_count;
    $('#receipt').innerHTML = receiptHtml(o, r.print_count);
    $('#btnDoPrint').textContent = `Print duplicate (${r.print_count} printed)`;
  }
  doPrint('p-receipt');
});
function doPrint(cls) {
  if (window.DEMO) return toast('Printing is switched off in the demo. In the installed app this prints.', true);
  const st = document.createElement('style');
  st.textContent = cls === 'p-receipt' ? '@page{size:80mm auto;margin:0}' : '@page{size:A4;margin:12mm}';
  document.head.appendChild(st); document.body.classList.add(cls);
  const done = () => { document.body.classList.remove(cls); st.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print(); setTimeout(done, 1500);
}
// Several kitchen tickets (one per kitchen) printed together
function showKots(list) {
  if (!list.length) return;
  if (list.length === 1) return showKot(list[0]);
  showKot(list[0]); const first = $('#receipt').innerHTML;
  const rest = list.slice(1).map((k) => { showKot(k); return $('#receipt').innerHTML; });
  $('#receipt').innerHTML = [first, ...rest].join('<div class="kot-cut">✂ - - - - - - - - - - - - -</div>');
  $('#btnDoPrint').textContent = `Print ${list.length} kitchen slips`;
}
// Kitchen ticket in the same 80 mm preview (for stations without a network printer)
function showKot(k) {
  state.rcpt = { _kot: true };
  const head = k.order_type === 'dine_in' ? `TABLE ${k.table_no}` : k.car_no ? `CAR ${esc(k.car_no)} · TOKEN ${k.token_no || ''}` : `${TYPE_LABEL[k.order_type].toUpperCase()} · TOKEN ${k.token_no || ''}`;
  $('#receipt').innerHTML = `<div class="c rname">${esc(k.station.toUpperCase())}</div><div class="c kothead">${head}</div>
    <div class="c">Order #${k.order_id} · ticket ${k.revision}${k.kind === 'change' ? ' · CHANGE' : ''}</div><div class="c">${k.created_at} · ${esc(k.waiter || '')}</div><hr>
    ${k.lines.map((l) => `<div class="kl ${l.action === 'CANCEL' ? 'kcancel' : ''}"><b>${l.action === 'CANCEL' ? 'CANCEL ' : k.kind === 'change' ? 'ADD ' : ''}${l.qty} × ${esc(l.item_name)}</b>
      ${l.name_ur ? `<div dir="rtl" lang="ur" class="ur">${esc(l.name_ur)}</div>` : ''}${l.modifiers.map((m) => `<div>&nbsp; + ${esc(m.name)}</div>`).join('')}${l.note ? `<div><b>NOTE: ${esc(l.note)}</b></div>` : ''}</div>`).join('')}
    ${k.order_note ? `<hr><div><b>ORDER NOTE:</b> ${esc(k.order_note)}</div>` : ''}${k.other_stations.length ? `<hr><div>Also on this order: ${esc(k.other_stations.join(', '))}</div>` : ''}`;
  $('#btnDoPrint').textContent = 'Print ticket';
  $('#rcptModal').classList.remove('hidden');
}

// ================= ORDERS HISTORY =================
RENDER.orders = guard(async () => {
  const v = $('#view-orders'), admin = state.user.role === 'admin';
  if (!v.dataset.ready) {
    v.innerHTML = `<h2>Orders</h2>
      ${admin ? `<div class="inline-form no-print"><label>From <input type="date" id="oFrom" value="${today()}"></label><label>To <input type="date" id="oTo" value="${today()}"></label><button class="btn" id="oGo">Show</button></div>`
              : `<p class="muted">Showing today's ${state.user.role === 'cashier' ? 'dine-in' : 'takeaway and delivery'} orders.</p>`}
      <div id="oBody"></div>`;
    v.dataset.ready = 1;
    if (admin) $('#oGo').onclick = () => RENDER.orders();
  }
  const r = await api('GET', admin ? `/api/orders?from=${$('#oFrom').value}&to=${$('#oTo').value}` : '/api/orders');
  const s = r.summary;
  $('#oBody').innerHTML = `
    <div class="tiles">${tile('Paid orders', s.orders)}${tile('Sales', money(s.sales), 'hl')}${tile('Cash', money(s.cash))}${tile('Card', money(s.card))}${tile('Online', money(s.online))}
      ${r.byType.map((t) => tile(TYPE_LABEL[t.order_type], `${t.orders} · ${money(t.amount)}`)).join('')}</div>
    <div class="scroll"><table class="tbl"><thead><tr><th>#</th><th>Date / time</th><th>Type</th><th>Table / customer</th><th class="n">Total</th><th>Payment</th><th>Status</th><th>By</th><th></th></tr></thead><tbody>
    ${r.orders.map((o) => `<tr class="${o.status === 'cancelled' ? 'off' : ''}"><td>${o.id}</td><td>${o.created_at}</td><td>${TYPE_LABEL[o.order_type]}</td>
      <td>${o.order_type === 'dine_in' ? 'Table ' + o.table_no : esc(o.customer_name || 'Walk-in') + (o.customer_phone ? ' · ' + esc(o.customer_phone) : '')}</td>
      <td class="n"><b>${money(o.total)}</b></td><td>${esc(o.payment_method || '—')}</td>
      <td><span class="pill ${o.status === 'paid' ? 'ok' : o.status === 'open' ? 'warn' : 'bad'}">${o.status}</span></td><td>${esc(o.created_by_name || '')}</td>
      <td class="row"><button class="btn small" data-view-id="${o.id}">Open</button><button class="btn small" data-print-id="${o.id}">Receipt</button></td></tr>`).join('')
      || '<tr><td colspan="9" class="empty">No orders for these dates</td></tr>'}</tbody></table></div>
    <h3 class="mt">Top items</h3>
    <div class="scroll"><table class="tbl"><thead><tr><th>Code</th><th>Item</th><th class="n">Qty</th><th class="n">Amount</th></tr></thead><tbody>
    ${r.topItems.map((t) => `<tr><td>${esc(t.item_code)}</td><td>${esc(t.item_name)}</td><td class="n">${t.qty}</td><td class="n">${money(t.amount)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">—</td></tr>'}</tbody></table></div>`;
  $$('[data-print-id]', v).forEach((b) => (b.onclick = guard(async () => printReceipt(await api('GET', '/api/orders/' + b.dataset.printId)))));
  $$('[data-view-id]', v).forEach((b) => (b.onclick = () => { state.back = 'orders'; openOrderById(Number(b.dataset.viewId)); }));
});

// ================= WAREHOUSE & PIPELINE =================
const UNITS = ['kg', 'g', 'litre', 'ml', 'pcs', 'dozen', 'pack', 'box', 'bottle', 'bag', 'tray'];
const KIND_LABEL = { warehouse: 'Warehouse', process: 'Processing', kitchen: 'Kitchen store' };
const MOVE_LABEL = { in: ['Received', 'ok'], out: ['Used', 'warn'], waste: ['Waste / loss', 'bad'], xfer_out: ['Sent on', ''], xfer_in: ['Arrived', 'ok'],
  proc_out: ['Into processing', ''], proc_in: ['Processed out', 'ok'], adjust: ['Count difference', 'bad'] };
const qfmt = (n, u) => `${fmt(Math.round(n * 1000) / 1000)} ${u || ''}`;
let whTimer = null;
RENDER.warehouse = guard(async () => {
  clearInterval(whTimer);
  const kitchenOnly = state.user.role === 'kitchen';
  const tabs = kitchenOnly ? [['check', 'Weigh in & out']] : state.user.role === 'warehouse' ? [['check', 'Weigh in & out'], ['live', 'Stock now'], ['hist', 'History']]
    : [['check', 'Weigh in & out'], ['live', 'Stock now'], ['locs', 'Warehouses'], ['pipe', 'Pipelines'], ['mat', 'Materials'], ['hist', 'History']];
  if (!tabs.some(([k]) => k === state.whTab)) state.whTab = tabs[0][0];
  const v = $('#view-warehouse');
  v.innerHTML = `<div class="row-between"><h2>${kitchenOnly ? 'Kitchen stock' : 'Warehouse & pipeline'}</h2><div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${state.whTab === k ? 'active' : ''}">${l}</button>`).join('')}</div></div><div id="whBody"></div>`;
  $$('[data-tab]', v).forEach((b) => (b.onclick = () => { state.whTab = b.dataset.tab; state.cpLoc = null; RENDER.warehouse(); }));
  return { locs: whLocations, live: whLive, check: whCheckpoints, pipe: whPipelines, mat: whMaterials, hist: whHistory }[state.whTab]();
});

// ---- live sheet
async function whLive() {
  const draw = async () => {
    if (!$('#view-warehouse').classList.contains('active') || state.whTab !== 'live') return clearInterval(whTimer);
    const d = await api('GET', '/api/stock/live');
    state.liveSheet = d;
    $('#whBody').innerHTML = `
      <div class="tiles">${tile('Stock value (all stages)', money(d.totals.value), 'hl')}${tile('Materials low', d.totals.low, d.totals.low ? 'yl' : '')}
        ${tile('Below zero somewhere', d.totals.negative, d.totals.negative ? 'yl' : '')}${tile('Transfers on the way', d.transfers.length)}</div>
      <div class="row-between"><span class="muted">Updated ${d.at.slice(11, 16)} · refreshes every 10 seconds</span><button class="btn small" id="csv">Download as sheet (CSV)</button></div>
      <div class="scroll sheet"><table class="tbl"><thead><tr><th class="stick">Material</th>${d.locations.map((l) => `<th class="n"><span class="kdot ${l.kind}"></span>${esc(l.name)}</th>`).join('')}
        <th class="n">On the way</th><th class="n">Total</th><th class="n">Value</th><th class="n">In today</th><th class="n">Used today</th><th class="n">Waste today</th></tr></thead><tbody>
      ${d.rows.map((r) => `<tr class="${r.low ? 'low' : ''}"><td class="stick"><b>${esc(r.name)}</b><div class="muted small">${esc(r.code)} · reorder at ${qfmt(r.min_qty, r.unit)}</div></td>
        ${r.by_location.map((q) => `<td class="n ${q < 0 ? 'neg' : q === 0 ? 'zero' : ''}">${q ? qfmt(q) : '·'}</td>`).join('')}
        <td class="n">${r.in_transit ? qfmt(r.in_transit) : '·'}</td><td class="n"><b>${qfmt(r.total, r.unit)}</b>${r.low ? ' <span class="pill bad">low</span>' : ''}</td>
        <td class="n">${money(r.value)}</td><td class="n">${r.in_today ? qfmt(r.in_today) : '·'}</td><td class="n">${r.used_today ? qfmt(r.used_today) : '·'}</td><td class="n">${r.waste_today ? qfmt(r.waste_today) : '·'}</td></tr>`).join('')
        || `<tr><td colspan="${d.locations.length + 7}" class="empty">No materials yet. Add them under Materials.</td></tr>`}</tbody></table></div>
      ${d.transfers.length ? `<h3 class="mt">On the way between stages</h3><div class="scroll"><table class="tbl"><thead><tr><th>Sent</th><th>Material</th><th class="n">Qty</th><th>From</th><th>To</th></tr></thead><tbody>
        ${d.transfers.map((t) => `<tr><td>${t.sent_at.slice(5, 16)}</td><td>${esc(t.name)}</td><td class="n">${qfmt(t.qty_sent, t.unit)}</td><td>${esc(t.from_name)}</td><td>${esc(t.to_name)} <span class="pill warn">waiting</span></td></tr>`).join('')}</tbody></table></div>` : ''}
      <p class="muted small">Red numbers: the kitchen used more than it received (a recipe or a missed transfer). Count that store to correct it.</p>`;
    $('#csv').onclick = () => downloadCsv(d);
  };
  await draw();
  whTimer = setInterval(() => draw().catch(() => {}), 10000);
}
function downloadCsv(d) {
  const q = (x) => `"${String(x).replace(/"/g, '""')}"`;
  const head = ['Code', 'Material', 'Unit', ...d.locations.map((l) => l.name), 'On the way', 'Total', 'Avg cost', 'Value', 'In today', 'Used today', 'Waste today', 'Reorder level'];
  const rows = d.rows.map((r) => [r.code, r.name, r.unit, ...r.by_location, r.in_transit, r.total, r.avg_cost, r.value, r.in_today, r.used_today, r.waste_today, r.min_qty]);
  const csv = [head, ...rows].map((r) => r.map(q).join(',')).join('\r\n');
  if (window.DEMO) return toast('Downloads are switched off in the demo. In the installed app this saves a spreadsheet file.', true);
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }));
  a.download = `stock-${d.at.slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---- checkpoints (made for phones)
async function whCheckpoints() {
  if (state.cpLoc) return checkpoint(state.cpLoc);
  const locs = (await api('GET', '/api/locations')).filter((l) => l.active && (state.user.role !== 'kitchen' || l.kind === 'kitchen'));
  $('#whBody').innerHTML = `<p class="muted">Tap the warehouse or stage you are standing at. Weigh what arrives, weigh again after processing; the difference is counted as waste.</p>
    <div class="cpgrid">${locs.map((l) => `<button class="cpcard ${l.kind}" data-id="${l.id}"><span class="pill">${KIND_LABEL[l.kind]}</span><b>${esc(l.name)}</b>
      <span class="muted small">${l.materials} materials · ${money(l.value)}</span>${l.incoming ? `<span class="pill warn">${l.incoming} arriving</span>` : ''}</button>`).join('')}</div>`;
  $$('.cpcard').forEach((b) => (b.onclick = () => { state.cpLoc = Number(b.dataset.id); checkpoint(state.cpLoc); }));
}
const checkpoint = guard(async (id) => {
  const [d, mats] = await Promise.all([api('GET', '/api/checkpoint/' + id), state.user.role === 'kitchen' ? Promise.resolve(null) : api('GET', '/api/wh/items').catch(() => null)]);
  const allMats = (mats || d.stock).map((s) => ({ id: s.id, name: s.name, unit: s.unit, avg_cost: s.avg_cost })); // no quantities: these are not 'here'
  const l = d.location, b = $('#whBody');
  const canBuy = l.kind === 'warehouse' && state.user.role !== 'kitchen';
  b.innerHTML = `<div class="row-between"><button class="btn ghost" id="cpBack">← All checkpoints</button><button class="btn small" id="cpRef">Refresh</button></div>
    <h2 style="margin-top:10px">${esc(l.name)} <span class="pill">${KIND_LABEL[l.kind]}</span></h2>
    <div class="cpactions">
      ${canBuy ? '<button class="btn accent" data-a="in">Weigh in: arrived from supplier</button>' : ''}
      <button class="btn primary" data-a="send">Send to next stage</button>
      ${l.kind === 'process' || l.kind === 'kitchen' ? '<button class="btn hot" data-a="proc">Weigh after processing</button>' : ''}
      ${l.kind !== 'warehouse' ? '<button class="btn" data-a="use">Used here</button>' : ''}
      <button class="btn" data-a="waste">Waste</button><button class="btn" data-a="count">Count stock</button></div>
    ${d.incoming.length ? `<div class="panel arrive"><h3>Arriving here · confirm what you actually received</h3>${d.incoming.map((t) => `
      <div class="row-between arr"><div><b>${qfmt(t.qty_sent, t.unit)} ${esc(t.name)}</b><div class="muted small">from ${esc(t.from_name)} · sent ${t.sent_at.slice(5, 16)} by ${esc(t.sent_by_name || '')}</div></div>
      <button class="btn accent" data-rcv="${t.id}">Receive</button></div>`).join('')}</div>` : ''}
    <div class="grid2">
      <div class="panel"><h3>Stock here now</h3><table class="tbl"><tbody>${d.stock.map((s) => `<tr class="${s.qty < 0 ? 'low' : ''}"><td>${esc(s.name)}</td><td class="n ${s.qty < 0 ? 'neg' : ''}"><b>${qfmt(s.qty, s.unit)}</b></td></tr>`).join('') || '<tr><td class="empty">Nothing here yet</td></tr>'}</tbody></table>
        ${d.used_today.length ? `<h3 class="mt">Used today by orders &amp; staff</h3><table class="tbl"><tbody>${d.used_today.map((u) => `<tr><td>${esc(u.name)}</td><td class="n">${qfmt(u.qty, u.unit)}</td></tr>`).join('')}</tbody></table>` : ''}</div>
      <div class="panel"><h3>Next stages</h3>${d.next.length ? d.next.map((n) => `<div class="small">→ <b>${esc(n.name)}</b> <span class="muted">(${esc(n.pipeline)} pipeline)</span></div>`).join('') : '<div class="muted small">No pipeline leads out of here yet. Draw one under Pipelines.</div>'}
        ${d.outgoing.length ? `<h3 class="mt">Sent, not yet received</h3>${d.outgoing.map((t) => `<div class="small">${qfmt(t.qty_sent, t.unit)} ${esc(t.name)} → ${esc(t.to_name)}</div>`).join('')}` : ''}
        <h3 class="mt">Recent here</h3>${d.recent.map((m) => `<div class="small"><span class="pill ${MOVE_LABEL[m.move_type]?.[1] || ''}">${MOVE_LABEL[m.move_type]?.[0] || m.move_type}</span> ${qfmt(m.qty, m.unit)} ${esc(m.name)}${m.to_name ? ' → ' + esc(m.to_name) : ''} <span class="muted">${m.created_at.slice(5, 16)} · ${esc(m.by_name || '')}${m.note ? ' · ' + esc(m.note) : ''}</span></div>`).join('') || '<div class="muted small">Nothing yet</div>'}</div>
    </div>`;
  const here = d.stock.filter((s) => s.qty > 0);
  const matOpts = (list) => list.map((m) => [m.id, `${m.name} (${m.unit})${m.qty !== undefined ? ' · ' + qfmt(m.qty) + ' here' : ''}`]);
  const reload = () => checkpoint(id);
  $('#cpBack').onclick = () => { state.cpLoc = null; whCheckpoints(); };
  $('#cpRef').onclick = reload;
  $$('[data-rcv]', b).forEach((x) => (x.onclick = guard(async () => {
    const t = d.incoming.find((y) => y.id == x.dataset.rcv);
    const r = await dlg({ title: `Receive ${t.name}`, msg: `${qfmt(t.qty_sent, t.unit)} was sent from ${t.from_name}. Weigh or count it and enter what really arrived.`,
      fields: [{ name: 'qty_received', label: `Received (${t.unit})`, type: 'number', step: 'any', value: t.qty_sent }, { name: 'note', label: 'Note (if short)' }], ok: 'Confirm received' });
    if (!r) return;
    const res = await api('POST', `/api/transfers/${t.id}/receive`, r);
    toast(res.short > 0 ? `Received · ${qfmt(res.short, t.unit)} short, recorded as loss` : 'Received'); reload();
  })));
  const act = {
    in: async () => {
      const r = await dlg({ title: `Received at ${l.name}`, ok: 'Save', fields: [{ name: 'wh_item_id', label: 'Material', type: 'select', options: matOpts(allMats) },
        { name: 'qty', label: 'Quantity', type: 'number', step: 'any' }, { name: 'unit_cost', label: 'Cost per unit', type: 'number', step: 'any' }, { name: 'supplier', label: 'Supplier' }, { name: 'note', label: 'Bill / note' }] });
      if (r) { await api('POST', '/api/stock/in', { ...r, location_id: id }); toast('Stock received'); reload(); }
    },
    send: async () => {
      if (!here.length) return toast('Nothing in stock here to send', true);
      const dests = d.next.length ? d.next : (await api('GET', '/api/locations')).filter((x) => x.active && x.id !== id);
      const r = await dlg({ title: `Send from ${l.name}`, ok: 'Send', msg: d.next.length ? '' : 'No pipeline is drawn from here, so every location is listed.',
        fields: [{ name: 'wh_item_id', label: 'Material', type: 'select', options: matOpts(here) }, { name: 'qty', label: 'Quantity', type: 'number', step: 'any' },
          { name: 'to_location_id', label: 'Send to', type: 'select', options: dests.map((x) => [x.id, x.name]) }, { name: 'note', label: 'Note' }] });
      if (r) { await api('POST', '/api/transfers', { ...r, from_location_id: id }); toast('Sent · waiting for the next stage to receive it'); reload(); }
    },
    proc: async () => {
      if (!here.length) return toast('Nothing in stock here to process', true);
      const r = await dlg({ title: `Processing at ${l.name}`, ok: 'Save', msg: 'What went in and what came out. The difference is the yield loss; its cost moves into the output.',
        fields: [{ name: 'input_item_id', label: 'Went in', type: 'select', options: matOpts(here) }, { name: 'input_qty', label: 'Quantity in', type: 'number', step: 'any' },
          { name: 'output_item_id', label: 'Came out as', type: 'select', options: matOpts(allMats) }, { name: 'output_qty', label: 'Quantity out', type: 'number', step: 'any' }, { name: 'note', label: 'Note (e.g. cut 8 pieces)' }],
        onRender(f) { const a = f.input_qty, o = f.output_qty, lbl = document.createElement('div'); lbl.className = 'muted'; f.insertBefore(lbl, $('.dlg-actions', f));
          const u = () => { lbl.textContent = a.value && o.value ? `Yield ${Math.round((o.value / a.value) * 1000) / 10}% · loss ${Math.round((a.value - o.value) * 1000) / 1000}` : ''; }; a.oninput = o.oninput = u; } });
      if (r) { const res = await api('POST', '/api/stock/process', { ...r, location_id: id }); toast(`Saved${res.yield_pct != null ? ` · yield ${res.yield_pct}%` : ''} · cost now ${money(res.output_unit_cost)} per unit`); reload(); }
    },
    use: async () => {
      if (!here.length) return toast('Nothing in stock here', true);
      const r = await dlg({ title: `Used at ${l.name}`, ok: 'Save', msg: 'For things not covered by a recipe (staff meal, cleaning oil…).', fields: [{ name: 'wh_item_id', label: 'Material', type: 'select', options: matOpts(here) }, { name: 'qty', label: 'Quantity', type: 'number', step: 'any' }, { name: 'note', label: 'What for' }] });
      if (r) { await api('POST', '/api/stock/use', { ...r, location_id: id }); toast('Saved'); reload(); }
    },
    waste: async () => {
      if (!here.length) return toast('Nothing in stock here', true);
      const r = await dlg({ title: `Waste at ${l.name}`, ok: 'Save', fields: [{ name: 'wh_item_id', label: 'Material', type: 'select', options: matOpts(here) }, { name: 'qty', label: 'Quantity', type: 'number', step: 'any' }, { name: 'note', label: 'Reason (spoiled, dropped, expired…)' }] });
      if (r) { await api('POST', '/api/stock/waste', { ...r, location_id: id }); toast('Waste recorded'); reload(); }
    },
    count: async () => {
      const list = d.stock.length ? d.stock : allMats;
      const r = await dlg({ title: `Count at ${l.name}`, ok: 'Save count', msg: 'Enter what is physically there. The system corrects its number and records the difference.',
        fields: [{ name: 'wh_item_id', label: 'Material', type: 'select', options: matOpts(list) }, { name: 'counted', label: 'Counted quantity', type: 'number', step: 'any' }, { name: 'note', label: 'Note' }] });
      if (!r) return;
      const res = await withApproval('e.g. monthly count', (extra) => api('POST', '/api/stock/count', { ...r, location_id: id, ...extra }));
      if (res) { toast(res.diff ? `Corrected by ${res.diff > 0 ? '+' : ''}${res.diff}` : 'Count matches the system'); reload(); }
    },
  };
  $$('[data-a]', b).forEach((x) => (x.onclick = guard(act[x.dataset.a])));
});

// ---- pipeline designer (drag and drop)
async function whPipelines() {
  const [pipes, locs, live] = await Promise.all([api('GET', '/api/pipelines'), api('GET', '/api/locations'), api('GET', '/api/stock/live')]);
  const canEdit = ['admin', 'manager'].includes(state.user.role);
  if (!state.pipeId || !pipes.some((p) => p.id === state.pipeId)) state.pipeId = pipes[0]?.id || null;
  const cur = pipes.find((p) => p.id === state.pipeId);
  const b = $('#whBody');
  b.innerHTML = `<div class="row-between"><div class="row"><select id="pSel">${pipes.map((p) => `<option value="${p.id}" ${p.id === state.pipeId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      ${canEdit ? '<button class="btn" id="pNew">+ New pipeline</button><button class="btn" id="pRen">Rename</button>' : ''}</div>
      ${canEdit && cur ? '<div class="row"><button class="btn" id="pAuto">Tidy layout</button><button class="btn primary" id="pSave">Save pipeline</button></div>' : ''}</div>
    ${cur ? `<div class="pwrap">
      ${canEdit ? `<aside class="palette"><h3>Locations</h3><p class="muted small">Drag onto the canvas, or tap to add. Then drag from a stage's ● dot to the next stage to connect them.</p>
        ${['warehouse', 'process', 'kitchen'].map((k) => `<div class="pgroup"><div class="muted small">${KIND_LABEL[k]}s</div>${locs.filter((l) => l.kind === k && l.active).map((l) => `<div class="pitem ${k} ${cur && cur.graph.nodes.some((n) => n.location_id === l.id) ? 'used' : ''}" data-loc="${l.id}">${esc(l.name)}</div>`).join('')}</div>`).join('')}
        <button class="btn small block" id="locNew">+ New location</button></aside>` : ''}
      <div class="pcanvas" id="pCanvas"><svg id="pSvg"><defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#1f3fa6"/></marker></defs></svg></div>
    </div><p class="muted small">Live: each stage shows what it holds now; arrows show what is on the way. Click an arrow to remove it${canEdit ? '' : ' (managers only)'}.</p>`
    : `<div class="empty panel">No pipeline yet. ${canEdit ? 'Create one with + New pipeline.' : ''}</div>`}`;
  $('#pSel') && ($('#pSel').onchange = (e) => { state.pipeId = Number(e.target.value); whPipelines(); });
  if (canEdit) {
    $('#pNew').onclick = guard(async () => {
      const r = await dlg({ title: 'New pipeline', fields: [{ name: 'name', label: 'Name (e.g. Chicken, Spices, Vegetables)' }, { name: 'description', label: 'Description' }], ok: 'Create' });
      if (r && r.name) { const p = await api('POST', '/api/pipelines', { ...r, graph: { nodes: [], edges: [] } }); state.pipeId = p.id; whPipelines(); }
    });
    $('#pRen') && cur && ($('#pRen').onclick = guard(async () => {
      const r = await dlg({ title: 'Rename pipeline', fields: [{ name: 'name', label: 'Name', value: cur.name }, { name: 'description', label: 'Description', value: cur.description || '' }], ok: 'Save' });
      if (r) { await api('PUT', '/api/pipelines/' + cur.id, r); whPipelines(); }
    }));
  }
  if (!cur) return;
  const g = JSON.parse(JSON.stringify(cur.graph));
  const canvas = $('#pCanvas'), svg = $('#pSvg');
  const locById = Object.fromEntries(locs.map((l) => [l.id, l]));
  const colOf = Object.fromEntries(live.locations.map((l, i) => [l.id, i]));
  const holds = (locId) => live.rows.map((r) => ({ name: r.name, unit: r.unit, q: colOf[locId] === undefined ? 0 : r.by_location[colOf[locId]] })).filter((x) => x.q).sort((a, b) => Math.abs(b.q) - Math.abs(a.q));
  const transit = (fromLoc, toLoc) => live.transfers.filter((t) => t.from_location_id === fromLoc && t.to_location_id === toLoc);
  let dirty = false;
  const mark = () => { dirty = true; const s = $('#pSave'); if (s) s.textContent = 'Save pipeline •'; };
  const NW = 180;
  function draw() {
    $$('.pnode', canvas).forEach((n) => n.remove());
    for (const n of g.nodes) {
      const l = locById[n.location_id] || { name: '?', kind: 'warehouse' };
      const h = holds(n.location_id);
      const el = document.createElement('div');
      el.className = `pnode ${l.kind}`; el.dataset.id = n.id; el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
      el.innerHTML = `<div class="ptitle"><span class="pill">${KIND_LABEL[l.kind]}</span>${canEdit ? '<button class="px" title="Remove from pipeline">×</button>' : ''}</div>
        <b>${esc(l.name)}</b>${h.slice(0, 3).map((x) => `<div class="small ${x.q < 0 ? 'neg' : ''}">${qfmt(x.q, x.unit)} ${esc(x.name)}</div>`).join('') || '<div class="muted small">empty</div>'}
        ${h.length > 3 ? `<div class="muted small">+${h.length - 3} more</div>` : ''}${canEdit ? '<span class="phandle" title="Drag to the next stage"></span>' : ''}`;
      canvas.appendChild(el);
    }
    drawEdges();
    const maxX = Math.max(700, ...g.nodes.map((n) => n.x + NW + 40)), maxY = Math.max(420, ...g.nodes.map((n) => n.y + 200));
    svg.setAttribute('width', maxX); svg.setAttribute('height', maxY); canvas.style.height = Math.min(maxY + 10, 640) + 'px'; // the canvas scrolls inside itself
    if (canEdit) bindNodes();
  }
  function centerRight(id) { const el = $(`.pnode[data-id="${id}"]`, canvas); const n = g.nodes.find((x) => x.id === id); return { x: n.x + el.offsetWidth, y: n.y + el.offsetHeight / 2 }; }
  function centerLeft(id) { const el = $(`.pnode[data-id="${id}"]`, canvas); const n = g.nodes.find((x) => x.id === id); return { x: n.x, y: n.y + el.offsetHeight / 2 }; }
  function path(a, b2) { const dx = Math.max(40, Math.abs(b2.x - a.x) / 2); return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b2.x - dx},${b2.y} ${b2.x},${b2.y}`; }
  function drawEdges(temp) {
    $$('.pedge,.plabel,.ptemp', svg).forEach((e) => e.remove());
    g.edges.forEach((e, i) => {
      const a = centerRight(e.from), z = centerLeft(e.to);
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', path(a, z)); p.setAttribute('class', 'pedge'); p.setAttribute('marker-end', 'url(#arr)'); p.dataset.i = i;
      svg.appendChild(p);
      const fromLoc = g.nodes.find((n) => n.id === e.from).location_id, toLoc = g.nodes.find((n) => n.id === e.to).location_id;
      const tr = transit(fromLoc, toLoc);
      if (tr.length) {
        const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        t.setAttribute('x', (a.x + z.x) / 2); t.setAttribute('y', (a.y + z.y) / 2 - 8); t.setAttribute('class', 'plabel'); t.setAttribute('text-anchor', 'middle');
        t.textContent = tr.map((x) => `${qfmt(x.qty_sent, x.unit)} ${x.name}`).join(' · ') + ' on the way';
        svg.appendChild(t);
      }
      if (canEdit) p.onclick = () => { g.edges.splice(i, 1); mark(); drawEdges(); };
    });
    if (temp) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', path(temp.a, temp.b)); p.setAttribute('class', 'ptemp'); svg.appendChild(p); }
  }
  const pt = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function bindNodes() {
    $$('.pnode', canvas).forEach((el) => {
      const id = el.dataset.id, n = g.nodes.find((x) => x.id === id);
      $('.px', el).onclick = (e) => { e.stopPropagation(); g.nodes = g.nodes.filter((x) => x.id !== id); g.edges = g.edges.filter((x) => x.from !== id && x.to !== id); mark(); draw(); };
      el.onpointerdown = (e) => {
        if (e.target.closest('.px')) return;
        e.preventDefault();
        if (e.target.classList.contains('phandle')) { // connect
          const move = (ev) => drawEdges({ a: centerRight(id), b: pt(ev) });
          const up = (ev) => {
            window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
            const tgt = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.pnode');
            if (tgt && tgt.dataset.id !== id && !g.edges.some((x) => x.from === id && x.to === tgt.dataset.id)) { g.edges.push({ from: id, to: tgt.dataset.id }); mark(); }
            drawEdges();
          };
          window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
          return;
        }
        const start = pt(e), ox = n.x, oy = n.y;
        const move = (ev) => { const p = pt(ev); n.x = Math.max(0, Math.round(ox + p.x - start.x)); n.y = Math.max(0, Math.round(oy + p.y - start.y)); el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; drawEdges(); };
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); if (n.x !== ox || n.y !== oy) mark(); draw(); };
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
      };
    });
  }
  const addNode = (locId, x, y) => {
    if (g.nodes.some((n) => n.location_id === locId)) { toast(`${locById[locId].name} is already in this pipeline`, true); return; }
    const id = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    if (x === undefined) { x = 20 + (g.nodes.length % 4) * (NW + 60); y = 20 + Math.floor(g.nodes.length / 4) * 170; }
    g.nodes.push({ id, location_id: locId, x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) }); mark(); draw();
  };
  if (canEdit) {
    $$('.pitem').forEach((it) => {
      it.onpointerdown = (e) => {
        e.preventDefault();
        const ghost = it.cloneNode(true); ghost.classList.add('ghost'); document.body.appendChild(ghost);
        const place = (ev) => { ghost.style.left = ev.clientX - 60 + 'px'; ghost.style.top = ev.clientY - 16 + 'px'; };
        place(e); let moved = false;
        const move = (ev) => { moved = true; place(ev); };
        const up = (ev) => {
          window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); ghost.remove();
          const r = canvas.getBoundingClientRect();
          if (!moved) return addNode(Number(it.dataset.loc));
          if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) addNode(Number(it.dataset.loc), ev.clientX - r.left - 60, ev.clientY - r.top - 20);
        };
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
      };
    });
    $('#locNew').onclick = guard(async () => {
      const r = await dlg({ title: 'New location', ok: 'Create', fields: [{ name: 'name', label: 'Name (e.g. Chicken warehouse, Cutting, Marination)' },
        { name: 'kind', label: 'Type', type: 'select', options: [['warehouse', 'Warehouse (stock is bought into it)'], ['process', 'Processing step (cutting, cleaning, marinating…)'], ['kitchen', 'Kitchen store (orders use stock from here)']] }] });
      if (!r || !r.name) return;
      if (dirty) await api('PUT', '/api/pipelines/' + cur.id, { graph: g });
      const l = await api('POST', '/api/locations', r);
      await api('PUT', '/api/pipelines/' + cur.id, { graph: { ...g, nodes: [...g.nodes, { id: 'n' + Date.now().toString(36), location_id: l.id, x: 20 + (g.nodes.length % 4) * (NW + 60), y: 20 + Math.floor(g.nodes.length / 4) * 170 }] } });
      toast(`${l.name} added`); whPipelines();
    });
    $('#pSave').onclick = guard(async () => { await api('PUT', '/api/pipelines/' + cur.id, { graph: g }); dirty = false; toast('Pipeline saved · checkpoints now offer these next stages'); whPipelines(); });
    $('#pAuto').onclick = () => { // left to right by depth
      const depth = {}; const indeg = Object.fromEntries(g.nodes.map((n) => [n.id, 0])); g.edges.forEach((e) => indeg[e.to]++);
      const q = g.nodes.filter((n) => !indeg[n.id]).map((n) => n.id); q.forEach((i) => (depth[i] = 0));
      for (let k = 0; k < q.length; k++) g.edges.filter((e) => e.from === q[k]).forEach((e) => { if (depth[e.to] === undefined || depth[e.to] < depth[q[k]] + 1) { depth[e.to] = Math.min(depth[q[k]] + 1, 12); q.push(e.to); } });
      const rows = {}; g.nodes.forEach((n) => { const d = depth[n.id] ?? 0; rows[d] = (rows[d] || 0) + 1; n.x = 20 + d * (NW + 70); n.y = 20 + (rows[d] - 1) * 170; });
      mark(); draw();
    };
  }
  draw();
}

// ---- materials
async function whMaterials() {
  const [items, locs] = await Promise.all([api('GET', '/api/wh/items?all=1'), api('GET', '/api/locations')]);
  const active = items.filter((i) => i.active);
  $('#whBody').innerHTML = `
    <div class="panel"><h3>Add a material</h3><form id="whForm" class="form-grid">
      <label>Name<input name="name" required placeholder="e.g. Whole chicken"></label>
      <label>Category<input name="category" placeholder="Meat, Spices, Oil…" list="whCats"></label><datalist id="whCats">${[...new Set(items.map((i) => i.category))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <label>Unit<select name="unit">${UNITS.map((u) => `<option>${u}</option>`).join('')}</select></label>
      <label>Reorder level (all stages)<input name="min_qty" type="number" step="any" min="0" value="0"></label>
      <label>Opening quantity<input name="opening_qty" type="number" step="any" min="0" placeholder="0"></label>
      <label>Cost per unit<input name="unit_cost" type="number" step="any" min="0" placeholder="0"></label>
      <label>Opening stock is at<select name="location_id">${locs.filter((l) => l.active).map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label>
      <button class="btn primary">+ Add</button></form>
      <p class="muted small">A material can change into another as it moves through the pipeline (Whole chicken → Chicken cut &amp; cleaned → Marinated chicken). Add each form as its own material; processing turns one into the next and carries the cost over.</p></div>
    <div class="tiles">${tile('Materials', active.length)}${tile('Value (in stores, not counting on the way)', money(active.reduce((a, i) => a + i.stock_value, 0)), 'hl')}</div>
    <div class="scroll"><table class="tbl"><thead><tr><th>Code</th><th>Material</th><th>Category</th><th class="n">Total</th><th class="n">Avg cost</th><th class="n">Value</th><th class="n">Reorder at</th><th></th></tr></thead><tbody>
    ${items.map((i) => `<tr class="${!i.active ? 'off' : i.low ? 'low' : ''}" data-id="${i.id}"><td><b>${esc(i.code)}</b></td><td>${esc(i.name)} ${i.low && i.active ? '<span class="pill bad">low</span>' : ''}</td><td>${esc(i.category)}</td>
      <td class="n"><b>${qfmt(i.qty, i.unit)}</b></td><td class="n">${money(i.avg_cost)}</td><td class="n">${money(i.stock_value)}</td><td class="n">${qfmt(i.min_qty, i.unit)}</td>
      <td><button class="btn small ghost" data-m="edit">Edit</button></td></tr>`).join('') || '<tr><td colspan="8" class="empty">No materials yet</td></tr>'}</tbody></table></div>`;
  $('#whForm').onsubmit = guard(async (e) => { e.preventDefault(); const it = await api('POST', '/api/wh/items', Object.fromEntries(new FormData(e.target).entries())); toast(`${it.name} added · ${it.code}`); RENDER.warehouse(); });
  $$('#whBody tr[data-id] [data-m=edit]').forEach((b) => (b.onclick = guard(async () => {
    const it = items.find((x) => x.id == b.closest('tr').dataset.id);
    const r = await dlg({ title: `Edit ${it.code}`, ok: 'Save', fields: [
      { name: 'name', label: 'Name', value: it.name }, { name: 'category', label: 'Category', value: it.category },
      { name: 'unit', label: 'Unit', type: 'select', value: it.unit, options: [...new Set([it.unit, ...UNITS])].map((u) => [u, u]) },
      { name: 'min_qty', label: 'Reorder level', type: 'number', step: 'any', value: it.min_qty },
      { name: 'active', label: 'Status', type: 'select', value: it.active ? '1' : '0', options: [['1', 'Active'], ['0', 'Hidden']] }] });
    if (r) { await api('PUT', '/api/wh/items/' + it.id, { ...r, active: r.active === '1' }); toast('Saved'); RENDER.warehouse(); }
  })));
}

// ---- history
async function whHistory() {
  const b = $('#whBody');
  b.innerHTML = `<div class="inline-form"><label>From <input type="date" id="mFrom" value="${state.mFrom || thisMonth() + '-01'}"></label>
    <label>To <input type="date" id="mTo" value="${state.mTo || today()}"></label><label class="muted"><input type="checkbox" id="mRec" ${state.mRec ? 'checked' : ''}> include recipe use per order</label><button class="btn" id="mGo">Show</button></div><div id="mList"></div>`;
  const load = guard(async () => {
    state.mFrom = $('#mFrom').value; state.mTo = $('#mTo').value; state.mRec = $('#mRec').checked;
    const [r, locs] = await Promise.all([api('GET', `/api/wh/moves?from=${state.mFrom}&to=${state.mTo}`), api('GET', '/api/locations')]);
    const ln = Object.fromEntries(locs.map((l) => [l.id, l.name]));
    const moves = r.moves.filter((m) => state.mRec || m.ref !== 'recipe');
    $('#mList').innerHTML = `<div class="tiles">${tile('Bought', money(r.totals.in))}${tile('Used (recipes + manual)', money(r.totals.out), 'hl')}${tile('Waste & losses', money(r.totals.waste))}</div>
      <div class="scroll"><table class="tbl"><thead><tr><th>Time</th><th>What</th><th>Material</th><th class="n">Qty</th><th>Where</th><th class="n">Value</th><th>Note</th><th>By</th></tr></thead><tbody>
      ${moves.slice(0, 600).map((m) => `<tr><td>${m.created_at.slice(5, 16)}</td><td><span class="pill ${MOVE_LABEL[m.move_type]?.[1] || ''}">${MOVE_LABEL[m.move_type]?.[0] || m.move_type}</span></td><td>${esc(m.name)}</td>
        <td class="n">${qfmt(m.qty, m.unit)}</td><td>${esc(ln[m.location_id] || '')}${m.to_location_id ? ' → ' + esc(ln[m.to_location_id] || '') : ''}</td><td class="n">${money(m.total_cost)}</td>
        <td>${esc([m.supplier, m.note, m.order_id ? 'order #' + m.order_id : ''].filter(Boolean).join(' · '))}</td><td>${esc(m.created_by_name || '')}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">Nothing in these dates</td></tr>'}
      </tbody></table></div>${moves.length > 600 ? '<p class="muted small">Showing the latest 600.</p>' : ''}`;
  });
  $('#mGo').onclick = load; await load();
}

// ---- recipe editor (called from Menu items)
async function editRecipe(it) {
  const [rc, mats] = await Promise.all([api('GET', '/api/recipes/' + it.id), api('GET', '/api/wh/items')]);
  const scopes = [['', 'Every plate'], ...it.modifiers.flatMap((g) => g.options.map((o) => [g.name + '|' + o.name, `Only with ${g.name}: ${o.name}`]))];
  const unitsFor = (u) => (u === 'kg' ? ['g', 'kg'] : u === 'litre' ? ['ml', 'litre'] : [u]);
  const toBase = (q, from, base) => (from === 'g' && base === 'kg') || (from === 'ml' && base === 'litre') ? q / 1000 : q;
  let rows = rc.lines.map((l) => { const m = mats.find((x) => x.id === l.wh_item_id) || { unit: l.unit }; const small = ['kg', 'litre'].includes(m.unit) && l.qty < 1;
    return { wh_item_id: l.wh_item_id, qty: small ? Math.round(l.qty * 100000) / 100 : l.qty, unit: small ? (m.unit === 'kg' ? 'g' : 'ml') : m.unit, scope: l.modifier_name ? l.modifier_group + '|' + l.modifier_name : '' }; });
  const r = await dlg({ title: `Recipe · ${it.name}`, ok: 'Save recipe',
    msg: 'How much of each material goes into one plate. Every time this item goes to the kitchen these amounts come out of that station\'s kitchen store.',
    html: `<div id="rcRows"></div><button type="button" class="btn small" id="rcAdd">+ Ingredient</button><div class="row-between"><span class="muted">Cost of one plate (every-plate lines)</span><b id="rcCost"></b></div>`,
    onRender(f) {
      const box = $('#rcRows', f);
      const draw = () => {
        box.innerHTML = rows.map((x, i) => { const m = mats.find((y) => y.id == x.wh_item_id) || mats[0] || { unit: 'kg' };
          return `<div class="rcrow" data-i="${i}"><select data-k="wh_item_id">${mats.map((y) => `<option value="${y.id}" ${y.id == x.wh_item_id ? 'selected' : ''}>${esc(y.name)}</option>`).join('')}</select>
            <input data-k="qty" type="number" step="any" min="0" value="${x.qty}" style="width:80px"><select data-k="unit">${unitsFor(m.unit).map((u) => `<option ${u === x.unit ? 'selected' : ''}>${u}</option>`).join('')}</select>
            <select data-k="scope">${scopes.map(([v, l]) => `<option value="${esc(v)}" ${v === x.scope ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select><button type="button" class="px" data-del="${i}">×</button></div>`; }).join('') || '<div class="muted small">No ingredients yet.</div>';
        let cost = 0; rows.forEach((x) => { const m = mats.find((y) => y.id == x.wh_item_id); if (m && !x.scope) cost += toBase(Number(x.qty) || 0, x.unit, m.unit) * m.avg_cost; });
        $('#rcCost', f).textContent = `${money(cost)}${it.price ? ` · ${Math.round((cost / it.price) * 1000) / 10}% of the price` : ''}`;
        $$('.rcrow', box).forEach((rw) => { const i = Number(rw.dataset.i);
          $$('[data-k]', rw).forEach((el) => (el.onchange = el.oninput = () => { rows[i][el.dataset.k] = el.value; if (el.dataset.k === 'wh_item_id') { const m = mats.find((y) => y.id == el.value); rows[i].unit = unitsFor(m.unit)[0]; draw(); } else if (el.dataset.k !== 'qty') draw(); else draw2(); }));
          $('[data-del]', rw).onclick = () => { rows.splice(i, 1); draw(); }; });
      };
      const draw2 = () => { let cost = 0; rows.forEach((x) => { const m = mats.find((y) => y.id == x.wh_item_id); if (m && !x.scope) cost += toBase(Number(x.qty) || 0, x.unit, m.unit) * m.avg_cost; }); $('#rcCost', f).textContent = `${money(cost)}${it.price ? ` · ${Math.round((cost / it.price) * 1000) / 10}% of the price` : ''}`; };
      $('#rcAdd', f).onclick = () => { if (!mats.length) return toast('Add materials in the warehouse first', true); const m = mats[0]; rows.push({ wh_item_id: m.id, qty: '', unit: unitsFor(m.unit)[0], scope: '' }); draw(); };
      draw();
    } });
  if (!r) return;
  const lines = rows.filter((x) => Number(x.qty) > 0).map((x) => { const m = mats.find((y) => y.id == x.wh_item_id); const [g, o] = x.scope ? x.scope.split('|') : [null, null];
    return { wh_item_id: Number(x.wh_item_id), qty: toBase(Number(x.qty), x.unit, m.unit), modifier_group: g, modifier_name: o }; });
  await api('PUT', '/api/recipes/' + it.id, { lines }); toast(`Recipe saved · ${lines.length} ingredient(s)`);
}

// ================= STAFF & SALARIES (admin) =================
RENDER.staff = guard(async () => {
  const v = $('#view-staff');
  state.payMonth = state.payMonth || thisMonth();
  v.innerHTML = `<div class="row-between"><h2>Staff & salaries</h2><div class="tabs">
    <button data-tab="payroll" class="${state.staffTab === 'payroll' ? 'active' : ''}">Monthly payroll</button>
    <button data-tab="emps" class="${state.staffTab === 'emps' ? 'active' : ''}">Employees</button></div></div><div id="stBody"></div>`;
  $$('[data-tab]', v).forEach((b) => (b.onclick = () => { state.staffTab = b.dataset.tab; RENDER.staff(); }));
  return state.staffTab === 'emps' ? staffList() : payrollView();
});
async function staffList() {
  const emps = await api('GET', '/api/employees?all=1');
  $('#stBody').innerHTML = `<div class="panel"><h3>Add employee</h3><form id="empForm" class="form-grid">
      <label>Full name<input name="full_name" required></label><label>Position<input name="position" placeholder="Cook, Waiter, Rider…"></label>
      <label>Phone<input name="phone"></label><label>CNIC<input name="cnic"></label>
      <label>Monthly salary<input name="monthly_salary" type="number" min="0" required></label><label>Joining date<input name="join_date" type="date"></label>
      <button class="btn primary">+ Add employee</button></form></div>
    <div class="scroll"><table class="tbl"><thead><tr><th>Name</th><th>Position</th><th>Phone</th><th>CNIC</th><th class="n">Salary</th><th>Joined</th><th>Status</th><th></th></tr></thead><tbody>
    ${emps.map((e) => `<tr class="${e.active ? '' : 'off'}" data-id="${e.id}"><td><b>${esc(e.full_name)}</b></td><td>${esc(e.position || '')}</td><td>${esc(e.phone || '')}</td><td>${esc(e.cnic || '')}</td>
      <td class="n">${money(e.monthly_salary)}</td><td>${esc(e.join_date || '')}</td><td>${e.active ? 'Active' : 'Left'}</td><td><button class="btn small" data-a="edit">Edit</button></td></tr>`).join('')
      || '<tr><td colspan="8" class="empty">No employees yet</td></tr>'}</tbody></table></div>`;
  $('#empForm').onsubmit = guard(async (e) => { e.preventDefault(); await api('POST', '/api/employees', Object.fromEntries(new FormData(e.target).entries())); toast('Employee added'); RENDER.staff(); });
  $$('#stBody tr[data-id]').forEach((tr) => ($('[data-a=edit]', tr).onclick = guard(async () => {
    const e = emps.find((x) => x.id == tr.dataset.id);
    const r = await dlg({ title: `Edit ${e.full_name}`, ok: 'Save', fields: [
      { name: 'full_name', label: 'Full name', value: e.full_name }, { name: 'position', label: 'Position', value: e.position },
      { name: 'phone', label: 'Phone', value: e.phone }, { name: 'cnic', label: 'CNIC', value: e.cnic },
      { name: 'monthly_salary', label: 'Monthly salary', type: 'number', value: e.monthly_salary }, { name: 'join_date', label: 'Joining date', type: 'date', value: e.join_date },
      { name: 'active', label: 'Status', type: 'select', value: e.active ? '1' : '0', options: [['1', 'Active'], ['0', 'Left the job']] }] });
    if (!r) return;
    await api('PUT', '/api/employees/' + e.id, { ...r, active: r.active === '1' }); toast('Saved'); RENDER.staff();
  })));
}
async function payrollView() {
  const p = await api('GET', '/api/payroll?month=' + state.payMonth);
  const t = p.totals;
  $('#stBody').innerHTML = `<div class="inline-form"><label>Month <input type="month" id="pMonth" value="${state.payMonth}"></label></div>
    <div class="tiles">${tile('Salaries', money(t.salary))}${tile('Bonuses', money(t.bonus))}${tile('Deductions', money(t.deduction))}
      ${tile('Total payable', money(t.payable), 'hl')}${tile('Paid', money(t.paid))}${tile('Still to pay', money(t.remaining), t.remaining > 0 ? 'yl' : '')}</div>
    <div class="scroll"><table class="tbl"><thead><tr><th>Employee</th><th class="n">Salary</th><th class="n">Bonus</th><th class="n">Deduction</th><th class="n">Payable</th><th class="n">Paid</th><th class="n">Remaining</th><th></th></tr></thead><tbody>
    ${p.employees.map((e) => `<tr data-id="${e.id}"><td><b>${esc(e.full_name)}</b><div class="muted">${esc(e.position || '')}</div></td><td class="n">${money(e.monthly_salary)}</td>
      <td class="n">${money(e.bonus)}</td><td class="n">${money(e.deduction)}</td><td class="n"><b>${money(e.payable)}</b></td><td class="n">${money(e.paid)}</td>
      <td class="n ${e.remaining > 0 ? 'neg' : 'pos'}"><b>${money(e.remaining)}</b></td>
      <td class="row"><button class="btn small accent" data-a="pay">Pay / advance</button><button class="btn small" data-a="adj">Bonus / deduction</button>${e.payments.length ? `<button class="btn small ghost" data-a="hist">History (${e.payments.length})</button>` : ''}</td></tr>
      <tr class="hidden" data-hist="${e.id}"><td colspan="8"><table class="tbl"><tbody>${e.payments.map((x) => `<tr><td>${x.created_at}</td><td>${x.amount ? 'Paid ' + money(x.amount) + ' (' + x.method + ')' : ''}${x.bonus ? ' Bonus ' + money(x.bonus) : ''}${x.deduction ? ' Deduction ' + money(x.deduction) : ''}</td><td>${esc(x.note || '')}</td><td>${esc(x.created_by_name || '')}</td><td><button class="btn small danger" data-del="${x.id}">Delete</button></td></tr>`).join('')}</tbody></table></td></tr>`).join('')
      || '<tr><td colspan="8" class="empty">Add employees first (Employees tab)</td></tr>'}</tbody>
    <tfoot><tr><td>Total</td><td class="n">${money(t.salary)}</td><td class="n">${money(t.bonus)}</td><td class="n">${money(t.deduction)}</td><td class="n">${money(t.payable)}</td><td class="n">${money(t.paid)}</td><td class="n">${money(t.remaining)}</td><td></td></tr></tfoot></table></div>`;
  $('#pMonth').onchange = (e) => { state.payMonth = e.target.value; RENDER.staff(); };
  $$('#stBody tr[data-id]').forEach((tr) => {
    const e = p.employees.find((x) => x.id == tr.dataset.id);
    $('[data-a=pay]', tr).onclick = guard(async () => {
      const r = await dlg({ title: `Pay ${e.full_name} · ${monthName(p.month)}`, msg: `Remaining for this month: ${money(e.remaining)}`, ok: 'Record payment', fields: [
        { name: 'amount', label: 'Amount paid', type: 'number', value: Math.max(0, e.remaining) },
        { name: 'method', label: 'Paid by', type: 'select', options: [['cash', 'Cash (from the counter)'], ['bank', 'Bank transfer']] },
        { name: 'note', label: 'Note', placeholder: 'e.g. advance, full salary' }] });
      if (!r) return;
      await api('POST', '/api/salary-payments', { employee_id: e.id, month: p.month, ...r }); toast('Payment recorded'); RENDER.staff();
    });
    $('[data-a=adj]', tr).onclick = guard(async () => {
      const r = await dlg({ title: `Bonus / deduction · ${e.full_name}`, ok: 'Save', fields: [
        { name: 'bonus', label: 'Bonus / overtime', type: 'number', value: 0 }, { name: 'deduction', label: 'Deduction (absence, loss…)', type: 'number', value: 0 },
        { name: 'note', label: 'Reason' }] });
      if (!r) return;
      await api('POST', '/api/salary-payments', { employee_id: e.id, month: p.month, amount: 0, ...r }); toast('Saved'); RENDER.staff();
    });
    const h = $('[data-a=hist]', tr); if (h) h.onclick = () => $(`[data-hist="${e.id}"]`).classList.toggle('hidden');
  });
  $$('[data-del]', $('#stBody')).forEach((b) => (b.onclick = guard(async () => {
    if (!(await dlg({ title: 'Delete this entry?', ok: 'Delete', danger: true }))) return;
    await api('DELETE', '/api/salary-payments/' + b.dataset.del); RENDER.staff();
  })));
}

// ================= EXPENSES (admin) =================
RENDER.expenses = guard(async () => {
  const v = $('#view-expenses');
  const from = state.eFrom || thisMonth() + '-01', to = state.eTo || today();
  const r = await api('GET', `/api/expenses?from=${from}&to=${to}`);
  const byCat = {}; r.expenses.forEach((x) => (byCat[x.category] = (byCat[x.category] || 0) + x.amount));
  v.innerHTML = `<h2>Expenses</h2>
    <div class="panel"><h3>Add expense</h3><form id="expForm" class="form-grid">
      <label>Date<input name="exp_date" type="date" value="${today()}"></label>
      <label>Category<select name="category">${r.categories.map((c) => `<option>${c}</option>`).join('')}</select></label>
      <label>Description<input name="description" placeholder="e.g. LESCO bill November"></label>
      <label>Amount<input name="amount" type="number" min="1" required></label>
      <label>Paid by<select name="method"><option value="cash">Cash</option><option value="card">Card</option><option value="bank">Bank</option></select></label>
      <button class="btn primary">+ Add</button></form></div>
    <div class="inline-form"><label>From <input type="date" id="eFrom" value="${from}"></label><label>To <input type="date" id="eTo" value="${to}"></label><button class="btn" id="eGo">Show</button></div>
    <div class="tiles">${tile('Total', money(r.total), 'hl')}${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, a]) => tile(esc(c), money(a))).join('')}</div>
    <div class="scroll"><table class="tbl"><thead><tr><th>Date</th><th>Category</th><th>Description</th><th class="n">Amount</th><th>Paid by</th><th>By</th><th></th></tr></thead><tbody>
    ${r.expenses.map((x) => `<tr><td>${x.exp_date}</td><td>${esc(x.category)}</td><td>${esc(x.description || '')}</td><td class="n">${money(x.amount)}</td><td>${x.method}</td><td>${esc(x.created_by_name || '')}</td>
      <td><button class="btn small danger" data-del="${x.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">No expenses in these dates</td></tr>'}</tbody></table></div>`;
  $('#expForm').onsubmit = guard(async (e) => { e.preventDefault(); await api('POST', '/api/expenses', Object.fromEntries(new FormData(e.target).entries())); toast('Expense added'); RENDER.expenses(); });
  $('#eGo').onclick = () => { state.eFrom = $('#eFrom').value; state.eTo = $('#eTo').value; RENDER.expenses(); };
  $$('[data-del]', v).forEach((b) => (b.onclick = guard(async () => {
    if (!(await dlg({ title: 'Delete this expense?', ok: 'Delete', danger: true }))) return;
    await api('DELETE', '/api/expenses/' + b.dataset.del); RENDER.expenses();
  })));
});

// ================= CASH & CARD (admin) =================
RENDER.cash = guard(async () => {
  const day = state.cashDay || today();
  const c = await api('GET', '/api/cash-day?day=' + day);
  const diff = c.difference;
  $('#view-cash').innerHTML = `<h2>Day closing (cash & card)</h2>
    <div class="inline-form"><label>Day <input type="date" id="cDay" value="${day}"></label>
      ${c.closed_at ? `<span class="pill ok">Closed by ${esc(c.closed_by_name || '')} at ${c.closed_at.slice(11, 16)}</span>` : '<span class="pill warn">Not closed yet</span>'}</div>
    <div class="grid2">
      <div class="panel"><h3>Cash drawer</h3>
        <table class="tbl pnl"><tbody>
          <tr><td>Opening cash (in drawer at start)</td><td class="n"><input id="cOpen" type="number" min="0" value="${c.opening_cash}" style="width:130px"></td></tr>
          <tr><td>+ Cash sales (${c.paid_orders} paid orders)</td><td class="n">${money(c.cash_sales)}</td></tr>
          <tr><td>− Expenses paid in cash</td><td class="n">${money(c.cash_expenses)}</td></tr>
          <tr><td>− Salaries paid in cash</td><td class="n">${money(c.cash_salaries)}</td></tr>
          <tr><td>− Refunds paid in cash</td><td class="n">${money(c.cash_refunds)}</td></tr>
          <tr class="sum"><td>Cash that should be in the drawer</td><td class="n">${money(c.expected_cash)}</td></tr>
          <tr><td>Cash actually counted</td><td class="n"><input id="cCount" type="number" min="0" value="${c.counted_cash ?? ''}" placeholder="count it" style="width:130px"></td></tr>
          <tr class="big"><td>${diff == null ? 'Difference' : diff === 0 ? 'Balanced' : diff < 0 ? 'Short' : 'Over'}</td><td class="n ${diff < 0 ? 'neg' : 'pos'}">${diff == null ? '—' : money(diff)}</td></tr>
        </tbody></table>
        <label class="muted" style="display:block;margin:10px 0">Note<input id="cNote" value="${esc(c.note || '')}" style="width:100%"></label>
        <div class="row"><button class="btn" id="cSaveOpen">Save opening cash</button><button class="btn primary" id="cClose">Save count &amp; close day</button></div>
      </div>
      <div class="panel"><h3>Card & online</h3>
        <table class="tbl pnl"><tbody>
          <tr><td>Card payments (check against the card machine)</td><td class="n">${money(c.card_sales)}</td></tr>
          <tr><td>Online payments (JazzCash / Easypaisa / bank)</td><td class="n">${money(c.online_sales)}</td></tr>
          <tr><td>Expenses paid by card or bank</td><td class="n">${money(c.other_expenses)}</td></tr>
          <tr><td>Salaries paid by bank</td><td class="n">${money(c.other_salaries)}</td></tr>
          <tr class="sum"><td>Total sales today (all methods)</td><td class="n">${money(c.cash_sales + c.card_sales + c.online_sales)}</td></tr>
        </tbody></table></div>
    </div>`;
  $('#cDay').onchange = (e) => { state.cashDay = e.target.value; RENDER.cash(); };
  $('#cSaveOpen').onclick = guard(async () => { await api('PUT', '/api/cash-day', { day, opening_cash: $('#cOpen').value || 0, note: $('#cNote').value }); toast('Opening cash saved'); RENDER.cash(); });
  $('#cClose').onclick = guard(async () => {
    if ($('#cCount').value === '') throw new Error('Count the cash and enter the amount first');
    await api('PUT', '/api/cash-day', { day, opening_cash: $('#cOpen').value || 0, counted_cash: $('#cCount').value, note: $('#cNote').value }); toast('Day closed'); RENDER.cash();
  });
});

// ================= MONTHLY AUDIT REPORT (admin) =================
RENDER.sales = guard(async () => {
  const v = $('#view-sales'), d0 = today();
  const r = state.salesRange || { from: d0, to: d0, label: 'Today' };
  const range = (label) => { const d = new Date(d0 + 'T12:00:00'); const iso = (x) => x.toISOString().slice(0, 10);
    if (label === 'Today') return { from: d0, to: d0, label };
    if (label === 'Yesterday') { d.setDate(d.getDate() - 1); return { from: iso(d), to: iso(d), label }; }
    if (label === 'This week') { const s = new Date(d); s.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return { from: iso(s), to: d0, label }; }
    return { from: d0.slice(0, 8) + '01', to: d0, label: 'This month' }; };
  const x = await api('GET', `/api/reports/sales?from=${r.from}&to=${r.to}`), t = x.totals;
  const net = t.total - t.refunds;
  const praSent = x.pra.filter((p) => ['sent', 'ok', 'done'].includes(p.st)).reduce((a, p) => a + p.n, 0), praAll = x.pra.reduce((a, p) => a + p.n, 0);
  v.innerHTML = `<div class="row-between no-print"><h2>Sales report</h2><div class="row">
      <div class="tabs">${['Today', 'Yesterday', 'This week', 'This month'].map((l) => `<button data-rg="${l}" class="${r.label === l ? 'active' : ''}">${l}</button>`).join('')}</div>
      <label class="small">From <input type="date" id="srFrom" value="${r.from}"></label><label class="small">To <input type="date" id="srTo" value="${r.to}"></label>
      <button class="btn small" id="srGo">Show</button><button class="btn small" id="srPrint">Print</button></div></div>
    <p class="muted">${r.from === r.to ? r.from : r.from + ' to ' + r.to} · ${t.orders} paid orders</p>
    <div class="tiles">${tile('Total sales', money(t.total), 'hl')}${tile('💵 Cash', money(t.cash))}${tile('💳 Card', money(t.card))}${t.online ? tile('Online', money(t.online)) : ''}
      ${tile(`GST / tax (${x.tax_percent}%)`, money(t.tax))}${tile('Discounts', money(t.discount))}${tile('Refunds', money(t.refunds))}</div>
    <div class="grid2">
      <div class="panel"><h3>Money</h3><table class="tbl"><tbody>
        <tr><td>Food sales (before tax)</td><td class="n">${money(t.gross)}</td></tr><tr><td>− Discounts</td><td class="n">${money(t.discount)}</td></tr>
        <tr><td>+ GST / sales tax</td><td class="n">${money(t.tax)}</td></tr>${t.delivery ? `<tr><td>+ Delivery charges</td><td class="n">${money(t.delivery)}</td></tr>` : ''}
        <tr><td><b>Total collected</b></td><td class="n"><b>${money(t.total)}</b></td></tr><tr><td>− Refunds</td><td class="n">${money(t.refunds)}</td></tr>
        <tr><td><b>Net sales</b></td><td class="n"><b>${money(net)}</b></td></tr>
        <tr><td>− Expenses</td><td class="n">${money(x.expenses)}</td></tr><tr><td>Stock wasted (cost)</td><td class="n">${money(x.waste)}</td></tr></tbody></table></div>
      <div class="panel"><h3>How it was paid</h3><table class="tbl"><tbody>
        <tr><td>💵 Cash</td><td class="n">${money(t.cash)}</td><td class="n muted">${t.total ? Math.round((t.cash / t.total) * 100) : 0}%</td></tr>
        <tr><td>💳 Card</td><td class="n">${money(t.card)}</td><td class="n muted">${t.total ? Math.round((t.card / t.total) * 100) : 0}%</td></tr>
        ${t.online ? `<tr><td>Online</td><td class="n">${money(t.online)}</td><td></td></tr>` : ''}</tbody></table>
        <h3 class="mt">By order type</h3><table class="tbl"><tbody>${x.byType.map((b) => `<tr><td>${TYPE_LABEL[b.order_type]}</td><td class="n">${b.orders}</td><td class="n">${money(b.amount)}</td></tr>`).join('') || '<tr><td class="empty">—</td></tr>'}</tbody></table>
        <h3 class="mt">PRA</h3><p class="small">${x.pra_on ? `${praSent} of ${praAll} invoices sent to PRA` : 'Sending invoices to PRA is off (Settings → Taxes &amp; PRA).'}</p></div></div>
    ${x.byDay.length > 1 ? `<div class="panel"><h3>Day by day</h3><table class="tbl"><thead><tr><th>Day</th><th class="n">Orders</th><th class="n">Cash</th><th class="n">Card</th><th class="n">GST</th><th class="n">Total</th></tr></thead><tbody>
      ${x.byDay.map((d) => `<tr><td>${d.day}</td><td class="n">${d.orders}</td><td class="n">${money(d.cash)}</td><td class="n">${money(d.card)}</td><td class="n">${money(d.tax)}</td><td class="n"><b>${money(d.amount)}</b></td></tr>`).join('')}</tbody></table></div>` : ''}
    <div class="panel"><h3>Best sellers</h3><table class="tbl"><tbody>${x.top.map((i) => `<tr><td>${esc(i.item_name)}</td><td class="n">${i.qty}</td><td class="n">${money(i.amount)}</td></tr>`).join('') || '<tr><td class="empty">No sales yet</td></tr>'}</tbody></table></div>`;
  $$('[data-rg]', v).forEach((b) => (b.onclick = () => { state.salesRange = range(b.dataset.rg); RENDER.sales(); }));
  $('#srGo').onclick = () => { state.salesRange = { from: $('#srFrom').value, to: $('#srTo').value, label: '' }; RENDER.sales(); };
  $('#srPrint').onclick = () => doPrint('p-report');
});
RENDER.report = guard(async () => {
  const month = state.repMonth || thisMonth();
  const r = await api('GET', '/api/reports/monthly?month=' + month);
  const s = r.sales, w = r.warehouse, p = r.pnl;
  const typeRow = (t) => { const b = s.by_type.find((x) => x.order_type === t) || { orders: 0, amount: 0 }; return `<tr><td>${TYPE_LABEL[t]}</td><td class="n">${b.orders}</td><td class="n">${money(b.amount)}</td></tr>`; };
  const maxD = Math.max(1, ...r.daily.map((d) => d.sales));
  $('#view-report').innerHTML = `
    <div class="row-between no-print"><h2>Monthly audit report</h2>
      <div class="row"><input type="month" id="rMonth" value="${month}"><button class="btn primary" id="rPrint">Print / save as PDF</button></div></div>
    <div class="report-head">${r.settings.logo ? `<img src="${esc(r.settings.logo)}" alt="">` : ''}<div><h2 style="margin:0">${esc(r.settings.restaurant_name)} · ${monthName(month)}</h2>
      <div class="muted">${esc(r.settings.address)} · generated ${r.generated_at}</div></div></div>

    <div class="tiles">
      ${tile('Net sales (excl. tax)', money(p.revenue), 'hl')}${tile('Orders', s.orders)}${tile('Warehouse used + waste', money(p.cogs))}
      ${tile('Salaries paid', money(p.salaries))}${tile('Expenses', money(p.expenses))}
      ${tile(p.net_profit < 0 ? 'Net loss' : 'Net profit', `<span class="${p.net_profit < 0 ? 'neg' : 'pos'}">${money(p.net_profit)}</span>`, 'yl')}
    </div>

    <div class="grid2">
      <div class="panel"><h3>Profit &amp; loss</h3><table class="tbl pnl"><tbody>
        <tr><td>Sales collected (incl. tax)</td><td class="n">${money(s.net)}</td></tr>
        <tr><td>− Tax collected</td><td class="n">${money(s.tax)}</td></tr>
        <tr><td>− Refunds (${s.refund_count}, excluding their tax)</td><td class="n">${money(s.refunds - s.refunds_tax)}</td></tr>
        <tr class="sum"><td>Revenue</td><td class="n">${money(p.revenue)}</td></tr>
        <tr><td>− Warehouse stock used in kitchen</td><td class="n">${money(w.used)}</td></tr>
        <tr><td>− Stock wasted</td><td class="n">${money(w.waste)}</td></tr>
        <tr class="sum"><td>Gross profit</td><td class="n">${money(p.gross_profit)}</td></tr>
        <tr><td>− Staff salaries paid</td><td class="n">${money(p.salaries)}</td></tr>
        <tr><td>− Other expenses</td><td class="n">${money(p.expenses)}</td></tr>
        <tr class="big"><td>${p.net_profit < 0 ? 'Net loss' : 'Net profit'}</td><td class="n ${p.net_profit < 0 ? 'neg' : 'pos'}">${money(p.net_profit)}</td></tr>
        <tr><td>Net margin</td><td class="n">${p.margin}%</td></tr>
        <tr><td>Food cost (stock used ÷ revenue)</td><td class="n">${p.food_cost_pct}%</td></tr>
      </tbody></table></div>

      <div class="panel"><h3>Sales &amp; orders</h3><table class="tbl"><thead><tr><th>Order type</th><th class="n">Orders</th><th class="n">Amount</th></tr></thead><tbody>
        ${typeRow('dine_in')}${typeRow('takeaway')}${typeRow('delivery')}</tbody>
        <tfoot><tr><td>Total paid orders</td><td class="n">${s.orders}</td><td class="n">${money(s.net)}</td></tr></tfoot></table>
        <table class="tbl pnl" style="margin-top:10px"><tbody>
          <tr><td>Gross (menu prices)</td><td class="n">${money(s.gross)}</td></tr><tr><td>Discounts given</td><td class="n">${money(s.discount)}</td></tr>
          <tr><td>Delivery charges</td><td class="n">${money(s.delivery_charges)}</td></tr><tr><td>Average order</td><td class="n">${money(s.avg_order)}</td></tr>
          <tr><td>Cancelled orders</td><td class="n">${s.cancelled_orders} (${money(s.cancelled_amount)})</td></tr>
          <tr class="sum"><td>Cash received</td><td class="n">${money(s.cash)}</td></tr><tr><td>Card</td><td class="n">${money(s.card)}</td></tr><tr><td>Online</td><td class="n">${money(s.online)}</td></tr>
        </tbody></table></div>
    </div>

    <div class="panel"><h3>Warehouse · what came in and what was used</h3>
      <div class="tiles">${tile('Purchased (stock in)', money(w.purchases))}${tile('Used in kitchen', money(w.used), 'hl')}${tile('Wasted', money(w.waste))}${tile('Stock value now', money(w.stock_value_now))}</div>
      <div class="scroll"><table class="tbl"><thead><tr><th>Item</th><th class="n">Received</th><th class="n">Received value</th><th class="n">Used</th><th class="n">Used value</th><th class="n">Waste</th><th class="n">Waste value</th><th class="n">In stock now</th></tr></thead><tbody>
      ${w.items.map((x) => `<tr><td>${esc(x.code)} · ${esc(x.name)}</td><td class="n">${fmt(x.in_qty)} ${esc(x.unit)}</td><td class="n">${money(x.in_value)}</td><td class="n">${fmt(x.used_qty)} ${esc(x.unit)}</td>
        <td class="n"><b>${money(x.used_value)}</b></td><td class="n">${fmt(x.waste_qty)} ${esc(x.unit)}</td><td class="n">${money(x.waste_value)}</td><td class="n">${fmt(x.stock_now)} ${esc(x.unit)}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">No warehouse activity</td></tr>'}
      </tbody><tfoot><tr><td>Total</td><td></td><td class="n">${money(w.purchases)}</td><td></td><td class="n">${money(w.used)}</td><td></td><td class="n">${money(w.waste)}</td><td class="n">${money(w.stock_value_now)}</td></tr></tfoot></table></div></div>

    <div class="grid2">
      <div class="panel"><h3>Salaries</h3><div class="scroll"><table class="tbl"><thead><tr><th>Employee</th><th class="n">Payable</th><th class="n">Paid</th><th class="n">Remaining</th></tr></thead><tbody>
        ${r.salaries.employees.map((e) => `<tr><td>${esc(e.full_name)}<div class="muted">${esc(e.position || '')}</div></td><td class="n">${money(e.payable)}</td><td class="n">${money(e.paid)}</td><td class="n">${money(e.remaining)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No employees</td></tr>'}
        </tbody><tfoot><tr><td>Total</td><td class="n">${money(r.salaries.totals.payable)}</td><td class="n">${money(r.salaries.totals.paid)}</td><td class="n">${money(r.salaries.totals.remaining)}</td></tr></tfoot></table></div>
        <p class="muted">Profit counts salaries actually paid. Anything still unpaid is shown as remaining.</p></div>
      <div class="panel"><h3>Expenses by category</h3><table class="tbl"><tbody>
        ${r.expenses.by_category.map((x) => `<tr><td>${esc(x.category)} <span class="muted">(${x.n})</span></td><td class="n">${money(x.amount)}</td></tr>`).join('') || '<tr><td class="empty">No expenses</td></tr>'}
        </tbody><tfoot><tr><td>Total</td><td class="n">${money(r.expenses.total)}</td></tr></tfoot></table></div>
    </div>

    <div class="panel"><h3>Day by day</h3><div class="scroll"><table class="tbl"><thead><tr><th>Day</th><th class="n">Orders</th><th></th><th class="n">Sales</th><th class="n">Stock used</th><th class="n">Expenses</th></tr></thead><tbody>
      ${r.daily.map((d) => `<tr><td>${new Date(d.day + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</td><td class="n">${d.orders}</td>
        <td style="width:30%"><div class="bars"><div class="track"><div class="fill" style="width:${(d.sales / maxD) * 100}%"></div></div></div></td>
        <td class="n">${money(d.sales)}</td><td class="n">${money(d.stock_used)}</td><td class="n">${money(d.expenses)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No activity this month</td></tr>'}
    </tbody></table></div></div>

    <div class="panel"><h3>Best-selling items</h3><div class="scroll"><table class="tbl"><thead><tr><th>Code</th><th>Item</th><th class="n">Qty sold</th><th class="n">Amount</th></tr></thead><tbody>
      ${r.topItems.map((t) => `<tr><td>${esc(t.item_code)}</td><td>${esc(t.item_name)}</td><td class="n">${t.qty}</td><td class="n">${money(t.amount)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">—</td></tr>'}
    </tbody></table></div></div>`;
  $('#rMonth').onchange = (e) => { state.repMonth = e.target.value; RENDER.report(); };
  $('#rPrint').onclick = () => doPrint('p-report');
});

// ================= KITCHEN DISPLAY (KDS) =================
let kdsTimer = null, kdsSeen = null;
function beep() { try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(); o.connect(g); g.connect(a.destination); o.frequency.value = 880; g.gain.value = 0.15; o.start(); o.stop(a.currentTime + 0.25); } catch {} }
const mins = (from, now) => Math.max(0, Math.round((new Date(now.replace(' ', 'T')) - new Date(from.replace(' ', 'T'))) / 60000));
RENDER.kitchen = async () => {
  clearInterval(kdsTimer);
  await drawKds();
  kdsTimer = setInterval(() => { if ($('#view-kitchen').classList.contains('active')) drawKds(); else clearInterval(kdsTimer); }, 5000);
};
const drawKds = guard(async () => {
  const v = $('#view-kitchen');
  const fixed = state.user.role === 'kitchen' && state.user.station_id;
  const d = await api('GET', '/api/kds' + (!fixed && state.kdsStation ? '?station=' + state.kdsStation : ''));
  const ids = d.tickets.map((t) => t.id);
  if (kdsSeen && ids.some((i) => !kdsSeen.includes(i))) beep();
  kdsSeen = ids;
  const stName = d.station ? (d.stations.find((s) => s.id === d.station) || {}).name : 'All stations';
  const cols = [['New', d.tickets.filter((t) => t.status === 'new')], ['Cooking', d.tickets.filter((t) => ['accepted', 'preparing'].includes(t.status))], ['Ready', d.tickets.filter((t) => t.status === 'ready')]];
  const card = (k) => {
    const age = mins(k.created_at, d.now), late = age >= d.late_min ? 'late' : age >= d.late_min / 2 ? 'warn' : '';
    const onlyCancel = k.lines.every((l) => l.action === 'CANCEL');
    const head = k.order_type === 'dine_in' ? `Table ${k.table_no}` : `${TYPE_LABEL[k.order_type]} · token ${k.token_no || ''}`;
    const next = onlyCancel ? [['done', 'Got it']] : { new: [['preparing', 'Start cooking']], accepted: [['preparing', 'Start cooking']], preparing: [['ready', 'Ready']], ready: [['done', 'Served / bump'], ['recall', 'Recall']] }[k.status];
    return `<div class="kcard ${late} ${onlyCancel ? 'cancelcard' : ''}" data-id="${k.id}">
      <div class="khead"><b>${esc(head)}</b><span class="ktime">${age} min</span></div>
      <div class="muted small">#${k.order_id} · ticket ${k.revision}${k.kind === 'change' ? ' <b class="chg">CHANGE</b>' : ''} · ${esc(k.station)} · ${esc(k.waiter || '')}</div>
      ${k.lines.map((l) => `<div class="kline ${l.action === 'CANCEL' ? 'kcancel' : ''}"><span class="kq">${l.action === 'CANCEL' ? '−' : ''}${l.qty}</span>
        <div><b>${l.action === 'CANCEL' ? 'CANCEL ' : ''}${esc(l.item_name)}</b>${l.name_ur ? ` <span dir="rtl" lang="ur" class="ur">${esc(l.name_ur)}</span>` : ''}
        ${l.modifiers.map((m) => `<div class="kmod">+ ${esc(m.name)}</div>`).join('')}${l.note ? `<div class="knote">${esc(l.note)}</div>` : ''}</div></div>`).join('')}
      ${k.order_note ? `<div class="knote">Order: ${esc(k.order_note)}</div>` : ''}
      ${k.other_stations.length ? `<div class="muted small">Also: ${esc(k.other_stations.join(', '))}</div>` : ''}
      <div class="row">${next.map(([s, l]) => `<button class="btn small ${s === 'ready' || s === 'done' ? 'accent' : s === 'recall' ? 'ghost' : 'primary'}" data-s="${s}">${l}</button>`).join('')}
        <button class="btn small ghost" data-p="1">Print</button></div></div>`;
  };
  v.innerHTML = `<div class="row-between"><h2>Kitchen · ${esc(stName)}</h2>
      <div class="row">${fixed ? '' : `<select id="kSt"><option value="">All stations</option>${d.stations.map((s) => `<option value="${s.id}" ${s.id === d.station ? 'selected' : ''}>${esc(s.kitchen)} · ${esc(s.name)}</option>`).join('')}</select>`}
      <button class="btn" id="kSold">Sold-out items</button></div></div>
    ${d.failed_prints.length ? `<div class="banner bad">Printer problem: ${d.failed_prints.length} ticket(s) did not print (${esc(d.failed_prints[0].error || '')}). Use Print on the ticket.</div>` : ''}
    <div class="tomake"><b>To make now:</b> ${d.to_make.map((x) => `<span class="pill big">${x.qty} × ${esc(x.name)}</span>`).join('') || '<span class="muted">nothing waiting</span>'}</div>
    <div class="kds">${cols.map(([t, list]) => `<div class="col"><h3>${t}<span class="pill">${list.length}</span></h3>${list.map(card).join('') || '<div class="empty small">None</div>'}</div>`).join('')}</div>
    <p class="muted small">Refreshes every 5 seconds. A ticket turns amber at ${Math.round(d.late_min / 2)} minutes and red at ${d.late_min}.</p>`;
  const sel = $('#kSt', v); if (sel) sel.onchange = () => { state.kdsStation = sel.value; kdsSeen = null; drawKds(); };
  $('#kSold', v).onclick = soldOutPanel;
  $$('.kcard', v).forEach((c) => {
    $$('[data-s]', c).forEach((b) => (b.onclick = guard(async () => { await api('POST', `/api/kds/${c.dataset.id}/status`, { status: b.dataset.s }); drawKds(); })));
    $('[data-p]', c).onclick = guard(async () => showKot(await api('GET', '/api/kots/' + c.dataset.id)));
  });
});
const soldOutPanel = guard(async () => {
  const items = await api('GET', '/api/items');
  const st = state.user.role === 'kitchen' && state.user.station_id ? state.user.station_id : Number(state.kdsStation) || null;
  const list = items.filter((i) => !st || i.station_id === st);
  await dlg({ title: 'Sold-out items', ok: 'Done', msg: 'Tap to mark an item sold out or back on sale. Every till updates.',
    html: `<div class="soldlist">${list.map((i) => `<label class="opt"><input type="checkbox" data-so="${i.id}" ${i.sold_out ? 'checked' : ''}> <span>${esc(i.name)}</span><b>${i.sold_out ? 'Sold out' : ''}</b></label>`).join('')}</div>`,
    onRender(f) { $$('[data-so]', f).forEach((x) => (x.onchange = guard(async () => { await api('POST', `/api/items/${x.dataset.so}/sold-out`, { sold_out: x.checked }); x.parentElement.querySelector('b').textContent = x.checked ? 'Sold out' : ''; }))); } });
  state.items = await api('GET', '/api/items');
});

// ================= MENU ITEMS (manager) =================
// Option groups are edited as text, one group per line:  Spice | required | 1 | Mild:0, Medium:0, Hot:0
const groupsToText = (g) => (g || []).map((x) => `${x.name} | ${x.required ? 'required' : 'optional'} | ${x.max || 0} | ${x.options.map((o) => `${o.name}:${o.price}`).join(', ')}`).join('\n');
function textToGroups(t) {
  return t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [name, req, max, opts] = l.split('|').map((x) => (x || '').trim());
    if (!opts) throw new Error(`Option line needs 4 parts separated by | : "${l}"`);
    return { name, required: /^req/i.test(req), max: Number(max) || 0, options: opts.split(',').map((o) => { const [n, p] = o.split(':'); return { name: n.trim(), price: Number(p) || 0 }; }) };
  });
}
RENDER.menu = guard(async () => {
  const v = $('#view-menu');
  const [all, stations, locs] = await Promise.all([api('GET', '/api/items?all=1'), api('GET', '/api/stations'), api('GET', '/api/locations')]);
  const kitchens = locs.filter((l) => l.active && l.kind === 'kitchen');
  state.items = all.filter((i) => i.active);
  const stOpts = (sel) => stations.filter((s) => s.active).map((s) => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.kitchen)} · ${esc(s.name)}</option>`).join('');
  const q = (state.menuQ || '').toLowerCase();
  const rows = all.filter((i) => (state.menuHidden || i.active) && (!q || [i.name, i.code, i.category, i.name_ur || ''].some((x) => x.toLowerCase().includes(q))));
  v.innerHTML = `<h2>Menu items</h2>
    <div class="panel"><h3>Add item</h3><form id="itemForm" class="form-grid">
      <label>Name<input name="name" required placeholder="e.g. Broast Quarter"></label><label>Urdu name<input name="name_ur" dir="rtl" lang="ur" placeholder="بروسٹ"></label>
      <label>Category<input name="category" list="catList" placeholder="Broast, Burgers…"></label><datalist id="catList">${[...new Set(all.map((i) => i.category))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <label>Price<input name="price" type="number" min="0" required></label><label>Kitchen station<select name="station_id">${stOpts()}</select></label>
      <button class="btn primary">+ Add item</button></form>
      <p class="muted small">Codes are automatic (SB-0001…). Add sizes, spice levels and add-ons with the Options button. Hiding an item keeps old bills correct. A new price never changes an old bill.</p></div>
    <div class="row-between"><input id="invSearch" class="search narrow" placeholder="Search…" value="${esc(state.menuQ || '')}"><label class="muted"><input type="checkbox" id="invShowHidden" ${state.menuHidden ? 'checked' : ''}> Show hidden items</label></div>
    <div class="scroll" style="margin-top:10px"><table class="tbl"><thead><tr><th>Code</th><th>Name</th><th>Urdu</th><th>Category</th><th>Price</th><th>Station</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map((i) => `<tr class="${i.active ? '' : 'off'}" data-id="${i.id}"><td><b>${esc(i.code)}</b></td>
      <td><input data-f="name" value="${esc(i.name)}"></td><td><input data-f="name_ur" dir="rtl" lang="ur" value="${esc(i.name_ur || '')}"></td><td><input data-f="category" value="${esc(i.category)}"></td>
      <td><input data-f="price" type="number" value="${i.price}" style="width:90px"></td><td><select data-f="station_id">${stOpts(i.station_id)}</select></td>
      <td>${!i.active ? 'Hidden' : i.sold_out ? '<span class="pill bad">Sold out</span>' : 'On sale'}${i.modifiers.length ? `<div class="muted small">${i.modifiers.length} option group(s)</div>` : ''}</td>
      <td class="row"><button class="btn small" data-a="save">Save</button><button class="btn small" data-a="opts">Options</button><button class="btn small" data-a="recipe">Recipe</button>
        <button class="btn small" data-a="sold">${i.sold_out ? 'Back on sale' : 'Sold out'}</button><button class="btn small ${i.active ? 'danger' : ''}" data-a="toggle">${i.active ? 'Hide' : 'Show'}</button></td></tr>`).join('')
      || '<tr><td colspan="8" class="empty">No items yet. Add them above.</td></tr>'}</tbody></table></div>
    <div class="panel mt"><h3>Kitchens &amp; stations</h3>
      <p class="muted small">Every item belongs to a station. Each order splits into one kitchen ticket per station. Give a station a network printer (IP address, port 9100) and its tickets print there automatically; otherwise the kitchen screen shows them and can print them. Recipes take ingredients out of the kitchen store the station is linked to.</p>
      <div class="scroll"><table class="tbl"><thead><tr><th>Kitchen</th><th>Station</th><th>Takes stock from</th><th>Printer IP</th><th>Port</th><th>Status</th><th></th></tr></thead><tbody>
      ${stations.map((s) => `<tr class="${s.active ? '' : 'off'}" data-st="${s.id}"><td><input data-f="kitchen" value="${esc(s.kitchen)}"></td><td><input data-f="name" value="${esc(s.name)}"></td>
        <td><select data-f="location_id">${kitchens.map((k) => `<option value="${k.id}" ${k.id === s.location_id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select></td>
        <td><input data-f="printer_ip" value="${esc(s.printer_ip || '')}" placeholder="e.g. 192.168.1.50"></td><td><input data-f="printer_port" type="number" value="${s.printer_port}" style="width:80px"></td>
        <td>${s.active ? 'Open' : 'Closed'}</td><td class="row"><button class="btn small" data-a="save">Save</button><button class="btn small ${s.active ? 'danger' : ''}" data-a="toggle">${s.active ? 'Close' : 'Reopen'}</button></td></tr>`).join('')}
      </tbody></table></div>
      <form id="stForm" class="inline-form mt"><input name="kitchen" placeholder="Kitchen (e.g. Tandoor)" required><input name="name" placeholder="Station (e.g. Naan oven)" required>
        <input name="printer_ip" placeholder="Printer IP (optional)"><button class="btn primary">+ Add station</button></form></div>`;
  $('#itemForm').onsubmit = guard(async (e) => { e.preventDefault(); const it = await api('POST', '/api/items', Object.fromEntries(new FormData(e.target).entries())); toast(`${it.name} added · code ${it.code}`); RENDER.menu(); });
  $('#invSearch').oninput = (e) => { state.menuQ = e.target.value; clearTimeout(state._mq); state._mq = setTimeout(() => { RENDER.menu().then(() => { const s = $('#invSearch'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }); }, 300); };
  $('#invShowHidden').onchange = (e) => { state.menuHidden = e.target.checked; RENDER.menu(); };
  $$('tr[data-id]', v).forEach((tr) => {
    const id = tr.dataset.id, it = all.find((x) => x.id == id), val = (f) => $(`[data-f=${f}]`, tr).value;
    $('[data-a=save]', tr).onclick = guard(async () => { await api('PUT', '/api/items/' + id, { name: val('name'), name_ur: val('name_ur'), category: val('category'), price: Number(val('price')), station_id: val('station_id') }); toast('Item saved'); RENDER.menu(); });
    $('[data-a=toggle]', tr).onclick = guard(async () => { await api('PUT', '/api/items/' + id, { active: !it.active }); RENDER.menu(); });
    $('[data-a=sold]', tr).onclick = guard(async () => { await api('POST', `/api/items/${id}/sold-out`, { sold_out: !it.sold_out }); RENDER.menu(); });
    $('[data-a=recipe]', tr).onclick = guard(() => editRecipe(it));
    $('[data-a=opts]', tr).onclick = guard(async () => {
      const r = await dlg({ title: `Options · ${it.name}`, ok: 'Save options',
        msg: 'One group per line: name | required or optional | how many can be chosen (0 = any) | choice:extra price, choice:extra price',
        html: `<textarea name="t" rows="6" style="width:100%;font-family:ui-monospace,monospace;font-size:13px" placeholder="Size | required | 1 | Regular:0, Large:150&#10;Spice | required | 1 | Mild:0, Medium:0, Hot:0&#10;Extras | optional | 0 | Cheese slice:80, Jalapenos:50">${esc(groupsToText(it.modifiers))}</textarea>` });
      if (!r) return;
      await api('PUT', '/api/items/' + id, { modifiers: textToGroups(r.t) }); toast('Options saved'); RENDER.menu();
    });
  });
  $$('tr[data-st]', v).forEach((tr) => {
    const id = tr.dataset.st, s = stations.find((x) => x.id == id), val = (f) => $(`[data-f=${f}]`, tr).value;
    $('[data-a=save]', tr).onclick = guard(async () => { await api('PUT', '/api/stations/' + id, { kitchen: val('kitchen'), name: val('name'), location_id: val('location_id'), printer_ip: val('printer_ip'), printer_port: val('printer_port') }); toast('Station saved'); RENDER.menu(); });
    $('[data-a=toggle]', tr).onclick = guard(async () => { await api('PUT', '/api/stations/' + id, { active: !s.active }); RENDER.menu(); });
  });
  $('#stForm').onsubmit = guard(async (e) => { e.preventDefault(); await api('POST', '/api/stations', Object.fromEntries(new FormData(e.target).entries())); toast('Station added'); RENDER.menu(); });
});

// ================= AUDIT LOG (manager) =================
const ACTION_LABEL = { order_created: 'Order created', cancel_sent_items: 'Sent items cancelled', discount_override: 'Discount above limit', payment: 'Payment', order_cancelled: 'Order cancelled',
  refund: 'Refund', receipt_reprint: 'Receipt reprinted', approval_failed: 'Wrong manager PIN', price_changed: 'Price changed', item_sold_out: 'Marked sold out', item_back_on_sale: 'Back on sale',
  user_created: 'User created', user_changed: 'User changed', settings_changed: 'Settings changed', day_closed: 'Day closed', expense_deleted: 'Expense deleted', salary_entry_deleted: 'Salary entry deleted' };
RENDER.audit = guard(async () => {
  const from = state.auFrom || today(), to = state.auTo || today(), act = state.auAct || '';
  const r = await api('GET', `/api/audit?from=${from}&to=${to}${act ? '&action=' + encodeURIComponent(act) : ''}`);
  const v = $('#view-audit');
  v.innerHTML = `<h2>Activity log</h2><p class="muted">Every sensitive action, who did it, who approved it and why. Nobody can edit or delete these entries, including the owner.</p>
    <div class="inline-form"><label>From <input type="date" id="auFrom" value="${from}"></label><label>To <input type="date" id="auTo" value="${to}"></label>
      <select id="auAct"><option value="">All actions</option>${['refund', 'cancel', 'discount', 'reprint', 'approval_failed', 'price', 'sold_out', 'payment', 'user', 'stock', 'day_closed'].map((a) => `<option ${a === act ? 'selected' : ''}>${a}</option>`).join('')}</select>
      <button class="btn" id="auGo">Show</button></div>
    <div class="scroll"><table class="tbl"><thead><tr><th>Time</th><th>User</th><th>Action</th><th>Record</th><th>Details</th><th>Reason</th><th>Approved by</th></tr></thead><tbody>
    ${r.rows.map((x) => `<tr class="${/approval_failed|refund|cancel|discount|reprint/.test(x.action) ? 'low' : ''}"><td>${x.at}</td><td>${esc(x.user_name || '')}</td><td>${esc(ACTION_LABEL[x.action] || x.action.replace(/_/g, ' '))}</td>
      <td>${x.entity ? esc(x.entity) + (x.entity_id ? ' #' + x.entity_id : '') : ''}</td><td class="small" style="max-width:340px">${esc(x.details ? JSON.stringify(x.details).slice(0, 220) : '')}</td>
      <td>${esc(x.reason || '')}</td><td>${esc(x.approver_name || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">Nothing recorded in these dates</td></tr>'}</tbody></table></div>`;
  $('#auGo').onclick = () => { state.auFrom = $('#auFrom').value; state.auTo = $('#auTo').value; state.auAct = $('#auAct').value; RENDER.audit(); };
});

// ================= USERS (owner) =================
RENDER.users = guard(async () => {
  const [users, stations] = await Promise.all([api('GET', '/api/users'), api('GET', '/api/stations')]);
  const v = $('#view-users');
  const roleOpts = (sel) => Object.entries(ROLE_LABEL).filter(([k]) => NEW_ROLES.includes(k) || k === sel).map(([k, l]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${l}</option>`).join('');
  const stOpts = (sel) => `<option value="">All stations</option>` + stations.filter((s) => s.active).map((s) => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  v.innerHTML = `<h2>Users &amp; logins</h2>
    <div class="panel"><table class="tbl small"><tbody>
      <tr><td><b>Owner</b></td><td>Everything, including users, settings and salaries</td></tr>
      <tr><td><b>Manager</b></td><td>Approves voids, refunds and big discounts with a PIN · menu, stock, expenses, cash, reports, audit log</td></tr>
      <tr><td><b>Cashier</b></td><td>Dine-in tables, payments, receipts. Needs a manager PIN for cancels, refunds and big discounts</td></tr>
      <tr><td><b>Waiter</b></td><td>Opens tables and sends rounds to the kitchen. Cannot take payment</td></tr>
      <tr><td><b>Delivery / Takeaway</b></td><td>Its own counter board for takeaway and delivery, riders, payments</td></tr>
      <tr><td><b>Kitchen</b></td><td>Kitchen screen only (no prices). Can be tied to one station</td></tr>
      <tr><td><b>Warehouse</b></td><td>Stock only</td></tr></tbody></table>
      <p class="muted small">Managers and the admin need a PIN (4 to 6 digits) to approve on someone else's screen.</p></div>
    <form id="userForm" class="inline-form">
      <input name="full_name" placeholder="Full name" required><input name="username" placeholder="Username" required>
      <input name="password" type="password" placeholder="Password" required><select name="role">${roleOpts('cashier')}</select>
      <input name="pin" placeholder="PIN (managers)" inputmode="numeric" style="width:130px"><button class="btn primary">+ Add user</button></form>
    <div class="scroll"><table class="tbl"><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Station</th><th>PIN</th><th>Status</th><th></th></tr></thead><tbody>
    ${users.map((u) => `<tr class="${u.active ? '' : 'off'}" data-id="${u.id}"><td>${esc(u.full_name)}</td><td>${esc(u.username)}</td>
      <td>${u.id === state.user.id ? `<span class="pill">${ROLE_LABEL[u.role]}</span>` : `<select data-a="role">${roleOpts(u.role)}</select>`}</td>
      <td>${u.role === 'kitchen' ? `<select data-a="station">${stOpts(u.station_id)}</select>` : ''}</td><td>${u.has_pin ? 'set' : '—'}</td><td>${u.active ? 'Active' : 'Disabled'}</td>
      <td class="row"><button class="btn small" data-a="pw">Reset password</button><button class="btn small" data-a="pin">Set PIN</button>
        ${u.id !== state.user.id ? `<button class="btn small ${u.active ? 'danger' : ''}" data-a="toggle">${u.active ? 'Disable' : 'Enable'}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  $('#userForm').onsubmit = guard(async (e) => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target).entries()); if (!b.pin) delete b.pin; await api('POST', '/api/users', b); toast('User added'); RENDER.users(); });
  $$('tr[data-id]', v).forEach((tr) => {
    const id = tr.dataset.id, u = users.find((x) => x.id == id);
    $('[data-a=pw]', tr).onclick = guard(async () => {
      const r = await dlg({ title: `New password for ${u.username}`, fields: [{ name: 'p', label: 'New password', type: 'password' }], ok: 'Reset' });
      if (r && r.p) { await api('PUT', '/api/users/' + id, { password: r.p }); toast('Password reset'); }
    });
    $('[data-a=pin]', tr).onclick = guard(async () => {
      const r = await dlg({ title: `PIN for ${u.username}`, msg: 'Used to approve voids, refunds and discounts on other people\'s screens.', fields: [{ name: 'p', label: 'PIN (4 to 6 digits)', type: 'password' }], ok: 'Save PIN' });
      if (r && r.p) { await api('PUT', '/api/users/' + id, { pin: r.p }); toast('PIN saved'); RENDER.users(); }
    });
    const tg = $('[data-a=toggle]', tr); if (tg) tg.onclick = guard(async () => { await api('PUT', '/api/users/' + id, { active: !u.active }); RENDER.users(); });
    const rl = $('[data-a=role]', tr); if (rl) rl.onchange = guard(async () => { await api('PUT', '/api/users/' + id, { role: rl.value }); toast('Role changed'); RENDER.users(); });
    const sl = $('[data-a=station]', tr); if (sl) sl.onchange = guard(async () => { await api('PUT', '/api/users/' + id, { station_id: sl.value || null }); toast('Station saved'); });
  });
});

// ================= ZYNVERIX: online orders tray =================
const ONLINE_ROLES = ['admin', 'manager', 'cashier', 'waiter', 'delivery'];
function startOnlinePoll() {
  clearInterval(state.onlineTimer);
  const btn = $('#onlineBtn');
  if (!ONLINE_ROLES.includes(state.user.role) || !(hasF('qr_ordering') || hasF('online_ordering'))) { btn.classList.add('hidden'); return; }
  btn.classList.remove('hidden');
  let seen = null;
  const poll = async () => {
    try {
      const list = await api('GET', '/api/online/pending');
      state.pending = list;
      btn.textContent = `Online orders · ${list.length}`; btn.classList.toggle('hot', list.length > 0);
      const ids = list.map((o) => o.id);
      if (seen && ids.some((i) => !seen.includes(i))) { beep(); toast('New online order waiting for you to accept'); }
      seen = ids;
    } catch {}
  };
  poll(); state.onlineTimer = setInterval(poll, 8000);
  btn.onclick = guard(async () => {
    const list = await api('GET', '/api/online/pending');
    if (!list.length) return toast('No online orders waiting');
    await dlg({ title: `Online orders waiting · ${list.length}`, ok: 'Close',
      html: list.map((o) => `<div class="panel pend" data-id="${o.id}"><div class="row-between"><b>${o.channel === 'qr' ? `Table ${o.table_no} (QR)` : TYPE_LABEL[o.order_type]} · #${o.id}</b><b>${money(o.total)}</b></div>
        <div class="muted small">${o.created_at.slice(11, 16)} · ${esc(o.customer_name || '')} ${esc(o.customer_phone || '')}${o.customer_address ? ' · ' + esc(o.customer_address) : ''}</div>
        ${o.items.map((l) => `<div class="small">${l.qty} × ${esc(l.item_name)}${l.modifiers.length ? ' + ' + esc(l.modifiers.map((m) => m.name).join(', ')) : ''}${l.note ? ` <i>“${esc(l.note)}”</i>` : ''}</div>`).join('')}
        ${o.note ? `<div class="lnote">${esc(o.note)}</div>` : ''}
        <div class="row" style="margin-top:6px"><button type="button" class="btn small accent" data-ok-o="${o.id}">Accept &amp; send to kitchen</button><button type="button" class="btn small danger" data-rej="${o.id}">Reject</button></div></div>`).join(''),
      onRender(f) {
        $$('[data-ok-o]', f).forEach((b) => (b.onclick = guard(async () => { const r = await api('POST', `/api/online/${b.dataset.okO}/accept`); b.closest('.pend').innerHTML = `<b>Accepted</b> · order #${r.id}${r.token_no ? ' · token ' + r.token_no : ''}`; })));
        $$('[data-rej]', f).forEach((b) => (b.onclick = guard(async () => { await api('POST', `/api/online/${b.dataset.rej}/reject`, { reason: 'Not available right now' }); b.closest('.pend').innerHTML = '<b>Rejected</b> · the customer sees it on their tracking page'; })));
      } });
    const v = $('.view.active')?.id?.replace('view-', ''); if (v && RENDER[v] && v !== 'order') RENDER[v]();
  });
}

// ================= ZYNVERIX: rider app =================
RENDER.rider = guard(async () => {
  const jobs = await api('GET', '/api/rider/jobs');
  const v = $('#view-rider');
  const open = jobs.filter((j) => j.status === 'open'), done = jobs.filter((j) => j.status !== 'open');
  v.innerHTML = `<h2>My deliveries</h2>
    <div class="panel"><div class="row-between"><div><b>Share my location</b><div class="muted small">Customers and the restaurant see where you are while you deliver.</div></div>
      <button class="btn ${state.gpsWatch ? 'danger' : 'accent'}" id="gpsBtn">${state.gpsWatch ? 'Stop sharing' : 'Start sharing'}</button></div>
      <div class="muted small" id="gpsInfo">${state.gpsLast ? 'Last sent ' + state.gpsLast : ''}</div>
      ${window.isSecureContext ? '' : '<div class="banner bad small">Location needs a secure (https) address. Open the POS through its public https link on your phone.</div>'}</div>
    ${open.map((j) => `<div class="panel job" data-id="${j.id}"><div class="row-between"><b style="font-size:18px">Token ${j.token_no || j.id} · ${esc(j.customer_name || '')}</b><b>${money(j.total)}</b></div>
      <div>${esc(j.customer_address || '')}</div><div class="muted small">${j.items.map((i) => `${i.qty} × ${esc(i.item_name)}`).join(', ')}</div>
      <div class="row"><span class="pill ks-${j.kitchen_status}">${KS_LABEL[j.kitchen_status] || 'Not sent'}</span><span class="pill">${STATUS_LABEL[j.board_status] || j.board_status || ''}</span>
        ${j.payment_method ? '<span class="pill ok">Paid</span>' : `<span class="pill warn">Collect ${money(j.total)}</span>`}</div>
      <div class="cpactions">
        <a class="btn" href="tel:${esc(j.customer_phone || '')}">Call ${esc(j.customer_phone || '')}</a>
        <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(j.customer_lat ? j.customer_lat + ',' + j.customer_lng : j.customer_address || '')}">Directions</a>
        ${j.board_status !== 'out_for_delivery' && j.board_status !== 'delivered' ? '<button class="btn primary" data-s="picked_up">Picked up · on my way</button>' : ''}
        ${j.board_status === 'out_for_delivery' ? '<button class="btn accent" data-s="delivered">Delivered</button>' : ''}</div></div>`).join('') || '<div class="empty panel">No deliveries assigned to you right now.</div>'}
    ${done.length ? `<h3 class="mt">Done today</h3>${done.map((j) => `<div class="small">Token ${j.token_no || j.id} · ${esc(j.customer_name || '')} · ${money(j.total)}</div>`).join('')}` : ''}`;
  $('#gpsBtn').onclick = () => { if (state.gpsWatch) { navigator.geolocation.clearWatch(state.gpsWatch); state.gpsWatch = null; } else startGps(); RENDER.rider(); };
  $$('.job').forEach((c) => $$('[data-s]', c).forEach((b) => (b.onclick = guard(async () => {
    await api('POST', `/api/rider/jobs/${c.dataset.id}/status`, { status: b.dataset.s });
    if (b.dataset.s === 'picked_up' && !state.gpsWatch) startGps();
    toast(b.dataset.s === 'picked_up' ? 'On your way · the customer can now follow you' : 'Delivered'); RENDER.rider();
  }))));
});
function startGps() {
  if (!navigator.geolocation) return toast('This phone cannot share its location', true);
  let lastSent = 0;
  state.gpsWatch = navigator.geolocation.watchPosition((p) => {
    if (Date.now() - lastSent < 15000) return; lastSent = Date.now();
    api('POST', '/api/rider/location', { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy })
      .then(() => { state.gpsLast = new Date().toLocaleTimeString(); const i = $('#gpsInfo'); if (i) i.textContent = 'Last sent ' + state.gpsLast; }).catch(() => {});
  }, (e) => toast('Location: ' + e.message, true), { enableHighAccuracy: true, maximumAge: 10000 });
}

// ================= ZYNVERIX: owner live view =================
let liveTimer = null, liveMap = null, liveLayer = null;
RENDER.live = async () => { clearInterval(liveTimer); liveMap = null; await drawLive(); liveTimer = setInterval(() => { if ($('#view-live').classList.contains('active')) drawLive(); else clearInterval(liveTimer); }, 5000); };
const CH_LABEL = { pos: 'At the counter', qr: 'Table QR', online: 'Online' };
const FEED_LABEL = { order_created: 'New order', payment: 'Paid', online_order_placed: 'Online order placed', online_order_accepted: 'Online order accepted', refund: 'Refund',
  order_cancelled: 'Cancelled', rider_picked_up: 'Rider left', rider_delivered: 'Delivered', ticket_ready: 'Kitchen ready' };
const drawLive = guard(async () => {
  const d = await api('GET', '/api/live');
  const v = $('#view-live');
  const open = (t) => d.open.find((x) => x.order_type === t) || { n: 0, amount: 0 };
  const maxH = Math.max(1, ...d.today.hourly.map((h) => h.amount));
  if (!v.dataset.ready) {
    v.innerHTML = `<div class="row-between"><h2>Live view</h2><span class="muted" id="lvNow"></span></div><div id="lvTop"></div>
      <div class="grid2"><div class="panel"><h3>Kitchen right now</h3><div id="lvKitchen"></div></div><div class="panel"><h3>Sales by hour today</h3><div id="lvHours" class="bars"></div></div></div>
      <div class="grid2"><div class="panel"><h3>Riders</h3><div id="lvMap" class="lvmap"></div><div id="lvRiders"></div></div><div class="panel"><h3>What just happened</h3><div id="lvFeed" class="feed"></div></div></div>`;
    v.dataset.ready = 1;
  }
  $('#lvNow').textContent = 'Updated ' + d.now.slice(11, 19) + ' · every 5 seconds';
  $('#lvTop').innerHTML = `<div class="tiles">${tile('Sales today', money(d.today.sales), 'hl')}${tile('Paid orders', d.today.orders)}${tile('Average bill', money(d.today.avg))}
    ${tile('Online waiting', d.pending, d.pending ? 'yl' : '')}${tile('Tables busy', `${open('dine_in').n} / ${d.tables}`)}${tile('Takeaway open', open('takeaway').n)}${tile('Deliveries open', open('delivery').n)}
    ${tile('Kitchen avg ticket', d.avg_ticket_min ? d.avg_ticket_min + ' min' : '—')}${d.low_stock ? tile('Low stock items', d.low_stock, 'yl') : ''}</div>
    <div class="row">${d.today.by_channel.map((c) => `<span class="pill big">${CH_LABEL[c.channel] || c.channel}: ${c.n} · ${money(c.amount)}</span>`).join('')}</div>`;
  $('#lvKitchen').innerHTML = `<table class="tbl"><thead><tr><th>Station</th><th class="n">Waiting</th><th class="n">Cooking</th><th class="n">Ready</th><th class="n">Oldest</th></tr></thead><tbody>
    ${d.kitchen.map((k) => { const age = k.oldest ? mins(k.oldest, d.now) : 0; return `<tr class="${age >= (state.settings.kds_late_min || 15) ? 'low' : ''}"><td>${esc(k.kitchen)} · ${esc(k.name)}</td><td class="n">${k.waiting || 0}</td><td class="n">${k.cooking || 0}</td><td class="n">${k.ready || 0}</td><td class="n">${k.oldest ? age + ' min' : '—'}</td></tr>`; }).join('')}</tbody></table>`;
  $('#lvHours').innerHTML = d.today.hourly.map((h) => `<div class="bar"><span>${String(h.h).padStart(2, '0')}:00</span><div class="track"><div class="fill" style="width:${(h.amount / maxH) * 100}%"></div></div><b class="n">${money(h.amount)}</b></div>`).join('') || '<div class="empty">No sales yet today</div>';
  $('#lvFeed').innerHTML = d.feed.map((f) => `<div class="small"><span class="muted">${f.at.slice(11, 16)}</span> <b>${FEED_LABEL[f.action] || f.action}</b> #${f.entity_id || ''} <span class="muted">${esc(f.user_name || '')}</span></div>`).join('') || '<div class="muted">Nothing yet</div>';
  $('#lvRiders').innerHTML = d.riders.map((r) => `<div class="small"><b>${esc(r.full_name)}</b> · ${r.at ? 'seen ' + r.at.slice(11, 16) : 'no location yet'} · ${r.jobs.length ? r.jobs.map((j) => `token ${j.token_no || j.id} → ${esc(j.customer_name || '')} (${STATUS_LABEL[j.board_status] || j.board_status})`).join('; ') : 'free'}</div>`).join('') || '<div class="muted small">No riders. Add users with the Rider role.</div>';
  drawRiderMap($('#lvMap'), d.riders.filter((r) => r.lat));
});
// Map with Leaflet + OpenStreetMap (needs internet; otherwise the list above is shown alone)
function drawRiderMap(el, riders) {
  if (!el) return;
  if (window.DEMO || !riders.length) { el.style.display = riders.length && window.DEMO ? 'block' : 'none'; if (window.DEMO && riders.length) el.innerHTML = '<div class="muted small" style="padding:10px">The live map shows here in the installed app (it needs internet for map tiles).</div>'; return; }
  el.style.display = 'block';
  const go = () => {
    if (!liveMap || !document.body.contains(liveMap._container)) { liveMap = L.map(el).setView([riders[0].lat, riders[0].lng], 13); L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(liveMap); liveLayer = L.layerGroup().addTo(liveMap); }
    liveLayer.clearLayers(); riders.forEach((r) => L.marker([r.lat, r.lng]).bindTooltip(r.full_name, { permanent: true }).addTo(liveLayer));
  };
  if (window.L) return go();
  if (!document.getElementById('leafcss')) { const l = document.createElement('link'); l.id = 'leafcss'; l.rel = 'stylesheet'; l.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(l); }
  const sc = document.createElement('script'); sc.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; sc.onload = go; sc.onerror = () => { el.style.display = 'none'; }; document.head.appendChild(sc);
}

// ================= ZYNVERIX: warehouses & stages =================
async function whLocations() {
  const locs = await api('GET', '/api/locations');
  const canEdit = ['admin', 'manager'].includes(state.user.role);
  const col = (kind, title, help) => `<div class="panel loccol ${kind}"><div class="row-between"><h3>${title}</h3>${canEdit ? `<button class="btn small primary" data-add="${kind}">+ Add ${{ warehouse: 'warehouse', process: 'processing step', kitchen: 'kitchen store' }[kind]}</button>` : ''}</div>
    <p class="muted small">${help}</p>${locs.filter((l) => l.kind === kind).map((l) => `<div class="loc ${l.active ? '' : 'off'}" data-id="${l.id}">
      <div class="row-between"><b>${esc(l.name)}</b>${l.active ? '' : '<span class="pill">closed</span>'}</div>
      <div class="muted small">${l.materials} materials · ${money(l.value)}${l.incoming ? ` · <b>${l.incoming} arriving</b>` : ''}${l.note ? ' · ' + esc(l.note) : ''}</div>
      <div class="row">${l.active ? '<button class="btn small" data-a="open">Open checkpoint</button>' : ''}${canEdit ? `<button class="btn small ghost" data-a="edit">Rename</button><button class="btn small ghost" data-a="toggle">${l.active ? 'Close' : 'Reopen'}</button>` : ''}</div></div>`).join('') || '<div class="muted small">None yet</div>'}</div>`;
  $('#whBody').innerHTML = `<p class="muted">Step 1: add every place stock is kept or worked on. Step 2: draw how stock flows between them on the <b>Pipelines</b> tab. Step 3: staff record each step at their <b>Checkpoint</b>.</p>
    <div class="loccols">${col('warehouse', 'Warehouses', 'Where stock is bought into and stored: chicken warehouse, spice store, cold store, dry store…')}
    ${col('process', 'Processing steps', 'Where stock is worked on and changes: cutting, cleaning, marination, dough making…')}
    ${col('kitchen', 'Kitchen stores', 'The stock each kitchen cooks from. Recipes take ingredients out of these.')}</div>`;
  $$('[data-add]').forEach((b) => (b.onclick = guard(async () => {
    const kind = b.dataset.add;
    const r = await dlg({ title: `Add ${{ warehouse: 'warehouse', process: 'processing step', kitchen: 'kitchen store' }[kind]}`, ok: 'Add', fields: [{ name: 'name', label: 'Name', placeholder: { warehouse: 'e.g. Chicken warehouse', process: 'e.g. Cutting & cleaning', kitchen: 'e.g. Karahi kitchen store' }[kind] }, { name: 'note', label: 'Note (optional, e.g. address or who runs it)' }] });
    if (!r || !r.name) return;
    await api('POST', '/api/locations', { ...r, kind }); toast(`${r.name} added · now connect it on the Pipelines tab`); whLocations();
  })));
  $$('.loc').forEach((el) => {
    const l = locs.find((x) => x.id == el.dataset.id);
    const o = $('[data-a=open]', el); if (o) o.onclick = () => { state.whTab = 'check'; state.cpLoc = l.id; RENDER.warehouse(); };
    const e = $('[data-a=edit]', el); if (e) e.onclick = guard(async () => { const r = await dlg({ title: 'Rename', fields: [{ name: 'name', label: 'Name', value: l.name }, { name: 'note', label: 'Note', value: l.note || '' }], ok: 'Save' }); if (r) { await api('PUT', '/api/locations/' + l.id, r); whLocations(); } });
    const t = $('[data-a=toggle]', el); if (t) t.onclick = guard(async () => { await api('PUT', '/api/locations/' + l.id, { active: !l.active }); whLocations(); });
  });
}

// ================= ZYNVERIX: payment (with card / digital tax rate) =================
async function payFlow(o) {
  let method = 'cash', tot = o.total, ver = o.version;
  const r = await dlg({
    title: `Payment · order #${o.id}`, ok: 'Confirm payment',
    html: `<div class="row-between"><span>Total to pay</span><b style="font-size:22px" id="payTotal">${money(o.total)}</b></div><div class="muted small" id="payTax"></div>
      <input type="hidden" name="method" value="cash">
      <div class="paybtns">${['cash', 'card', 'online', 'split'].map((m) => `<button type="button" data-m="${m}" class="${m === 'cash' ? 'active' : ''}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div>
      <div data-for="cash" class="notes-head"><span>Tap the notes the customer gives</span><span><button type="button" class="linkbtn" id="nExact">Exact amount</button> · <button type="button" class="linkbtn" id="nClear">Clear</button></span></div>
      <div data-for="cash" class="notes">${[10, 20, 50, 100, 500, 1000, 5000].map((v) => `<button type="button" class="note n${v}" data-note="${v}"><small>Rs</small>${fmt(v)}<i hidden></i></button>`).join('')}</div>
      <label data-for="cash">Cash received<input name="cash_received" type="number" min="0" step="1" placeholder="Tap notes or type"></label>
      <div data-for="cash" class="chgbox" id="chgBox"><span id="chgLbl">Change to give back</span><b class="change" id="chg">—</b></div>
      <label data-for="split" class="hidden">Cash part (the rest goes on card)<input name="paid_cash" type="number" min="0" step="1"></label>
      <div data-for="split" class="row-between hidden"><span class="muted">On card</span><b id="cardPart">—</b></div>
      <label data-for="card online" class="hidden">Slip / transaction number (optional)<input name="reference"></label>`,
    onRender(f) {
      let given = {}; // notes tapped: { 5000: 1, 100: 2 }
      const showNotes = () => $$('[data-note]', f).forEach((b) => { const n = given[b.dataset.note] || 0, i = $('i', b); i.hidden = !n; i.textContent = '×' + n; b.classList.toggle('on', !!n); });
      $$('[data-note]', f).forEach((b) => (b.onclick = () => { given[b.dataset.note] = (given[b.dataset.note] || 0) + 1;
        f.cash_received.value = Object.entries(given).reduce((a, [v, n]) => a + v * n, 0); showNotes(); upd(); }));
      $('#nExact', f).onclick = () => { given = {}; f.cash_received.value = Math.ceil(tot); showNotes(); upd(); };
      $('#nClear', f).onclick = () => { given = {}; f.cash_received.value = ''; showNotes(); upd(); f.cash_received.focus(); };
      const quick = () => {};
      const upd = () => {
        $$('[data-for]', f).forEach((el) => el.classList.toggle('hidden', !el.dataset.for.split(' ').includes(method)));
        $('#payTotal', f).textContent = money(tot);
        const rec = Number(f.cash_received.value);
        const has = f.cash_received.value !== '', short = has && rec < tot;
        $('#chgLbl', f).textContent = short ? 'Still to collect' : 'Change to give back';
        $('#chg', f).textContent = has ? money(Math.abs(rec - tot)) : '—';
        $('#chgBox', f).className = 'chgbox' + (short ? ' short' : has ? ' ok' : '');
        $('#cardPart', f).textContent = money(Math.max(0, tot - (Number(f.paid_cash.value) || 0)));
      };
      $$('.paybtns button', f).forEach((b) => (b.onclick = guard(async () => {
        method = b.dataset.m; f.method.value = method; $$('.paybtns button', f).forEach((x) => x.classList.toggle('active', x === b));
        const q = await api('GET', `/api/orders/${o.id}/quote?method=${method}`);
        tot = q.total; $('#payTax', f).textContent = q.total !== o.total ? `Tax ${q.tax_rate}% for ${method} payment` : ''; quick(); upd();
      })));
      f.cash_received.oninput = () => { given = {}; showNotes(); upd(); }; f.paid_cash.oninput = upd; quick(); upd();
      setTimeout(() => f.cash_received.focus(), 0);
    },
  });
  if (!r) return null;
  let paid;
  try { paid = await api('POST', `/api/orders/${o.id}/pay`, { method: r.method, cash_received: r.cash_received, paid_cash: r.paid_cash, reference: r.reference, version: ver }); }
  catch (e) { if (e.code === 'STALE') { toast(e.message, true); return null; } throw e; }
  toast(`Order #${paid.id} paid` + (paid.change_given ? ` · give back ${money(paid.change_given)}` : ''));
  if (paid.pra_status === 'pending') setTimeout(async () => { try { const x = await api('GET', '/api/orders/' + paid.id); if (state.rcpt && state.rcpt.id === x.id && $('#rcptModal:not(.hidden)')) printReceipt(x); } catch {} }, 4000);
  printReceipt(paid);
  return paid;
}
// QR as inline SVG (vendor/qrcode.js works offline)
function qrSvg(text, cell = 3) { try { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag(cell, 2); } catch { return ''; } }
function praBlock(o) {
  if (!o.pra_status) return '';
  if (o.pra_invoice_no) return `<hr><div class="c"><b>PRA Invoice #</b><br>${esc(o.pra_invoice_no)}</div><div class="c rqr">${qrSvg('https://reg.pra.punjab.gov.pk/IMSFiscalReport/SearchPOSInvoice_Report.aspx?PRAInvNo=' + o.pra_invoice_no, 2)}</div><div class="c small">Verify this invoice with PRA by scanning</div>`;
  return `<hr><div class="c">PRA invoice: ${o.pra_status === 'failed' ? 'not sent (will retry)' : 'sending…'}</div>`;
}

// ================= ZYNVERIX: settings & license =================
RENDER.settings = guard(async () => {
  const [s, lic] = await Promise.all([api('GET', '/api/settings'), api('GET', '/api/license')]);
  state.settings = s; state.license = lic;
  const tab = state.setTab || 'general', v = $('#view-settings');
  const TABS = [['general', 'Restaurant'], ['brand', 'Name, logo & colours'], ['tax', 'Taxes & PRA'], ['controls', 'Controls'], ['license', 'License & plan']];
  const f = (k, l, t = 'text', extra = '') => `<label>${l}<input name="${k}" type="${t}" value="${esc(s[k] ?? '')}" ${t === 'number' ? 'min="0" step="any"' : ''} ${extra}></label>`;
  const sel = (k, l, opts) => `<label>${l}<select name="${k}">${opts.map(([v2, t]) => `<option value="${v2}" ${String(s[k]) === String(v2) ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  v.innerHTML = `<div class="row-between"><h2>Settings</h2><div class="tabs">${TABS.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'active' : ''}">${l}</button>`).join('')}</div></div><div id="setBody"></div>`;
  $$('[data-t]', v).forEach((b) => (b.onclick = () => { state.setTab = b.dataset.t; RENDER.settings(); }));
  const body = $('#setBody');
  const form = (inner, note = '') => `<form class="settings-form" id="sf">${inner}<button class="btn primary">Save</button></form>${note}`;
  const bindForm = () => { const sf = $('#sf'); if (sf) sf.onsubmit = guard(async (e) => { e.preventDefault(); const b = Object.fromEntries(new FormData(sf).entries());
    $$('input[type=checkbox]', sf).forEach((c) => (b[c.name] = c.checked ? '1' : '0'));
    state.settings = await api('PUT', '/api/settings', b); $('#brandName').textContent = state.settings.restaurant_name; $('#brandSub').textContent = state.settings.address || ''; applyBranding(state.settings); toast('Saved'); RENDER.settings(); }); };
  if (tab === 'general') {
    body.innerHTML = `<div class="panel row"><img src="${esc(s.logo || 'zynverix.svg')}" alt="" style="width:72px;height:72px;object-fit:contain;border-radius:12px;background:#fff;border:1px solid var(--line)">
      <div><b>Your logo</b><div class="muted small">Shown on the screens, receipts, the online menu and reports. PNG or JPG under 300 KB.</div>
      <div class="row"><input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp">${s.logo ? '<button class="btn small ghost" id="logoDel">Remove</button>' : ''}</div></div></div>
      ${form(`${f('restaurant_name', 'Restaurant name')}${f('address', 'Address')}${f('phone', 'Phone')}${f('table_count', 'Number of tables', 'number')}${f('currency', 'Currency')}
        ${f('receipt_footer', 'Receipt footer')}${f('code_prefix', 'Menu code prefix (e.g. SR → SR-0001)', 'text', 'maxlength="5"')}`)}`;
    $('#logoFile').onchange = guard(async (e) => {
      const file = e.target.files[0]; if (!file) return;
      if (file.size > 300000) throw new Error('That picture is over 300 KB. Use a smaller one.');
      const data = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
      await api('PUT', '/api/settings', { logo: data }); $('#brandLogo').src = data; toast('Logo saved'); RENDER.settings();
    });
    const d = $('#logoDel'); if (d) d.onclick = guard(async () => { await api('PUT', '/api/settings', { logo: '' }); $('#brandLogo').src = 'zynverix.svg'; RENDER.settings(); });
  }
  if (tab === 'brand') {
    let logo = s.logo || '', theme = themeFromSettings(s), preset = s.theme_preset || 'custom';
    body.innerHTML = `<div class="panel wz-brand">
      <div><label class="lbl" style="display:flex;flex-direction:column;gap:6px">Restaurant name<input id="bName" value="${esc(s.restaurant_name)}" maxlength="60" placeholder="e.g. Lahori Grill"></label>
        <label class="lbl" style="display:flex;flex-direction:column;gap:6px;margin-top:10px">Line under the name (optional)<input id="bSub" value="${esc(s.address || '')}" maxlength="80" placeholder="e.g. DHA Phase 5, Lahore"></label>
        <div class="lbl" style="margin-top:14px">Logo</div>
        <div class="wz-logo"><img id="bLogo" src="${esc(logo || 'zynverix.svg')}" alt=""><div><label class="btn small" style="display:inline-block">Upload logo<input type="file" id="bLogoFile" accept="image/*" hidden></label>
          <button type="button" class="btn small ghost" id="bLogoClear">Remove</button><div class="muted small">Shown on screens, receipts and the online menu.</div></div></div>
        <div class="lbl" style="margin-top:14px">Colour scheme</div><div class="presets" id="bPresets"></div>
        <div class="colors"><label>Main colour<input type="color" data-c="primary"></label><label>Side menu<input type="color" data-c="sidebar"></label>
          <label>Highlight<input type="color" data-c="highlight"></label><label>Accent<input type="color" data-c="accent"></label></div>
        <div class="row" style="margin-top:12px"><button class="btn" id="bFromLogo">Take colours from my logo</button><button class="btn primary" id="bSave">Save</button></div></div>
      <div class="wz-preview" id="bPreview"></div></div>`;
    const draw = () => { $('#bPresets').innerHTML = PRESETS.map((p) => `<button type="button" class="preset ${p.id === preset ? 'on' : ''}" data-p="${p.id}"><span style="background:${p.sidebar}"></span><span style="background:${p.primary}"></span><span style="background:${p.highlight}"></span><span style="background:${p.accent}"></span><small>${esc(p.name)}</small></button>`).join('');
      $$('[data-p]', body).forEach((b) => (b.onclick = () => { const p = PRESETS.find((x) => x.id === b.dataset.p); preset = p.id; theme = { primary: p.primary, sidebar: p.sidebar, highlight: p.highlight, accent: p.accent }; draw(); }));
      $$('[data-c]', body).forEach((i) => { i.value = theme[i.dataset.c]; });
      brandPreview($('#bPreview'), $('#bName').value.trim() || s.restaurant_name, logo, theme); applyTheme(theme); };
    $('#bName').oninput = () => brandPreview($('#bPreview'), $('#bName').value.trim() || 'Your restaurant', logo, theme);
    $$('[data-c]', body).forEach((i) => (i.oninput = () => { theme[i.dataset.c] = i.value; preset = 'custom'; draw(); }));
    $('#bLogoFile').onchange = guard(async (e) => { const file = e.target.files[0]; if (!file) return; logo = await readLogo(file); $('#bLogo').src = logo; draw(); });
    $('#bLogoClear').onclick = () => { logo = ''; $('#bLogo').src = 'zynverix.svg'; draw(); };
    $('#bFromLogo').onclick = guard(async () => { if (!logo) throw new Error('Upload your logo first'); const t = await logoColours(logo); if (!t) throw new Error('No clear colour found in the logo'); theme = t; preset = 'logo'; draw(); });
    $('#bSave').onclick = guard(async () => {
      const name = $('#bName').value.trim(); if (!name) throw new Error('Enter your restaurant name');
      state.settings = await api('PUT', '/api/settings', { restaurant_name: name, address: $('#bSub').value.trim(), logo, theme_preset: preset, theme_primary: theme.primary, theme_sidebar: theme.sidebar, theme_highlight: theme.highlight, theme_accent: theme.accent, branding_set: '1' });
      $('#brandLogo').src = state.settings.logo || 'zynverix.svg'; $('#brandName').textContent = state.settings.restaurant_name; $('#brandSub').textContent = state.settings.address || ''; applyBranding(state.settings); toast('Your look is saved');
    });
    draw();
  }
  if (tab === 'tax') {
    const q = hasF('pra') ? await api('GET', '/api/pra/queue') : null;
    body.innerHTML = `${form(`${f('tax_percent', 'Sales tax % (cash)', 'number')}${f('tax_percent_card', 'Sales tax % for card / digital payment (leave empty if the same)', 'number')}
      ${f('delivery_charges', 'Delivery charges', 'number')}
      <div class="span"><b>PRA e-IMS (Punjab Revenue Authority)</b><p class="muted small">Every paid bill is sent to PRA and the PRA invoice number and QR code print on the receipt. Refunds go as credit notes. Bills are queued and retried if PRA cannot be reached, so the counter never waits.</p></div>
      <label class="chk"><input type="checkbox" name="pra_enabled" ${String(s.pra_enabled) === '1' ? 'checked' : ''} ${hasF('pra') ? '' : 'disabled'}> Send invoices to PRA</label>
      ${sel('pra_mode', 'How to connect', [['device', 'PRA fiscal device on this PC (localhost:8524)'], ['cloud', 'PRA cloud API (POS ID + token)'], ['simulate', 'Test mode (fake numbers, nothing sent)']])}
      ${sel('pra_env', 'Cloud environment', [['sandbox', 'Sandbox (testing)'], ['production', 'Production (live)']])}
      ${f('pra_pos_id', 'PRA POS ID', 'text', 'inputmode="numeric"')}${f('pra_token', 'PRA token (cloud API)', 'password')}${f('pra_pct_code', 'PCT code for your service (from PRA)')}`,
      `<p class="muted small">For the cloud API, PRA must whitelist this computer's internet IP address (email eims@pra.punjab.gov.pk with your PNTN, POS ID and IP). Check every value with PRA before going live.</p>`)}
      ${q ? `<h3 class="mt">PRA queue</h3><div class="row">${q.counts.map((c) => `<span class="pill ${c.status === 'sent' ? 'ok' : c.status === 'failed' ? 'bad' : 'warn'}">${c.status}: ${c.n}</span>`).join('')}</div>
        <div class="scroll"><table class="tbl"><thead><tr><th>Bill</th><th>Type</th><th>Status</th><th>PRA invoice #</th><th class="n">Tries</th><th>Last error</th><th></th></tr></thead><tbody>
        ${q.rows.map((r) => `<tr class="${r.status === 'failed' ? 'low' : ''}"><td>${esc(r.usin)}</td><td>${r.invoice_type === 3 ? 'Credit note' : 'Sale'}</td><td>${r.status}</td><td>${esc(r.pra_invoice_no || '')}</td><td class="n">${r.attempts}</td><td class="small">${esc(r.last_error || '')}</td>
          <td>${r.status !== 'sent' ? `<button class="btn small" data-retry="${r.id}">Retry now</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">Nothing sent yet</td></tr>'}</tbody></table></div>` : '<p class="muted">PRA integration is included from the Starter plan up.</p>'}`;
    $$('[data-retry]').forEach((b) => (b.onclick = guard(async () => { await api('POST', `/api/pra/${b.dataset.retry}/retry`); toast('Will retry within a few seconds'); RENDER.settings(); })));
  }
  if (tab === 'online') {
    const qr = hasF('qr_ordering') ? await api('GET', '/api/tables/qr') : null;
    body.innerHTML = `${form(`<label class="chk"><input type="checkbox" name="qr_ordering_on" ${String(s.qr_ordering_on) === '1' ? 'checked' : ''} ${hasF('qr_ordering') ? '' : 'disabled'}> Guests can order from the QR code on their table</label>
      <label class="chk"><input type="checkbox" name="online_ordering_on" ${String(s.online_ordering_on) === '1' ? 'checked' : ''} ${hasF('online_ordering') ? '' : 'disabled'}> Customers can order takeaway &amp; delivery online</label>
      ${f('public_url', 'Public address of this POS (https://…)', 'url', 'placeholder="https://orders.yourrestaurant.com"')}`,
      `<div class="panel mt small"><b>How customers reach this POS.</b> Table QR codes work on your restaurant WiFi. For customers on mobile data (online orders, tracking links, rider GPS) this computer needs a public https address. The free way is Cloudflare Tunnel: see <i>PUBLIC-ACCESS.md</i> in the Zynverix folder. Paste the address it gives you above.</div>`)}
      ${qr ? `<div class="row-between mt"><h3>Table QR codes</h3><button class="btn" id="qrPrint">Print all table QR codes</button></div>
        <div class="qrgrid" id="qrGrid">${qr.tables.map((t) => `<div class="qrcard"><b>Table ${t.table_no}</b>${qrSvg((qr.public_url || location.origin) + t.path, 3)}<div class="muted small">Scan to see the menu and order</div><a class="small noprint" target="_blank" rel="noopener" href="${esc(window.DEMO ? t.path.replace('/order', 'order.html') : t.path)}">Open</a></div>`).join('')}</div>
        ${hasF('online_ordering') ? `<h3 class="mt">Online ordering link</h3><div class="row"><div class="qrcard">${qrSvg((qr.public_url || location.origin) + qr.online_path, 3)}</div><div><code>${esc((qr.public_url || location.origin) + qr.online_path)}</code><a class="small" target="_blank" rel="noopener" href="${window.DEMO ? 'order.html' : esc(qr.online_path)}">Open</a><p class="muted small">Put this on Facebook, Instagram, Google and your flyers.</p></div></div>` : ''}` : ''}`;
    const qp = $('#qrPrint'); if (qp) qp.onclick = () => { $('#receipt').innerHTML = ''; state.rcpt = { _kot: true }; doPrint('p-qr'); };
  }
  if (tab === 'controls') body.innerHTML = form(`${f('cashier_discount_pct', 'Discount a cashier can give without approval (%)', 'number')}${f('kds_late_min', 'Kitchen ticket is late after (minutes)', 'number')}`);
  if (tab === 'license') {
    const L = lic, feats = { pos: 'Billing & tables', kds: 'Kitchen screens', takeaway_delivery: 'Takeaway & delivery', qr_ordering: 'Table QR ordering', online_ordering: 'Online ordering', tracking: 'Customer tracking',
      riders: 'Rider GPS', live_dashboard: 'Live view', inventory: 'Warehouses, pipelines, recipes', staff: 'Staff & salaries', expenses: 'Expenses', cash: 'Cash & card closing', monthly_report: 'Monthly audit report', audit: 'Audit log', pra: 'PRA e-IMS' };
    const acct = esc(L.renew_url || ((L.portal_url || 'https://pos.zynverix.com').replace(/\/$/, '') + '/account.html'));
    const life = L.kind === 'lifetime', running = ['active', 'grace'].includes(L.status) && !life && L.days_left != null;
    const pct = running ? Math.max(0, Math.min(100, Math.round((L.days_left / 30) * 100))) : 0;
    const pill = L.status === 'trial' ? ['ok', 'Free trial'] : L.status === 'active' ? ['ok', life ? 'Lifetime' : 'Active'] : L.status === 'grace' ? ['bad', 'Ended · grace days'] : L.status === 'revoked' ? ['bad', 'Cancelled / moved'] : L.status === 'expired' ? ['bad', 'Ended'] : ['bad', 'No license'];
    body.innerHTML = `<div class="grid2"><div class="panel"><h3>${esc(L.plan_name || 'No license')}${L.kind && L.status !== 'trial' ? ` <span class="muted small">· ${life ? 'one-time (lifetime) key' : 'monthly key'}</span>` : ''}</h3>
        <div class="row"><span class="pill ${pill[0]}">${pill[1]}</span>${life ? '<span class="muted">Never ends</span>' : L.expires_at ? `<span class="muted">${L.status === 'trial' ? 'Trial ends' : 'Ends'} ${L.expires_at.slice(0, 10)}</span>` : ''}</div>
        ${running || L.status === 'trial' ? `<div class="countdown"><b>${Math.max(0, L.days_left)}</b><span>day${L.days_left === 1 ? '' : 's'} left</span></div><div class="lmeter"><span style="width:${L.status === 'trial' ? Math.round((L.days_left / 14) * 100) : pct}%"></span></div>` : ''}
        ${L.code ? `<p class="small">Key <b style="font-family:ui-monospace,Consolas,monospace">${esc(L.code)}</b>${L.restaurant ? ` · ${esc(L.restaurant)}` : ''}${L.email ? ` · ${esc(L.email)}` : ''}</p>` : L.restaurant ? `<p class="small">Licensed to <b>${esc(L.restaurant)}</b> · ${esc(L.email || '')}</p>` : ''}
        <p class="small">Limits: ${['users', 'tables', 'stations', 'locations'].map((k) => `${k} ${L.limits[k] || 'unlimited'}`).join(' · ')}</p>
        ${L.checked_at ? `<p class="muted small">Last checked with Zynverix ${L.checked_at.slice(0, 16).replace('T', ' ')}</p>` : ''}
        <div class="row">${life ? '' : `<a class="btn primary" target="_blank" rel="noopener" href="${acct}">${L.status === 'trial' || !L.kind ? 'Buy a key' : "Buy next month's key"}</a>`}${L.lid ? '<button class="btn" id="licRefresh">Check with Zynverix now</button>' : ''}</div></div>
      <div class="panel"><h3>Enter a license key</h3><p class="muted small">Buy a key from Zynverix (monthly, or one-time for lifetime) and type it here. Each key works on one PC. A monthly key runs for 30 days from the moment you enter it; after that, buy and enter next month's key.</p>
        <input id="licKey" placeholder="ZYN-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false" style="width:100%;font:700 18px ui-monospace,Consolas,monospace;letter-spacing:.06em;text-transform:uppercase">
        <button class="btn primary mt" id="licSave">Activate key</button><p class="muted small">This PC needs internet for a moment to activate a key. After that it works offline.</p></div></div>
      <div class="panel"><h3>What your plan includes</h3><div class="featgrid">${Object.entries(feats).map(([k, l]) => `<div class="${L.features.includes(k) ? 'yes' : 'no'}">${L.features.includes(k) ? '✓' : '—'} ${l}</div>`).join('')}</div></div>`;
    $('#licSave').onclick = guard(async () => { const k = $('#licKey').value.trim(); if (!k) return toast('Type your key first', true);
      if (/^ZYN1\./.test(k)) state.license = await api('POST', '/api/license', { key: k }); // older signed keys
      else { if (window.DEMO) return toast('The demo cannot activate keys. Install Zynverix POS on your PC.', true); state.license = await api('POST', '/api/license/activate', { code: k }); }
      toast(state.license.kind === 'lifetime' ? 'Lifetime key activated' : `Key activated · ${state.license.days_left} days`); await boot(); state.setTab = 'license'; show('settings'); });
    const rf = $('#licRefresh'); if (rf) rf.onclick = guard(async () => { if (window.DEMO) return toast('The demo cannot reach the Zynverix portal', true); state.license = await api('POST', '/api/license/refresh'); toast('Checked with Zynverix'); RENDER.settings(); });
  }
  bindForm();
});

window.addEventListener('beforeunload', (e) => { if (state.order?.dirty) { e.preventDefault(); e.returnValue = ''; } });
boot();
