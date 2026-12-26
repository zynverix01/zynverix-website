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
    res.status(r.status).json(await r.json());
  } catch { res.status(503).json({ error: 'offline' }); }
});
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
// ---- sign in with another account: keep a copy of this restaurant, then start setup again (owner only) ----
let restarting = false;
app.post('/api/public/start-fresh', (req, res) => {
  try {
    if (restarting) return res.status(409).json({ error: 'Already starting over' });
    if (String(req.body?.confirm || '').trim().toUpperCase() !== 'ERASE') return res.status(400).json({ error: 'Type ERASE to confirm' });
    let login;
    try { login = api.handle('POST', '/api/login', null, { username: req.body?.username, password: req.body?.password }); }
    catch { return res.status(401).json({ error: 'Wrong owner username or password. Forgot it? Use "Owner forgot the password?" first.' }); }
    try { api.handle('POST', '/api/logout', null, {}, login.token); } catch {}
    if (login.user.role !== 'admin') return res.status(403).json({ error: 'Only the owner (admin) can do this' });
    const OLD = path.join(DATA_DIR, 'old-restaurants'); fs.mkdirSync(OLD, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const copy = path.join(OLD, `restaurant-${stamp}.db`);
    db.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`); // a full copy of everything, kept on this PC
    restarting = true;
    res.json({ ok: true, saved_copy: copy });
    setTimeout(() => { // close the data, move it aside, and start a fresh copy of the POS on the same port
      try { db.close(); } catch {}
      for (const f of ['pos.db', 'pos.db-wal', 'pos.db-shm']) { try { fs.renameSync(path.join(DATA_DIR, f), path.join(OLD, `${f}.${stamp}`)); } catch {} }
      server.close();
      const child = require('child_process').spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { cwd: process.cwd(), env: process.env, detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
      setTimeout(() => process.exit(0), 300);
    }, 400);
  } catch (e) { res.status(500).json({ error: e.message }); }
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
