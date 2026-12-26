// Zynverix POS — restaurant server (Node.js 22.13+, built-in SQLite). Runs on the restaurant's own PC.
process.removeAllListeners('warning');
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApi } = require('./core/api');

const PORT = process.env.PORT || 4000; // 3000 and 8524 are often used by PRA / KPRA fiscal utilities
const license = require('./license');
const PUBLIC_KEY = fs.readFileSync(path.join(__dirname, 'license-public.pem'), 'utf8');
const PORTAL_URL = process.env.ZYNVERIX_PORTAL || 'https://pos.zynverix.com';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'pos.db');

// Automatic backup: one file per day, refreshed every hour (keeps the last 30 days)
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
function backup() {
  try {
    if (!fs.existsSync(DB_FILE)) return;
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const d = new Date(); const name = `pos-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.db`;
    const target = path.join(BACKUP_DIR, name);
    const tmp = target + '.tmp';
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`); // refreshed every hour, one file per day
    fs.renameSync(tmp, target);
    fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.db')).sort().slice(0, -30).forEach((f) => fs.unlinkSync(path.join(BACKUP_DIR, f)));
  } catch (e) { console.error('Backup failed:', e.message); }
}

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL;');

const api = createApi(db, {
  hashPassword(pw) {
    const salt = crypto.randomBytes(16).toString('hex');
    return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
  },
  verifyPassword(pw, stored) {
    const [salt, hash] = String(stored).split(':');
    if (!salt || !hash) return false;
    return crypto.timingSafeEqual(crypto.scryptSync(pw, salt, 64), Buffer.from(hash, 'hex'));
  },
  newToken: () => crypto.randomBytes(32).toString('hex'),
  hmac: (key, msg) => crypto.createHmac('sha256', key).update(msg).digest('hex'),
  verifyLicense: (key) => license.verify(key, PUBLIC_KEY),
  portalUrl: PORTAL_URL,
});

backup();
setInterval(backup, 60 * 60 * 1000);

// This PC's own id lives in a file next to the data, so it never moves with a restaurant brought back from a backup
// (a license stays on the PC it was issued for). Sign-in details for the restaurant just brought back are applied here too.
const PC_FILE = path.join(DATA_DIR, 'pc-id.txt'), AFTER_FILE = path.join(DATA_DIR, 'after-restart.json');
const putSetting = (k, v) => db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
{
  let pc = ''; try { pc = fs.readFileSync(PC_FILE, 'utf8').trim(); } catch {}
  if (!pc) { pc = api.license.installId(); fs.writeFileSync(PC_FILE, pc); }
  putSetting('install_id', pc);
  try { const a = JSON.parse(fs.readFileSync(AFTER_FILE, 'utf8')); for (const k of ['account_token', 'owner_email']) if (a[k]) putSetting(k, a[k]); } catch {}
  try { fs.unlinkSync(AFTER_FILE); } catch {}
}

// Kitchen printer worker: sends queued kitchen tickets to network thermal printers (raw ESC/POS on port 9100)
const net = require('net');
function sendToPrinter(printer, text) {
  return new Promise((resolve, reject) => {
    const [host, port] = printer.split(':');
    const sock = net.createConnection({ host, port: Number(port) || 9100, timeout: 4000 });
    const ESC = '\x1b', GS = '\x1d';
    const data = Buffer.concat([Buffer.from(ESC + '@'), Buffer.from(ESC + '!' + '\x10'), Buffer.from(text.split('\n')[0] + '\n'),
      Buffer.from(ESC + '!' + '\x00'), Buffer.from(text.split('\n').slice(1).join('\n') + '\n\n\n\n', 'latin1'), Buffer.from(GS + 'V' + '\x41' + '\x03')]);
    sock.on('connect', () => sock.end(data, () => resolve()));
    sock.on('timeout', () => { sock.destroy(); reject(new Error('printer did not answer')); });
    sock.on('error', reject);
  });
}
let printing = false;
setInterval(async () => {
  if (printing) return; printing = true;
  try {
    for (const job of api.printQueue.pending()) {
      try { await sendToPrinter(job.printer, job.text); api.printQueue.mark(job.id, 'sent'); }
      catch (e) { api.printQueue.mark(job.id, job.attempts + 1 >= 3 ? 'failed' : 'retry', e.message); }
    }
  } catch (e) { console.error('print worker:', e.message); }
  printing = false;
}, 2000);

// License renewal: when the PC is online, ask the Zynverix portal for the latest key (renewed, upgraded or cancelled)
async function refreshLicense() {
  const st = api.license.state();
  if (!st.lid) return { status: st.status, note: 'no license key to check' };
  const res = await fetch(`${PORTAL_URL}/api/licenses/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lid: st.lid, device_id: api.license.installId(), restaurant: api.license.restaurantName() }), signal: AbortSignal.timeout(8000) });
  const d = await res.json();
  if (!res.ok) throw new Error(d.error || 'portal error');
  api.license.checked();
  if (d.revoked) api.license.revoked(true);
  else if (d.key && d.key !== undefined) { try { api.license.set(d.key); } catch (e) { throw new Error('portal sent an invalid key: ' + e.message); } }
  return api.license.state();
}
setInterval(() => refreshLicense().catch(() => {}), 6 * 60 * 60 * 1000);
setTimeout(() => refreshLicense().catch(() => {}), 15000);

// PRA worker: sends paid bills and refunds to PRA (fiscal device or cloud API) in the background, with retries
let praBusy = false;
setInterval(async () => {
  if (praBusy) return; praBusy = true;
  try {
    for (const j of api.pra.jobs()) {
      try {
        const res = await fetch(j.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(j.token ? { Authorization: 'Bearer ' + j.token } : {}) },
          body: JSON.stringify(j.payload), signal: AbortSignal.timeout(10000) });
        const d = await res.json().catch(() => ({}));
        if (res.ok && String(d.Code) === '100' && d.InvoiceNumber) api.pra.result(j.id, true, String(d.InvoiceNumber), null, d);
        else api.pra.result(j.id, false, null, d.Response || d.Errors || ('HTTP ' + res.status), d);
      } catch (e) { api.pra.result(j.id, false, null, e.message, null); }
    }
  } catch (e) { console.error('PRA worker:', e.message); }
  praBusy = false;
}, 5000);

const app = express();
app.use(express.json({ limit: '1mb' }));
app.post('/api/license/refresh', async (req, res) => {
  try {
    const h = req.headers.authorization || '';
    const me = api.handle('GET', '/api/me', null, null, h.startsWith('Bearer ') ? h.slice(7) : null);
    if (me.role !== 'admin') return res.status(403).json({ error: 'Only the owner can do this' });
    res.json(await refreshLicense());
  } catch (e) { res.status(e.status || 502).json({ error: e.status ? e.message : 'Could not reach the Zynverix portal: ' + e.message, code: e.code }); }
});
// a license key the owner typed (ZYN-XXXX-XXXX-XXXX) is exchanged with the portal for the signed license, tied to this PC
const KEY_RE = /^\s*ZYN-?[A-Z0-9]{4}-?[A-Z0-9]{4}-?[A-Z0-9]{4}\s*$/i;
async function exchangeKey(code, accountToken = api.license.accountToken()) {
  if (!KEY_RE.test(String(code || ''))) { const e = new Error('Type the key exactly as it shows in your Zynverix account, like ZYN-ABCD-EFGH-JKLM'); e.status = 400; throw e; }
  let r;
  try { r = await fetch(`${PORTAL_URL}/api/licenses/activate`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: String(code).trim(), device_id: api.license.installId(), device_name: `${require('os').hostname()} (Zynverix POS)`, account_token: accountToken || undefined }), signal: AbortSignal.timeout(12000) }); }
  catch { const e = new Error('This PC needs internet once to activate a key. Connect to the internet and try again.'); e.status = 503; throw e; }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || 'The key could not be activated'); e.status = r.status === 404 || r.status === 409 || r.status === 403 ? r.status : 400; throw e; }
  return d;
}
app.post('/api/license/activate', async (req, res) => {
  try {
    const h = req.headers.authorization || '', token = h.startsWith('Bearer ') ? h.slice(7) : null;
    const me = api.handle('GET', '/api/me', null, null, token);
    if (me.role !== 'admin') return res.status(403).json({ error: 'Only the owner can do this' });
    const d = await exchangeKey(req.body?.code);
    res.json(api.handle('POST', '/api/license', null, { key: d.key }, token));
  } catch (e) { res.status(e.status || 500).json({ error: e.message, code: e.code }); }
});
app.post('/api/public/license/activate', async (req, res) => { // only on the setup screen
  if (!setupOpen()) return res.status(409).json({ error: 'This POS is already set up' });
  try { const d = await exchangeKey(req.body?.code, req.body?.account_token); res.json({ license_key: d.key, kind: d.kind, plan: d.plan, expires_at: d.expires_at }); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
// ---- forgot owner password ----
// Zynverix confirms the owner (account sign-in, or a code for the account's mobile) and hands back a pass signed with the
// license key for this PC only; with it the owner may set a new password for 15 minutes. Orders and data are untouched.
const resetOk = new Map(); // reset code -> expiry (ms)
const portalCall = async (path, body) => {
  let r; try { r = await fetch(`${PORTAL_URL}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(12000) } : { signal: AbortSignal.timeout(12000) }); }
  catch { const e = new Error('This PC needs internet to reset the password. Connect to the internet and try again.'); e.status = 503; throw e; }
  const d = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(d.error || 'Zynverix could not be reached'); e.status = r.status === 404 ? 404 : 400; throw e; } return d;
};
const acceptPass = (c, pass) => {
  const p = license.verify(pass, PUBLIC_KEY); // throws if not signed by Zynverix
  if (p.purpose !== 'owner_reset' || p.device_id !== api.license.installId() || p.rid !== c || Date.parse(p.exp) < Date.now()) throw Object.assign(new Error('This reset is not for this PC'), { status: 400 });
  resetOk.set(c, Date.parse(p.exp));
};
const send = (res, fn) => fn().then((d) => res.json(d)).catch((e) => res.status(e.status || 500).json({ error: e.message }));
app.post('/api/public/owner-reset/start', (req, res) => send(res, () => portalCall('/api/reset/start', { device_id: api.license.installId(), device: `${require('os').hostname()} (Zynverix POS)` })));
app.post('/api/public/owner-reset/otp', (req, res) => send(res, () => portalCall('/api/reset/otp', { c: String(req.body?.c || '') })));
app.post('/api/public/owner-reset/verify', (req, res) => send(res, async () => { const c = String(req.body?.c || ''); const d = await portalCall('/api/reset/verify', { c, otp: req.body?.otp }); acceptPass(c, d.pass); return { status: 'approved', owners: api.owner.list() }; }));
app.get('/api/public/owner-reset/poll', (req, res) => send(res, async () => { const c = String(req.query.c || '');
  const d = await portalCall('/api/reset/poll?c=' + encodeURIComponent(c)); if (d.status !== 'approved') return { status: d.status };
  acceptPass(c, d.pass); return { status: 'approved', owners: api.owner.list() }; }));
app.post('/api/public/owner-reset/set', (req, res) => send(res, async () => { const c = String(req.body?.c || '');
  if (!(resetOk.get(c) > Date.now())) throw Object.assign(new Error('The reset has run out. Start again.'), { status: 403 });
  const u = api.owner.reset(req.body?.username, req.body?.password); resetOk.delete(c); return { ok: true, ...u }; }));
app.post('/api/public/license/trial', async (req, res) => { // the free 14-day trial for the account this PC signed in with (setup only)
  if (!setupOpen()) return res.status(409).json({ error: 'This POS is already set up' });
  try { const d = await portalCall('/api/connect/trial', { account_token: String(req.body?.account_token || ''), device_id: api.license.installId(), restaurant: String(req.body?.restaurant || '') });
    res.json({ license_key: d.key, kind: d.kind, plan: d.plan, expires_at: d.expires_at }); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
// first-run sign in: link this PC to the owner's Zynverix account (Google or email) and collect the license.
// Only while the POS is not set up yet.
const setupOpen = () => api.handle('GET', '/api/public/setup', {}, null, null).needs_setup;
app.post('/api/public/connect/start', async (req, res) => {
  if (!setupOpen()) return res.status(409).json({ error: 'This POS is already set up' });
  try {
    const r = await fetch(`${PORTAL_URL}/api/connect/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: `${require('os').hostname()} (Zynverix POS)`, device_id: api.license.installId() }), signal: AbortSignal.timeout(10000) });
    res.status(r.status).json(await r.json());
  } catch { res.status(503).json({ error: 'No internet connection. You can continue without an account and connect it later.' }); }
});
app.get('/api/public/connect/poll', async (req, res) => {
  if (!setupOpen()) return res.status(409).json({ error: 'This POS is already set up' });
  try {
    const r = await fetch(`${PORTAL_URL}/api/connect/poll?code=${encodeURIComponent(String(req.query.code || ''))}`, { signal: AbortSignal.timeout(10000) });
    const d = await r.json();
    if (d.status === 'approved' && d.email) signedIn = { email: String(d.email).toLowerCase(), token: d.account_token, backup: d.backup || null, at: Date.now() }; // Zynverix confirmed who signed in
    res.status(r.status).json(d);
  } catch { res.status(503).json({ error: 'offline' }); }
});
// "Sign in with email instead": email + password typed right on the POS
app.post('/api/public/connect/password', async (req, res) => {
  if (!setupOpen()) return res.status(409).json({ error: 'This POS is already set up' });
  try {
    const r = await fetch(`${PORTAL_URL}/api/connect/password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ email: String(req.body?.email || ''), password: String(req.body?.password || ''), device: `${require('os').hostname()} (Zynverix POS)`, device_id: api.license.installId() }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.status === 'approved') signedIn = { email: String(d.email).toLowerCase(), token: d.account_token, backup: d.backup || null, at: Date.now() };
    res.status(r.status).json(d);
  } catch { res.status(503).json({ error: 'No internet connection. Connect to the internet to sign in.' }); }
});
app.get('/api/public/portal', (req, res) => res.json({ url: PORTAL_URL }));
app.use(express.static(path.join(__dirname, 'public')));
// Simple protection for the public ordering endpoints (per IP)
const hits = new Map();
app.use('/api/public', (req, res, next) => {
  const key = req.ip + (req.method === 'GET' ? ':r' : ':w'), now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < 60000); recent.push(now); hits.set(key, recent);
  if (recent.length > (req.method === 'GET' ? 180 : 20)) return res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
  next();
});
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some((t) => now - t < 60000)) hits.delete(k); }, 60000);
// Customer pages: table QR / online menu and order tracking
app.get(['/order', '/order/'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'order.html')));
app.get('/track/:token', (req, res) => res.sendFile(path.join(__dirname, 'public', 'track.html')));
// ---- switch restaurant on this PC ----
// "Sign in with another account" saves the whole restaurant on this PC (under the online account that owns it) and starts setup again.
// When someone later signs in with that account on the setup screen, the POS offers to bring the saved restaurant back.
let restarting = false, signedIn = null;
const SAVED = path.join(DATA_DIR, 'old-restaurants'), SAVED_INDEX = path.join(SAVED, 'restaurants.json');
const savedList = () => { try { return JSON.parse(fs.readFileSync(SAVED_INDEX, 'utf8')); } catch { return []; } };
const saveList = (l) => { fs.mkdirSync(SAVED, { recursive: true }); fs.writeFileSync(SAVED_INDEX, JSON.stringify(l, null, 1)); };
const setting = (k) => { try { return db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value || ''; } catch { return ''; } };
// close the data, put `fromFile` in its place (or nothing, for a fresh setup) and start a new copy of the POS on the same port
function restartWith(fromFile) {
  restarting = true;
  setTimeout(() => {
    try { db.close(); } catch {}
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    for (const f of ['pos.db', 'pos.db-wal', 'pos.db-shm']) { try { fs.renameSync(path.join(DATA_DIR, f), path.join(SAVED, `replaced-${stamp}-${f}`)); } catch {} }
    if (fromFile) fs.copyFileSync(fromFile, DB_FILE);
    server.close();
    require('child_process').spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { cwd: process.cwd(), env: process.env, detached: true, stdio: 'ignore', windowsHide: true }).unref();
    setTimeout(() => process.exit(0), 300);
  }, 400);
}
// ---- online backup: the whole restaurant is sent to the owner's Zynverix account every 5 minutes (when something changed) ----
const zlib = require('zlib');
let lastOnline = { at: null, ok: null, error: '' }, sentMtime = 0, backingUp = null;
const dataMtime = () => Math.max(...['pos.db', 'pos.db-wal'].map((f) => { try { return fs.statSync(path.join(DATA_DIR, f)).mtimeMs; } catch { return 0; } }));
function backupOnline(force) {
  if (backingUp) return backingUp;
  backingUp = (async () => {
    try {
      if (restarting && !force) return { skipped: true };
      if (setupOpen()) return { skipped: true };
      const tok = setting('account_token'); if (!tok) return { skipped: true, error: 'not signed in' };
      const m = dataMtime(); if (!force && m === sentMtime) return { skipped: true };
      const tmp = path.join(DATA_DIR, 'online-backup.tmp'); try { fs.unlinkSync(tmp); } catch {}
      db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`); const gz = zlib.gzipSync(fs.readFileSync(tmp)); fs.unlinkSync(tmp);
      const r = await fetch(`${PORTAL_URL}/api/backup/upload`, { method: 'POST', body: gz, signal: AbortSignal.timeout(90000),
        headers: { 'Content-Type': 'application/octet-stream', 'X-Account-Token': tok, 'X-Device-Id': api.license.installId(), 'X-Restaurant': encodeURIComponent(setting('restaurant_name')) } });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'The online backup failed');
      sentMtime = m; lastOnline = { at: new Date().toISOString(), ok: true, error: '' }; return { ok: true };
    } catch (e) {
      lastOnline = { ...lastOnline, ok: false, error: /fetch|timeout|abort/i.test(e.name + e.message) ? 'No internet. It is saved on this PC and goes online when the internet is back.' : e.message };
      return { ok: false, error: lastOnline.error };
    } finally { backingUp = null; }
  })();
  return backingUp;
}
setTimeout(() => backupOnline(), 30000); setInterval(() => backupOnline(), 5 * 60000);
app.get('/api/public/backup-status', (req, res) => res.json({ ...lastOnline, signed_in: !!setting('account_token'), email: setting('owner_email'), restaurant: setting('restaurant_name') }));
// "Sign in with another account": this restaurant is saved (on this PC and online) and the sign-in screen opens.
// Nothing is deleted: signing in with this restaurant's account again brings it straight back.
app.post('/api/public/sign-out', async (req, res) => {
  try {
    if (restarting) return res.status(409).json({ error: 'Already switching' });
    if (setupOpen()) return res.status(409).json({ error: 'Nobody is signed in' });
    const online = await backupOnline(true);
    fs.mkdirSync(SAVED, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19), file = path.join(SAVED, `restaurant-${stamp}.db`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); // a full copy of everything, kept on this PC
    let lic = {}; try { lic = api.license.state(); } catch {}
    const email = (setting('owner_email') || lic.email || '').toLowerCase();
    saveList([{ file: path.basename(file), restaurant: setting('restaurant_name') || 'Restaurant', email, saved_at: new Date().toISOString() }, ...savedList()]);
    res.json({ ok: true, email: email || null, online: online.ok === true });
    restartWith(null);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// right after sign-in on the setup screen: open this account's restaurant if it has one (the newest copy, on this PC or online)
app.post('/api/public/open-mine', async (req, res) => {
  try {
    if (!setupOpen()) return res.status(409).json({ error: 'This POS is already set up' });
    if (restarting) return res.status(409).json({ error: 'Already opening' });
    if (!signedIn || !signedIn.token || Date.now() - signedIn.at > 3600000) return res.status(401).json({ error: 'Sign in first' });
    const list = savedList(), local = list.filter((x) => x.email && x.email === signedIn.email && fs.existsSync(path.join(SAVED, path.basename(x.file))))
      .sort((x, y) => String(y.saved_at).localeCompare(String(x.saved_at)))[0];
    const cloud = signedIn.backup;
    if (!local && !cloud) return res.json({ found: false });
    fs.writeFileSync(AFTER_FILE, JSON.stringify({ account_token: signedIn.token, owner_email: signedIn.email }));
    if (local && (!cloud || String(local.saved_at) >= String(cloud.saved_at))) {
      saveList(list.filter((x) => x !== local));
      res.json({ found: true, restaurant: local.restaurant, from: 'pc' });
      return restartWith(path.join(SAVED, path.basename(local.file)));
    }
    const r = await fetch(`${PORTAL_URL}/api/backup/latest`, { headers: { 'X-Account-Token': signedIn.token, 'X-Device-Id': api.license.installId() }, signal: AbortSignal.timeout(120000) });
    if (!r.ok) { try { fs.unlinkSync(AFTER_FILE); } catch {} return res.status(r.status).json({ error: (await r.json().catch(() => ({}))).error || 'Could not download your restaurant' }); }
    const data = zlib.gunzipSync(Buffer.from(await r.arrayBuffer()));
    if (data.subarray(0, 16).toString('latin1') !== 'SQLite format 3\0') throw new Error('The online copy is damaged. Contact Zynverix support.');
    fs.mkdirSync(SAVED, { recursive: true });
    const file = path.join(SAVED, `online-${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)}.db`); fs.writeFileSync(file, data);
    res.json({ found: true, restaurant: cloud.restaurant || 'your restaurant', from: 'online' });
    restartWith(file);
  } catch (e) { try { fs.unlinkSync(AFTER_FILE); } catch {} if (!res.headersSent) res.status(500).json({ error: e.message }); }
});
app.all('/api/*', (req, res) => {
  const h = req.headers.authorization || '';
  try {
    const out = api.handle(req.method, req.path, new URLSearchParams(req.query), req.body, h.startsWith('Bearer ') ? h.slice(7) : null);
    res.json(out === undefined ? null : out);
  } catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Server error: ' + e.message, code: e.code });
  }
});
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
const server = app.listen(PORT, () => console.log(`Zynverix POS running on http://localhost:${PORT}`));
server.on('error', (e) => { // the old copy may still be closing: try again for a few seconds
  if (e.code === 'EADDRINUSE' && (server.tries = (server.tries || 0) + 1) < 20) return setTimeout(() => server.listen(PORT), 500);
  throw e;
});
