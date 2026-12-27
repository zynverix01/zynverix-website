// Zynverix POS portal: website, plans, checkout (Safepay), license issuing, customer accounts, admin console.
// Runs on Zynverix's own server (e.g. https://pos.zynverix.com). Node.js 22.13+.
process.removeAllListeners('warning');
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const license = require('./lib/license');

const PORT = process.env.PORT || 5000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });
// License signing key: kept with the data (outside the app folder, so redeploys never touch it).
// Created on first start when there is none. Back it up: without it existing licenses cannot be renewed.
const KEY_FILE = process.env.ZYN_LICENSE_KEY || (fs.existsSync(path.join(__dirname, 'keys', 'license-private.pem')) ? path.join(__dirname, 'keys', 'license-private.pem') : path.join(DATA, 'keys', 'license-private.pem'));
if (!fs.existsSync(KEY_FILE)) {
  const k = license.generateKeys(); fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, k.privateKey, { mode: 0o600 }); fs.writeFileSync(KEY_FILE.replace(/private\.pem$/, 'public.pem'), k.publicKey);
  console.log('Created a new license signing key at ' + KEY_FILE + '. Back it up.');
}
const PRIVATE_KEY = fs.readFileSync(KEY_FILE, 'utf8');
const PUBLIC_KEY = crypto.createPublicKey(PRIVATE_KEY).export({ type: 'spki', format: 'pem' });
const db = new DatabaseSync(path.join(DATA, 'portal.db'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, phone TEXT, restaurant TEXT NOT NULL,
  city TEXT, password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS plans (code TEXT PRIMARY KEY, name TEXT NOT NULL, tagline TEXT, monthly_price INTEGER NOT NULL, yearly_price INTEGER NOT NULL,
  features TEXT NOT NULL, limits TEXT NOT NULL, highlights TEXT, active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS licenses (id TEXT PRIMARY KEY, customer_id INTEGER NOT NULL, restaurant TEXT NOT NULL, plan TEXT NOT NULL, cycle TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', expires_at TEXT NOT NULL, key TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT);
CREATE TABLE IF NOT EXISTS payments (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, license_id TEXT, plan TEXT NOT NULL, cycle TEXT NOT NULL,
  amount INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'PKR', gateway TEXT NOT NULL, tracker TEXT, token TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')), paid_at TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS admins (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, kind TEXT NOT NULL, ref_id INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS connect_codes (code TEXT PRIMARY KEY, device TEXT, status TEXT NOT NULL DEFAULT 'pending', customer_id INTEGER, license_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), approved_at TEXT);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (datetime('now')), who TEXT, action TEXT NOT NULL, ref TEXT, details TEXT);
CREATE INDEX IF NOT EXISTS idx_pay_tracker ON payments(tracker);
CREATE TABLE IF NOT EXISTS device_links (token TEXT PRIMARY KEY, customer_id INTEGER NOT NULL, device_id TEXT NOT NULL, device TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS signup_codes (email TEXT PRIMARY KEY, name TEXT, phone TEXT, restaurant TEXT, city TEXT, password_hash TEXT NOT NULL, otp TEXT NOT NULL,
  otp_at TEXT NOT NULL DEFAULT (datetime('now')), tries INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS unlinked_pcs (device_id TEXT PRIMARY KEY, device TEXT, asked_at TEXT NOT NULL DEFAULT (datetime('now')), tries INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS account_resets (customer_id INTEGER PRIMARY KEY, otp TEXT NOT NULL, otp_at TEXT NOT NULL DEFAULT (datetime('now')), tries INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS owner_resets (code TEXT PRIMARY KEY, customer_id INTEGER NOT NULL, device_id TEXT NOT NULL, device TEXT, status TEXT NOT NULL DEFAULT 'pending',
  otp TEXT, otp_at TEXT, tries INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), approved_at TEXT);`);
const Q = (sql) => db.prepare(sql);

// ---------- helpers
const hash = (pw) => { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex'); };
const check = (pw, stored) => { const [s, h] = String(stored).split(':'); return !!h && crypto.timingSafeEqual(crypto.scryptSync(String(pw), s, 64), Buffer.from(h, 'hex')); };
const tok = () => crypto.randomBytes(24).toString('hex');
class E extends Error { constructor(m, s = 400) { super(m); this.status = s; } }
const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const getSet = (k, d = '') => (Q('SELECT value FROM settings WHERE key=?').get(k) || { value: d }).value;
const graceDays = () => { const g = parseInt(getSet('grace_days'), 10); return Number.isFinite(g) && g >= 0 ? Math.min(g, 30) : 3; }; // days a monthly key keeps working after it ends
const setSet = (k, v) => Q('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
// order alerts by email through a form service (Formspree), so no mail server is needed
const notify = (subject, fields) => { const url = getSet('notify_url'); if (!url) return;
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ _subject: subject, ...fields }) }).catch(() => {}); };
const log = (who, action, ref, details) => Q('INSERT INTO events(who, action, ref, details) VALUES (?,?,?,?)').run(who || null, action, ref || null, details ? JSON.stringify(details) : null);

// ---------- license keys: monthly (30 days from the day it is entered) or one-time (lifetime). Each key works on one PC.
for (const sql of ["ALTER TABLE licenses ADD COLUMN kind TEXT", "ALTER TABLE licenses ADD COLUMN code TEXT", "ALTER TABLE licenses ADD COLUMN duration_days INTEGER",
  "ALTER TABLE licenses ADD COLUMN activated_at TEXT", "ALTER TABLE licenses ADD COLUMN device_id TEXT", "ALTER TABLE licenses ADD COLUMN device_name TEXT",
  "ALTER TABLE plans ADD COLUMN lifetime_price INTEGER", "ALTER TABLE connect_codes ADD COLUMN device_id TEXT", "ALTER TABLE licenses ADD COLUMN warn_sent TEXT", "ALTER TABLE licenses ADD COLUMN end_sent TEXT"]) { try { db.exec(sql); } catch { /* already there */ } }
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_lic_code ON licenses(code)');
// older licenses (before keys) count as already activated, valid until their date
Q(`UPDATE licenses SET kind=cycle, activated_at=created_at WHERE kind IS NULL`).run();
const LIFETIME_END = '2126-01-01T00:00:00.000Z';
const KEY_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => { for (;;) { const b = crypto.randomBytes(12); const c = 'ZYN-' + [0, 1, 2].map((g) => Array.from(b.subarray(g * 4, g * 4 + 4), (x) => KEY_CHARS[x % 32]).join('')).join('-');
  if (!Q('SELECT 1 FROM licenses WHERE code=?').get(c)) return c; } };
const normCode = (c) => { const x = str(c).toUpperCase().replace(/[^A-Z0-9]/g, ''); return x.length === 15 && x.startsWith('ZYN') ? `ZYN-${x.slice(3, 7)}-${x.slice(7, 11)}-${x.slice(11, 15)}` : null; };
const DURATION = { monthly: 30, yearly: 365, trial: 14, lifetime: null };
// a new, not yet activated key
function createKey(customerId, restaurant, plan, kind, note) {
  const lid = 'LIC-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  Q(`INSERT INTO licenses(id, customer_id, restaurant, plan, cycle, kind, code, duration_days, expires_at, key, note) VALUES (?,?,?,?,?,?,?,?, '', '', ?)`)
    .run(lid, customerId, restaurant || '', plan, kind, kind, newCode(), DURATION[kind] ?? null, note || null);
  return lid;
}
// binds a key to a PC: the time starts now (monthly 30 days, lifetime forever). A key already on another PC is refused.
function activateKey(l, deviceId, deviceName) {
  if (l.status === 'revoked') throw new E('This license key was cancelled. Contact Zynverix.', 403);
  if (l.device_id && l.device_id !== deviceId) throw new E('This key is already in use on another PC. Each key works on one PC. Buy a new key, or ask Zynverix to move it.', 409);
  if (!l.activated_at) {
    const exp = l.kind === 'lifetime' ? LIFETIME_END : new Date(Date.now() + (l.duration_days || 30) * 864e5).toISOString();
    Q(`UPDATE licenses SET activated_at=datetime('now'), device_id=?, device_name=?, expires_at=? WHERE id=?`).run(deviceId, deviceName || '', exp, l.id);
  } else if (!l.device_id) Q('UPDATE licenses SET device_id=?, device_name=? WHERE id=?').run(deviceId, deviceName || '', l.id); // moved to a new PC by Zynverix
  return signLicense(l.id);
}
// ---------- seed plans and the first admin
const ALL = ['pos', 'kds', 'takeaway_delivery', 'qr_ordering', 'online_ordering', 'tracking', 'riders', 'live_dashboard', 'inventory', 'staff', 'expenses', 'cash', 'monthly_report', 'audit', 'pra'];
if (!Q('SELECT COUNT(*) c FROM plans').get().c) {
  const starter = ['pos', 'kds', 'takeaway_delivery', 'qr_ordering', 'expenses', 'cash', 'pra'];
  const growth = [...starter, 'online_ordering', 'tracking', 'live_dashboard', 'inventory', 'staff', 'monthly_report', 'audit'];
  const ins = Q('INSERT INTO plans(code, name, tagline, monthly_price, yearly_price, features, limits, highlights, sort) VALUES (?,?,?,?,?,?,?,?,?)');
  ins.run('starter', 'Starter', 'For a café or small restaurant getting off paper', 2500, 25000, JSON.stringify(starter), JSON.stringify({ users: 5, tables: 20, stations: 2, locations: 3 }),
    JSON.stringify(['Billing, tables, takeaway & delivery', 'Kitchen screen and kitchen tickets', 'Table QR ordering', 'PRA e-IMS invoices', 'Cash & card day closing', 'Up to 5 staff logins']), 1);
  ins.run('growth', 'Growth', 'For a busy restaurant that wants control of stock and staff', 5500, 55000, JSON.stringify(growth), JSON.stringify({ users: 20, tables: 60, stations: 6, locations: 15 }),
    JSON.stringify(['Everything in Starter', 'Warehouses, pipelines & recipes in grams', 'Online ordering + customer tracking', 'Staff salaries & monthly audit report', 'Live owner view & audit log', 'Up to 20 staff logins']), 2);
  ins.run('pro', 'Pro', 'For large restaurants with their own delivery riders', 9000, 90000, JSON.stringify(ALL), JSON.stringify({}),
    JSON.stringify(['Everything in Growth', 'Rider app with live GPS tracking', 'Unlimited staff, tables, kitchens & stores', 'Priority support & onboarding']), 3);
}
for (const [code, price] of [['starter', 45000], ['growth', 99000], ['pro', 160000]]) Q('UPDATE plans SET lifetime_price=? WHERE code=? AND lifetime_price IS NULL').run(price, code);
Q('UPDATE plans SET lifetime_price=monthly_price*18 WHERE lifetime_price IS NULL').run();
// one plan for the Pakistan launch: everything included, Rs 4,000 a month or Rs 25,000 once (runs once; later price edits in admin stay)
if (getSet('single_plan_v1') !== '1') {
  if (!Q(`SELECT 1 FROM plans WHERE code='full'`).get())
    Q('INSERT INTO plans(code, name, tagline, monthly_price, yearly_price, lifetime_price, features, limits, highlights, sort, active) VALUES (?,?,?,?,?,?,?,?,?,?,1)')
      .run('full', 'Zynverix POS', 'Everything your restaurant needs, in one plan', 4000, 40000, 25000, JSON.stringify(ALL), JSON.stringify({}),
        JSON.stringify(['Billing, tables, takeaway & delivery', 'Kitchen screens and kitchen tickets', 'Table QR ordering, online ordering & customer tracking',
          'Rider app with live GPS', 'Stock, warehouses & recipes in grams', 'Staff, salaries & expenses', 'Cash & card day closing, monthly audit report',
          'Live owner view & audit log', 'PRA e-IMS invoices', 'Unlimited staff, tables, kitchens & stores'], ), 0);
  Q(`UPDATE plans SET active=0 WHERE code!='full'`).run();
  setSet('single_plan_v1', '1');
}
if (!Q('SELECT COUNT(*) c FROM admins').get().c) {
  const email = process.env.ZYN_ADMIN_EMAIL || 'admin@zynverix.com';
  const pw = process.env.ZYN_ADMIN_PASSWORD || crypto.randomBytes(6).toString('base64url');
  Q('INSERT INTO admins(email, password_hash) VALUES (?,?)').run(email, hash(pw));
  console.log(process.env.ZYN_ADMIN_PASSWORD ? `Zynverix admin created -> ${email} (password from ZYN_ADMIN_PASSWORD)` : `Zynverix admin created -> ${email} / ${pw}  (change it in the admin console)`);
}
// payment settings can also be given as environment variables (Hostinger panel). Each is applied once when its value
// changes, so later edits in the admin console are kept until the variable itself changes.
for (const [env, key] of [['ZYN_PAY_MODE', 'gateway'], ['ZYN_PAY_INSTRUCTIONS', 'manual_instructions'], ['ZYN_CONTACT_WHATSAPP', 'contact_whatsapp'], ['ZYN_CONTACT_EMAIL', 'contact_email']]) {
  const v = process.env[env]; if (v === undefined) continue;
  const val = v.replace(/\\n/g, '\n');
  if (getSet('env_applied_' + key, null) !== val) { setSet(key, val); setSet('env_applied_' + key, val); }
}
// order alerts go to the same form inbox as the zynverix.com contact form, until changed in the console
if (!Q('SELECT 1 FROM settings WHERE key=?').get('notify_url')) setSet('notify_url', process.env.NOTIFY_URL || 'https://formspree.io/f/mwlvgqyr');
// 'off' until you decide: plans are shown and the free trial can be downloaded, but nothing can be bought
if (!getSet('gateway')) { setSet('gateway', 'off'); setSet('safepay_env', 'sandbox'); setSet('site_url', process.env.SITE_URL || `http://localhost:${PORT}`); }

const planRow = (code) => { const p = Q('SELECT * FROM plans WHERE code=?').get(code); if (!p) throw new E('Unknown plan'); return { ...p, features: JSON.parse(p.features), limits: JSON.parse(p.limits), highlights: JSON.parse(p.highlights || '[]') }; };
const addMonths = (iso, m) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString(); };
// (Re)signs a license with its current plan, status and expiry. The POS downloads the new key on its next check.
function signLicense(lid) {
  const l = Q('SELECT l.*, c.email FROM licenses l JOIN customers c ON c.id=l.customer_id WHERE l.id=?').get(lid);
  const p = planRow(l.plan);
  if (!l.activated_at) return ''; // a key is signed when it is entered on a PC
  const kind = l.kind || l.cycle, grace = kind === 'monthly' || kind === 'yearly' ? graceDays() : 0;
  const key = license.sign({ v: 2, lid: l.id, code: l.code || null, kind, device_id: l.device_id || null, restaurant: l.restaurant, email: l.email, plan: p.code,
    plan_name: kind === 'trial' ? 'Free trial' : p.name, features: p.features, limits: p.limits, issued_at: new Date().toISOString(),
    expires_at: kind === 'lifetime' ? LIFETIME_END : l.expires_at, grace_days: grace, ...(kind === 'trial' ? { trial: true } : {}) }, PRIVATE_KEY);
  Q(`UPDATE licenses SET key=?, updated_at=datetime('now') WHERE id=?`).run(key, lid);
  return key;
}
// A payment is confirmed: create the license, or extend / upgrade the existing one. Safe to call twice.
function markPaid(pid, note) {
  const p = Q('SELECT * FROM payments WHERE id=?').get(pid);
  if (!p) throw new E('Payment not found', 404);
  if (p.status === 'paid') return p.license_id;
  const c = Q('SELECT * FROM customers WHERE id=?').get(p.customer_id);
  let lid;
  db.exec('BEGIN');
  try {
    // each payment gives a new key: monthly keys run 30 days from the day they are entered, one-time keys never end
    lid = createKey(c.id, c.restaurant, p.plan, p.cycle === 'lifetime' ? 'lifetime' : p.cycle === 'yearly' ? 'yearly' : 'monthly', `Payment ZP-${p.id}`);
    Q(`UPDATE payments SET status='paid', paid_at=datetime('now'), license_id=?, note=COALESCE(?, note) WHERE id=?`).run(lid, note || null, p.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  log(c.email, 'payment_paid', lid, { payment: p.id, amount: p.amount, plan: p.plan, cycle: p.cycle });
  return lid;
}

// ---------- Safepay (hosted checkout)
let safepayClient = null;
function safepay() {
  const secret = getSet('safepay_secret');
  if (!secret) throw new E('Safepay keys are not set in the admin console yet', 503);
  if (!safepayClient || safepayClient._k !== secret + getSet('safepay_env')) {
    safepayClient = require('@sfpy/node-core')(secret, { authType: 'secret', host: getSet('safepay_env') === 'production' ? 'https://api.getsafepay.com' : 'https://sandbox.api.getsafepay.com' });
    safepayClient._k = secret + getSet('safepay_env');
  }
  return safepayClient;
}
async function safepayCheckoutUrl(p) {
  const sp = safepay(), site = getSet('site_url').replace(/\/$/, '');
  const session = await sp.payments.session.setup({ merchant_api_key: getSet('safepay_api_key'), intent: 'CYBERSOURCE', mode: 'payment', currency: 'PKR',
    amount: p.amount * 100, metadata: { source: 'hosted', order_id: String(p.id) } });
  const tracker = session.data.tracker.token;
  Q('UPDATE payments SET tracker=? WHERE id=?').run(tracker, p.id);
  const passport = await sp.client.passport.create();
  return sp.checkout.createCheckoutUrl({ env: getSet('safepay_env') === 'production' ? 'production' : 'sandbox', tbt: passport.data, tracker, source: 'hosted', order_id: String(p.id),
    redirect_url: `${site}/pay/return?pid=${p.id}&t=${p.token}`, cancel_url: `${site}/pay/cancel?pid=${p.id}` });
}
async function safepayIsPaid(tracker) {
  const r = await safepay().reporter.payments.fetch(tracker);
  return r?.data?.tracker?.state === 'TRACKER_ENDED';
}

// ---------- app
const app = express();
app.use(express.json({ limit: '200kb' }));
const wrap = (fn) => async (req, res) => { try { const out = await fn(req, res); if (out !== undefined) res.json(out); } catch (e) { if (!e.status) console.error(e); res.status(e.status || 500).json({ error: e.status ? e.message : 'Server error' }); } };
const authed = (kind) => (req) => {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  const s = t && Q('SELECT * FROM sessions WHERE token=? AND kind=?').get(t, kind);
  if (!s) throw new E('Please log in', 401);
  return kind === 'admin' ? Q('SELECT id, email FROM admins WHERE id=?').get(s.ref_id) : Q('SELECT * FROM customers WHERE id=?').get(s.ref_id);
};
const asAdmin = authed('admin'), asCustomer = authed('customer');
const customerOf = (req) => { try { return asCustomer(req); } catch { return null; } };
const newSession = (cid) => { const t = tok(); Q('INSERT INTO sessions(token, kind, ref_id) VALUES (?,?,?)').run(t, 'customer', cid); return t; };
const hits = new Map();
const limit = (n) => (req, res, next) => { const k = req.ip + req.path, now = Date.now(), w = (hits.get(k) || []).filter((t) => now - t < 60000); w.push(now); hits.set(k, w); if (w.length > n) return res.status(429).json({ error: 'Too many tries. Wait a minute.' }); next(); };

// public
app.get('/api/plans', wrap(() => Q('SELECT * FROM plans WHERE active=1 ORDER BY sort').all().map((p) => ({ ...p, features: JSON.parse(p.features), limits: JSON.parse(p.limits), highlights: JSON.parse(p.highlights || '[]') }))));
app.get('/api/site', wrap(() => ({ sales_open: getSet('gateway') !== 'off', mode: getSet('gateway'), google_client_id: googleClientId(), contact: getSet('contact_email') || 'info@zynverix.com' })));
app.post('/api/checkout', limit(10), wrap(async (req) => {
  if (getSet('gateway') === 'off') throw new E('Online buying opens soon. Download the free 14-day trial, or contact us to buy.', 403);
  const b = req.body || {};
  const plan = planRow(b.plan); if (!plan.active) throw new E('That plan is not available');
  const cycle = b.cycle === 'lifetime' ? 'lifetime' : b.cycle === 'yearly' ? 'yearly' : 'monthly';
  const email = str(b.email).toLowerCase();
  if (!customerOf(req) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new E('Enter a valid email');
  const me = customerOf(req);
  let c = me || Q('SELECT * FROM customers WHERE email=?').get(email);
  if (c && !me) { if (!check(b.password, c.password_hash)) throw new E('This email already has an account. Enter its password, or log in first.', 401); }
  else if (!c) {
    if (!str(b.restaurant) || !str(b.name)) throw new E('Enter your name and your restaurant name');
    if (str(b.password).length < 8) throw new E('Choose a password of at least 8 characters');
    c = Q('SELECT * FROM customers WHERE id=?').get(Number(Q('INSERT INTO customers(name, email, phone, restaurant, city, password_hash) VALUES (?,?,?,?,?,?)')
      .run(str(b.name), email, str(b.phone), str(b.restaurant), str(b.city), hash(b.password)).lastInsertRowid));
    log(email, 'signed_up', null, { restaurant: c.restaurant });
  }
  const lid = null; // the key is created when the payment is confirmed
  if (!str(c.restaurant) && str(b.restaurant)) { Q('UPDATE customers SET restaurant=? WHERE id=?').run(str(b.restaurant), c.id); c.restaurant = str(b.restaurant); }
  const amount = cycle === 'lifetime' ? plan.lifetime_price : cycle === 'yearly' ? plan.yearly_price : plan.monthly_price;
  const gateway = getSet('gateway');
  const pid = Number(Q('INSERT INTO payments(customer_id, license_id, plan, cycle, amount, gateway, token) VALUES (?,?,?,?,?,?,?)').run(c.id, lid, plan.code, cycle, amount, gateway, tok()).lastInsertRowid);
  const p = Q('SELECT * FROM payments WHERE id=?').get(pid);
  const session = tok(); Q('INSERT INTO sessions(token, kind, ref_id) VALUES (?,?,?)').run(session, 'customer', c.id);
  const redirect = gateway === 'safepay' ? await safepayCheckoutUrl(p) : gateway === 'manual' ? `/pay/manual.html?pid=${p.id}&t=${p.token}` : `/pay/test.html?pid=${p.id}&t=${p.token}`;
  if (gateway === 'manual') notify(`New order ZP-${p.id}: ${c.restaurant} · ${plan.name} ${cycle} · Rs ${amount}`, { order: `ZP-${p.id}`, restaurant: c.restaurant, name: c.name, email: c.email, phone: c.phone || '', city: c.city || '', plan: `${plan.name} (${cycle})`, amount: `Rs ${amount}`, renewal: lid ? `renews ${lid}` : 'new license', next: 'When the money arrives, open the admin console > Payments and press Mark paid.' });
  return { redirect, session, payment_id: p.id, amount };
}));
// test mode: a stand-in payment page so the whole flow can be tried before Safepay keys exist
app.get('/api/pay/:id', wrap((req) => { const p = Q('SELECT id, plan, cycle, amount, currency, status, gateway, token FROM payments WHERE id=?').get(Number(req.params.id)); if (!p || p.token !== req.query.t) throw new E('Not found', 404); delete p.token;
  if (p.gateway === 'manual') { p.reference = 'ZP-' + p.id; p.instructions = getSet('manual_instructions') || ''; p.contact = getSet('contact_email') || 'info@zynverix.com'; p.whatsapp = getSet('contact_whatsapp') || ''; }
  return p; }));
app.post('/api/pay/:id/test-confirm', wrap((req) => {
  if (getSet('gateway') !== 'test') throw new E('Test payments are switched off', 403);
  const p = Q('SELECT * FROM payments WHERE id=?').get(Number(req.params.id)); if (!p || p.token !== req.body.t) throw new E('Not found', 404);
  if (req.body.result === 'fail') { Q(`UPDATE payments SET status='failed' WHERE id=?`).run(p.id); return { ok: false }; }
  return { ok: true, license_id: markPaid(p.id, 'test payment') };
}));
// Safepay return + webhook: never trust the redirect alone, always ask Safepay for the tracker state
app.get('/pay/return', wrap(async (req, res) => {
  const p = Q('SELECT * FROM payments WHERE id=?').get(Number(req.query.pid));
  if (!p || p.token !== req.query.t) return res.redirect('/account.html?payment=unknown');
  const tracker = str(req.query.tracker) || p.tracker;
  if (p.status !== 'paid' && tracker && tracker === p.tracker && await safepayIsPaid(tracker)) markPaid(p.id, 'safepay');
  res.redirect(`/account.html?payment=${Q('SELECT status FROM payments WHERE id=?').get(p.id).status}`);
}));
app.get('/pay/cancel', (req, res) => res.redirect('/account.html?payment=cancelled'));
app.post('/api/webhooks/safepay', wrap(async (req) => {
  const tracker = str(req.body?.data?.tracker || req.body?.tracker);
  const p = tracker && Q('SELECT * FROM payments WHERE tracker=?').get(tracker);
  if (!p) return { ok: true };
  if (p.status !== 'paid' && await safepayIsPaid(tracker)) markPaid(p.id, 'safepay webhook');
  return { ok: true };
}));
// the POS asks this (when online) for its latest key: renewals, upgrades and cancellations arrive by themselves
// the POS sends the key the owner typed (ZYN-XXXX-XXXX-XXXX) and its own PC id; it gets back the signed license
app.post('/api/licenses/activate', limit(20), wrap((req) => {
  const code = normCode(req.body?.code); if (!code) throw new E('That does not look like a Zynverix key. It looks like ZYN-ABCD-EFGH-JKLM.');
  const deviceId = str(req.body?.device_id); if (!deviceId) throw new E('Update Zynverix POS to activate keys');
  const l = Q('SELECT * FROM licenses WHERE code=?').get(code); if (!l) throw new E('This key does not exist. Check it and try again.', 404);
  if (req.body?.account_token) { const lk = linkRow(req.body.account_token, deviceId);
    if (l.customer_id !== lk.customer_id) throw new E('This key was made for a different Zynverix account. Sign in with the account the key belongs to.', 403); }
  const first = !l.activated_at;
  const key = activateKey(l, deviceId, str(req.body?.device_name).slice(0, 80));
  if (first) { const c = Q('SELECT email FROM customers WHERE id=?').get(l.customer_id); log(c.email, 'key_activated', l.id, { code, device: req.body?.device_name }); }
  const n = Q('SELECT * FROM licenses WHERE id=?').get(l.id);
  return { key, kind: n.kind, expires_at: n.kind === 'lifetime' ? null : n.expires_at, plan: planRow(n.plan).name };
}));
app.post('/api/licenses/check', limit(30), wrap((req) => {
  const l = Q('SELECT * FROM licenses WHERE id=?').get(str(req.body.lid));
  if (!l) throw new E('Unknown license', 404);
  const dev = str(req.body.device_id);
  const rname = str(req.body.restaurant).slice(0, 80); // keep the restaurant name from the POS on the key and the account
  if (rname && dev && l.device_id === dev) { if (l.restaurant !== rname) Q('UPDATE licenses SET restaurant=? WHERE id=?').run(rname, l.id);
    Q(`UPDATE customers SET restaurant=? WHERE id=? AND (restaurant IS NULL OR restaurant='')`).run(rname, l.customer_id); }
  if (dev && l.device_id && l.device_id !== dev) return { revoked: true, moved: true, key: null }; // the key was moved to another PC
  return { revoked: l.status === 'revoked', key: l.status === 'revoked' ? null : l.key, expires_at: l.expires_at, kind: l.kind, plan: l.plan };
}));
// the POS download: a prebuilt zip if one was uploaded, otherwise built from pos-src/ with this portal's public key
let posZip = null;
const installer = () => { const d = path.join(__dirname, 'downloads'); return fs.existsSync(d) ? fs.readdirSync(d).filter((n) => /^Zynverix-POS-Setup-.*\.exe$/.test(n)).sort().pop() : null; };
app.get('/api/site/download', wrap(() => { const n = installer(); return { windows: n ? { name: n, version: n.replace(/^Zynverix-POS-Setup-|\.exe$/g, ''), size: fs.statSync(path.join(__dirname, 'downloads', n)).size } : null }; }));
app.get('/download', (req, res) => { const n = installer(); n ? res.download(path.join(__dirname, 'downloads', n)) : res.redirect('/download/zip'); });
app.get('/download/zip', (req, res) => {
  const f = path.join(__dirname, 'downloads', 'zynverix-pos.zip');
  if (fs.existsSync(f)) return res.download(f);
  const src = path.join(__dirname, 'pos-src');
  if (!fs.existsSync(src)) return res.status(404).send('The installer has not been uploaded yet.');
  if (!posZip) posZip = require('./lib/poszip').buildPosZip(src, PUBLIC_KEY);
  res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="zynverix-pos.zip"' }).send(posZip);
});

// customer account
// sign up without buying (free trial first)
// sign up with email: a 6-digit code is emailed first; the account is made once the code is typed (Google sign-ups are verified by Google)
app.post('/api/account/signup', limit(10), wrap(async (req) => {
  const b = req.body || {}, email = str(b.email).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new E('Enter a valid email');
  if (!str(b.name)) throw new E('Enter your name');
  if (str(b.password).length < 8) throw new E('Choose a password of at least 8 characters');
  if (Q('SELECT 1 FROM customers WHERE email=?').get(email)) throw new E('This email already has an account. Log in instead.', 409);
  if (!mailToken()) { // email sending not set up yet: make the account straight away
    const id = Number(Q('INSERT INTO customers(name, email, phone, restaurant, city, password_hash) VALUES (?,?,?,?,?,?)').run(str(b.name), email, str(b.phone), str(b.restaurant), str(b.city), hash(b.password)).lastInsertRowid);
    log(email, 'signed_up', null, { via: 'email' }); return { token: newSession(id) };
  }
  const old = Q('SELECT * FROM signup_codes WHERE email=?').get(email);
  if (old && Date.now() - Date.parse(old.otp_at + 'Z') < 60000) throw new E('We just sent a code. Wait a minute before asking again.', 429);
  const otp = String(crypto.randomInt(100000, 1000000));
  Q(`INSERT INTO signup_codes(email, name, phone, restaurant, city, password_hash, otp) VALUES (?,?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET name=excluded.name, phone=excluded.phone,
     restaurant=excluded.restaurant, city=excluded.city, password_hash=excluded.password_hash, otp=excluded.otp, otp_at=datetime('now'), tries=0`)
    .run(email, str(b.name), str(b.phone), str(b.restaurant), str(b.city), hash(b.password), otp);
  const sent = await sendMail(email, `${otp} is your Zynverix verification code`,
    `Assalam o Alaikum ${str(b.name)},\n\nWelcome to Zynverix POS. Your code to verify your email is:\n\n${otp}\n\nType it on the sign-up page. It works for 30 minutes.\n\nZynverix · pos.zynverix.com`,
    `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#17123a"><h2 style="margin:0 0 8px">Verify your email</h2>
     <p>Welcome to Zynverix POS. Type this code on the sign-up page:</p><div style="font:800 34px monospace;letter-spacing:8px;background:#f6f4ff;border:2px dashed #c9c0ff;border-radius:12px;padding:16px;text-align:center">${otp}</div>
     <p>It works for 30 minutes.</p><p style="color:#6b6790;font-size:13px">If you did not sign up, ignore this email.</p><p style="color:#6b6790;font-size:13px">Zynverix · pos.zynverix.com</p></div>`);
  if (!sent) throw new E('We could not send the email right now. Try again in a minute, or use Continue with Google.', 503);
  return { verify: true, email_hint: maskEmail(email) };
}));
app.post('/api/account/signup/verify', limit(20), wrap((req) => {
  const email = str(req.body?.email).toLowerCase(), r = Q('SELECT * FROM signup_codes WHERE email=?').get(email);
  if (!r || Date.now() - Date.parse(r.otp_at + 'Z') > 30 * 60000) throw new E('This code has run out. Sign up again to get a new one.');
  if (r.tries >= 5) throw new E('Too many wrong codes. Sign up again to get a new one.', 429);
  if (String(req.body?.code || '').replace(/\D/g, '') !== r.otp) { Q('UPDATE signup_codes SET tries=tries+1 WHERE email=?').run(email); throw new E('That code is not right'); }
  if (Q('SELECT 1 FROM customers WHERE email=?').get(email)) throw new E('This email already has an account. Log in instead.', 409);
  const id = Number(Q('INSERT INTO customers(name, email, phone, restaurant, city, password_hash) VALUES (?,?,?,?,?,?)').run(r.name, email, r.phone, r.restaurant, r.city, r.password_hash).lastInsertRowid);
  Q('DELETE FROM signup_codes WHERE email=?').run(email);
  log(email, 'signed_up', null, { via: 'email', verified: true }); return { token: newSession(id) };
}));
// Sign in with Google: the page sends Google's ID token; Google confirms it before we trust the email
const googleClientId = () => process.env.ZYN_GOOGLE_CLIENT_ID || getSet('google_client_id') || '';
app.post('/api/account/google', limit(20), wrap(async (req) => {
  const cid = googleClientId(); if (!cid) throw new E('Google sign-in is not set up yet', 503);
  // an ID token (Google button) or an access token (account chooser popup on the POS sign-in page)
  const at = str(req.body?.access_token);
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?' + (at ? 'access_token=' + encodeURIComponent(at) : 'id_token=' + encodeURIComponent(str(req.body?.credential))));
  const g = await r.json().catch(() => ({}));
  if (at && r.ok) g.iss = 'accounts.google.com';
  if (!r.ok || g.aud !== cid || !['accounts.google.com', 'https://accounts.google.com'].includes(g.iss) || String(g.email_verified) !== 'true' || Number(g.exp) * 1000 < Date.now()) throw new E('Google sign-in failed. Try again.', 401);
  const email = String(g.email).toLowerCase();
  let c = Q('SELECT * FROM customers WHERE email=?').get(email);
  if (!c) { c = { id: Number(Q('INSERT INTO customers(name, email, restaurant, password_hash) VALUES (?,?,?,?)').run(str(g.name) || email.split('@')[0], email, '', hash(tok())).lastInsertRowid) }; log(email, 'signed_up', null, { via: 'google' }); }
  return { token: newSession(c.id) };
}));
// Connect a restaurant PC to an account: the POS asks for a code, the owner signs in on /connect and approves,
// the POS collects the license (a free 14-day trial when the account has none)
app.post('/api/connect/start', limit(20), wrap((req) => {
  const code = crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').slice(0, 8).toUpperCase();
  if (!str(req.body?.device_id)) throw new E('Update Zynverix POS to connect it');
  Q('INSERT INTO connect_codes(code, device, device_id) VALUES (?,?,?)').run(code, str(req.body?.device).slice(0, 80) || 'Restaurant PC', str(req.body.device_id).slice(0, 80));
  const base = (getSet('site_url') || '').replace(/\/$/, '');
  return { code, url: `${base}/connect.html?code=${code}`, expires_in: 900 };
}));
const connectRow = (code) => { const r = Q(`SELECT * FROM connect_codes WHERE code=? AND created_at > datetime('now', '-15 minutes')`).get(str(code).toUpperCase()); if (!r) throw new E('This sign-in link has expired. Start again from the POS.', 404); return r; };
app.get('/api/connect/info', wrap((req) => { const r = connectRow(req.query.code); return { device: r.device, status: r.status }; }));
// ---- email through Hostinger Mail API (sent from info@zynverix.com) ----
const mailToken = () => process.env.ZYN_MAIL_TOKEN || getSet('mail_token') || '';
async function sendMail(to, subject, text, html) {
  const tok = mailToken(), box = process.env.ZYN_MAIL_MAILBOX || getSet('mail_mailbox') || 'ACb0f332841fd49f594228a6534046';
  if (!tok) return false;
  try {
    const r = await fetch(`${process.env.ZYN_MAIL_API || 'https://api.mail.hostinger.com'}/api/v1/mailboxes/${encodeURIComponent(box)}/send`, { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ to: [to], displayName: 'Zynverix POS', subject, text, html }) });
    if (!r.ok) { console.error('mail send failed', r.status, (await r.text()).slice(0, 200)); return false; }
    return true;
  } catch (e) { console.error('mail send failed', e.message); return false; }
}
const maskEmail = (e) => { const at = e.indexOf('@'); return e.slice(0, Math.min(2, at)) + '•••' + e.slice(at); };
// ---- monthly keys: email 4 days before the 30 days end, and again on the day they end (grace days follow) ----
async function remindRenewals() {
  if (!mailToken()) return;
  const grace = graceDays(), pay = payInfo();
  const rows = Q(`SELECT l.*, c.email, c.name FROM licenses l JOIN customers c ON c.id=l.customer_id WHERE l.status='active' AND l.activated_at IS NOT NULL AND l.kind IN ('monthly','yearly')`).all();
  for (const l of rows) {
    const left = Date.parse(l.expires_at) - Date.now(), day = 864e5, end = l.expires_at.slice(0, 10);
    const box = (title, lines) => `<div style="font-family:Arial,sans-serif;max-width:500px;margin:auto;padding:24px;color:#17123a"><h2 style="margin:0 0 8px">${title}</h2>${lines.map((x) => `<p>${x}</p>`).join('')}
      <p style="background:#f6f4ff;border-radius:12px;padding:12px">Monthly: <b>Rs ${Number(pay.monthly_price).toLocaleString('en-PK')}</b> · One-time (never ends): <b>Rs ${Number(pay.lifetime_price).toLocaleString('en-PK')}</b><br>
      ${String(pay.instructions).replace(/[<>&]/g, '').replace(/\n/g, '<br>')}${pay.whatsapp ? `<br>Send the payment screenshot on WhatsApp: <b>${pay.whatsapp}</b>` : ''}</p>
      <p style="color:#6b6790;font-size:13px">Zynverix · pos.zynverix.com</p></div>`;
    if (left > 0 && left <= 4 * day && !l.warn_sent) {
      const d = Math.ceil(left / day);
      const ok = await sendMail(l.email, `Your Zynverix POS month ends in ${d} day${d === 1 ? '' : 's'}`,
        `Assalam o Alaikum ${l.name || ''},\n\nYour monthly Zynverix POS license for ${l.restaurant || 'your restaurant'} ends on ${end}. Pay for next month and we will send you a new license key to enter in the POS.\n\n${pay.instructions}\nWhatsApp: ${pay.whatsapp}\n\nZynverix`,
        box('Your month ends soon', [`Assalam o Alaikum ${String(l.name || '').replace(/[<>&]/g, '')},`, `Your monthly Zynverix POS license for <b>${String(l.restaurant || 'your restaurant').replace(/[<>&]/g, '')}</b> ends on <b>${end}</b> (in ${d} day${d === 1 ? '' : 's'}).`,
          `Pay for next month and we will send you a <b>new license key</b>. Enter it in the POS under Settings → License and nothing stops.`]));
      if (ok) Q(`UPDATE licenses SET warn_sent=datetime('now') WHERE id=?`).run(l.id);
    } else if (left <= 0 && left > -grace * day && !l.end_sent) {
      const stop = new Date(Date.parse(l.expires_at) + grace * day).toISOString().slice(0, 10);
      const ok = await sendMail(l.email, 'Your Zynverix POS month has ended',
        `Assalam o Alaikum ${l.name || ''},\n\nYour monthly license ended on ${end}. The POS keeps working until ${stop}; after that it stops taking new orders until you enter a new key. Your data stays safe.\n\n${pay.instructions}\nWhatsApp: ${pay.whatsapp}\n\nZynverix`,
        box('Your month has ended', [`Your monthly license for <b>${String(l.restaurant || 'your restaurant').replace(/[<>&]/g, '')}</b> ended on <b>${end}</b>.`,
          `The POS keeps working until <b>${stop}</b>. After that it stops taking new orders until you enter a new key. Your data stays safe.`]));
      if (ok) Q(`UPDATE licenses SET end_sent=datetime('now') WHERE id=?`).run(l.id);
    }
  }
}
setTimeout(() => remindRenewals().catch((e) => console.error('reminders', e.message)), 20000);
setInterval(() => remindRenewals().catch((e) => console.error('reminders', e.message)), 3600000).unref();
// ---- forgot owner password on a restaurant PC ----
// The PC is found by its install id (the device a license key is active on). The owner proves who they are by signing in
// to their Zynverix account, or with a 6-digit code emailed to the account's email address.
// On success the PC gets a short-lived reset pass signed with the license key, so a fake server cannot unlock a POS.
const maskPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 7 ? `${d.slice(0, 4)}-•••${d.slice(-4)}` : ''; };
const resetRow = (code) => { const r = Q('SELECT * FROM owner_resets WHERE code=?').get(str(code)); if (!r) throw new E('This reset link is not valid. Start again from the POS.', 404);
  if (Date.now() - Date.parse(r.created_at + 'Z') > 30 * 60000 && r.status !== 'used') throw new E('This reset link has run out. Start again from the POS.', 410); return r; };
const resetPass = (r) => { Q(`UPDATE owner_resets SET status='used' WHERE code=?`).run(r.code);
  return license.sign({ purpose: 'owner_reset', device_id: r.device_id, rid: r.code, exp: new Date(Date.now() + 15 * 60000).toISOString() }, PRIVATE_KEY); };
app.post('/api/reset/start', limit(10), wrap((req) => {
  const dev = str(req.body?.device_id); if (!dev) throw new E('Update Zynverix POS to use this');
  const l = Q(`SELECT customer_id FROM licenses WHERE device_id=? ORDER BY activated_at DESC`).get(dev)
    || Q(`SELECT customer_id FROM device_links WHERE device_id=? ORDER BY created_at DESC`).get(dev);
  if (!l) { // remember it so Zynverix can link this PC to the right customer from the admin console
    Q(`INSERT INTO unlinked_pcs(device_id, device) VALUES (?,?) ON CONFLICT(device_id) DO UPDATE SET asked_at=datetime('now'), tries=tries+1, device=excluded.device`).run(dev, str(req.body?.device).slice(0, 80) || 'Restaurant PC');
    notify('A POS owner forgot the password on a PC that is not linked', { device: str(req.body?.device) || '', pc_code: dev.slice(-6).toUpperCase(), note: 'Admin console → Password codes → Link this PC' });
    throw new E(`This PC is not linked to an online account yet. Contact Zynverix on WhatsApp and say your PC code: ${dev.slice(-6).toUpperCase()}. Once we link it, press this button again.`, 404);
  }
  const c = Q('SELECT * FROM customers WHERE id=?').get(l.customer_id), code = crypto.randomBytes(16).toString('hex');
  Q('INSERT INTO owner_resets(code, customer_id, device_id, device) VALUES (?,?,?,?)').run(code, c.id, dev, str(req.body?.device).slice(0, 80) || 'Restaurant PC');
  const at = c.email.indexOf('@');
  return { code, url: `${(getSet('site_url') || '').replace(/\/$/, '')}/reset.html?c=${code}`, email_hint: maskEmail(c.email) };
}));
app.get('/api/reset/info', limit(60), wrap((req) => { const r = resetRow(req.query.c); return { status: r.status, device: r.device }; }));
app.post('/api/reset/approve', limit(20), wrap((req) => {
  const c = asCustomer(req), r = resetRow(req.body?.c);
  if (r.customer_id !== c.id) throw new E('This PC belongs to a different Zynverix account. Sign in with the account the restaurant uses.', 403);
  if (r.status !== 'pending') throw new E('This reset was already used');
  Q(`UPDATE owner_resets SET status='approved', approved_at=datetime('now') WHERE code=?`).run(r.code);
  log(c.email, 'owner_reset_approved', r.code, { device: r.device }); return { ok: true };
}));
app.get('/api/reset/poll', limit(120), wrap((req) => { const r = resetRow(req.query.c);
  if (r.status !== 'approved') return { status: r.status === 'used' ? 'used' : 'pending' };
  return { status: 'approved', pass: resetPass(r) }; }));
app.post('/api/reset/otp', limit(5), wrap(async (req) => {
  const r = resetRow(req.body?.c); if (r.status !== 'pending') throw new E('This reset was already used');
  const c = Q('SELECT * FROM customers WHERE id=?').get(r.customer_id);
  if (r.otp_at && Date.now() - Date.parse(r.otp_at + 'Z') < 60000) return { email_hint: maskEmail(c.email), again: true };
  const otp = String(crypto.randomInt(100000, 1000000));
  Q(`UPDATE owner_resets SET otp=?, otp_at=datetime('now'), tries=0 WHERE code=?`).run(otp, r.code);
  log(c.email, 'owner_reset_code_requested', r.code, {});
  const sent = await sendMail(c.email, `${otp} is your Zynverix POS reset code`,
    `Assalam o Alaikum${c.name ? ' ' + c.name : ''},\n\nYour code to reset the owner password of Zynverix POS${c.restaurant ? ' at ' + c.restaurant : ''} is:\n\n${otp}\n\nType it on the POS screen. It works for 30 minutes.\nIf you did not ask for this, ignore this email; nothing changes.\n\nZynverix · pos.zynverix.com`,
    `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#17123a"><h2 style="margin:0 0 8px">Reset your owner password</h2>
     <p>Assalam o Alaikum${c.name ? ' ' + String(c.name).replace(/[<>&"]/g, '') : ''}, here is your code for Zynverix POS${c.restaurant ? ' at <b>' + String(c.restaurant).replace(/[<>&"]/g, '') + '</b>' : ''}:</p>
     <div style="font:800 34px monospace;letter-spacing:8px;background:#f6f4ff;border:2px dashed #c9c0ff;border-radius:12px;padding:16px;text-align:center">${otp}</div>
     <p>Type it on the POS screen. It works for 30 minutes.</p><p style="color:#6b6790;font-size:13px">If you did not ask for this, ignore this email. Nothing changes.</p>
     <p style="color:#6b6790;font-size:13px">Zynverix · pos.zynverix.com</p></div>`);
  if (!sent) notify(`Password reset code for ${c.restaurant || c.email} (email could not be sent)`, { restaurant: c.restaurant || '', email: c.email, phone: c.phone || '', code: otp });
  return { email_hint: maskEmail(c.email), sent };
}));
app.post('/api/reset/verify', limit(20), wrap((req) => {
  const r = resetRow(req.body?.c); if (r.status !== 'pending' || !r.otp) throw new E('Ask for a code first');
  if (r.tries >= 5) throw new E('Too many wrong codes. Start again from the POS.', 429);
  if (String(req.body?.otp || '').replace(/\D/g, '') !== r.otp) { Q('UPDATE owner_resets SET tries=tries+1 WHERE code=?').run(r.code); throw new E('That code is not right'); }
  const c = Q('SELECT email FROM customers WHERE id=?').get(r.customer_id); log(c.email, 'owner_reset_by_code', r.code, {});
  return { status: 'approved', pass: resetPass(r) };
}));
app.get('/api/admin/unlinked-pcs', wrap((req) => { asAdmin(req);
  return Q(`SELECT u.*, (SELECT 1 FROM device_links d WHERE d.device_id=u.device_id) linked FROM unlinked_pcs u ORDER BY asked_at DESC LIMIT 30`).all()
    .filter((u) => !u.linked && !Q('SELECT 1 FROM licenses WHERE device_id=?').get(u.device_id)).map((u) => ({ ...u, pc_code: u.device_id.slice(-6).toUpperCase() })); }));
app.post('/api/admin/unlinked-pcs/link', wrap((req) => { const a = asAdmin(req);
  const u = Q('SELECT * FROM unlinked_pcs WHERE device_id=?').get(str(req.body?.device_id)); if (!u) throw new E('PC not found');
  const c = Q('SELECT * FROM customers WHERE email=?').get(str(req.body?.email).toLowerCase()); if (!c) throw new E('No customer with that email. They must sign up first.');
  Q('INSERT INTO device_links(token, customer_id, device_id, device) VALUES (?,?,?,?)').run('AL-' + crypto.randomBytes(24).toString('hex'), c.id, u.device_id, u.device);
  log(a.email, 'pc_linked', null, { email: c.email, device: u.device }); return { ok: true };
}));
app.delete('/api/admin/customers/:id', wrap((req) => { const a = asAdmin(req);
  const c = Q('SELECT * FROM customers WHERE id=?').get(Number(req.params.id)); if (!c) throw new E('Customer not found', 404);
  if (str(req.body?.confirm).toLowerCase() !== c.email.toLowerCase()) throw new E('Type the customer email to confirm');
  db.exec('BEGIN');
  try {
    for (const t of ['licenses', 'payments', 'device_links', 'account_resets', 'owner_resets']) Q(`DELETE FROM ${t} WHERE customer_id=?`).run(c.id);
    Q(`DELETE FROM sessions WHERE kind='customer' AND ref_id=?`).run(c.id); Q('DELETE FROM connect_codes WHERE customer_id=?').run(c.id);
    Q('DELETE FROM signup_codes WHERE email=?').run(c.email); Q('DELETE FROM customers WHERE id=?').run(c.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  try { fs.rmSync(path.join(DATA, 'backups', String(Number(c.id))), { recursive: true, force: true }); } catch {}
  log(a.email, 'customer_deleted', null, { email: c.email, restaurant: c.restaurant }); return { ok: true };
}));
app.get('/api/admin/resets', wrap((req) => { asAdmin(req); // backup: codes stay visible here in case an email does not arrive
  const pos = Q(`SELECT r.code, r.device, r.status, r.otp, r.otp_at, c.name, c.email, c.phone, c.restaurant FROM owner_resets r JOIN customers c ON c.id=r.customer_id
    WHERE r.otp IS NOT NULL ORDER BY r.otp_at DESC LIMIT 50`).all().map((r) => ({ ...r, what: 'POS owner password', live: r.status === 'pending' && Date.now() - Date.parse(r.otp_at + 'Z') < 30 * 60000 }));
  const acc = Q(`SELECT r.otp, r.otp_at, r.used, c.name, c.email, c.phone, c.restaurant FROM account_resets r JOIN customers c ON c.id=r.customer_id ORDER BY r.otp_at DESC LIMIT 50`).all()
    .map((r) => ({ ...r, what: 'Zynverix account password', device: '', status: r.used ? 'used' : 'pending', live: !r.used && Date.now() - Date.parse(r.otp_at + 'Z') < 30 * 60000 }));
  return [...pos, ...acc].sort((a, b) => b.otp_at.localeCompare(a.otp_at)).slice(0, 60); }));
const payInfo = () => { const p = Q('SELECT * FROM plans WHERE active=1 ORDER BY sort, monthly_price').get() || {};
  return { monthly_price: p.monthly_price, lifetime_price: p.lifetime_price, instructions: getSet('manual_instructions') || '', whatsapp: getSet('contact_whatsapp') || '', account_url: `${(getSet('site_url') || '').replace(/\/$/, '')}/account.html` }; };
const linkRow = (token, deviceId) => { const l = token && Q('SELECT * FROM device_links WHERE token=?').get(str(token));
  if (!l || (deviceId && l.device_id !== str(deviceId))) throw new E('This PC is not signed in to a Zynverix account. Sign in again.', 401); return l; };
app.get('/api/connect/poll', limit(120), wrap((req) => {
  const r = connectRow(req.query.code);
  if (r.status !== 'approved') return { status: r.status };
  Q(`UPDATE connect_codes SET status='used' WHERE code=?`).run(r.code);
  return linkResult(Q('SELECT * FROM customers WHERE id=?').get(r.customer_id), r.device_id, r.device);
}));
// link a PC to an account and tell the POS who signed in (and whether a backup of their restaurant is kept online)
function linkResult(c, deviceId, device) {
  const token = 'AL-' + crypto.randomBytes(24).toString('hex');
  Q('INSERT INTO device_links(token, customer_id, device_id, device) VALUES (?,?,?,?)').run(token, c.id, deviceId, device || 'Restaurant PC');
  return { status: 'approved', account_token: token, name: c.name, email: c.email, phone: c.phone || '', restaurant: c.restaurant || '',
    trial_available: !Q(`SELECT 1 FROM licenses WHERE customer_id=? AND kind='trial'`).get(c.id), pay: payInfo(), backup: backupInfo(c.id) };
}
// "Sign in with email instead" right on the POS (no browser needed)
app.post('/api/connect/password', limit(10), wrap((req) => {
  const c = Q('SELECT * FROM customers WHERE email=?').get(str(req.body?.email).toLowerCase());
  if (!c || !check(String(req.body?.password || ''), c.password_hash)) throw new E('Wrong email or password', 401);
  if (!str(req.body?.device_id)) throw new E('Update Zynverix POS to sign in');
  log(c.email, 'pos_signin', str(req.body.device).slice(0, 80));
  return linkResult(c, str(req.body.device_id).slice(0, 80), str(req.body?.device).slice(0, 80));
}));
// ---- online backup: every restaurant's data is also kept here, so nothing is lost and it follows the account ----
const BACKUPS = path.join(DATA, 'backups'), KEEP = 10;
const backupDir = (cid) => path.join(BACKUPS, String(Number(cid)));
const backupFiles = (cid) => { try { return fs.readdirSync(backupDir(cid)).filter((f) => /^\d{8}-\d{6}\.db\.gz$/.test(f)).sort().reverse(); } catch { return []; } };
function backupInfo(cid) {
  const f = backupFiles(cid)[0]; if (!f) return null;
  let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(backupDir(cid), 'latest.json'), 'utf8')); } catch {}
  return { saved_at: meta.saved_at || fs.statSync(path.join(backupDir(cid), f)).mtime.toISOString(), restaurant: meta.restaurant || '', size: fs.statSync(path.join(backupDir(cid), f)).size };
}
const backupLink = (req) => linkRow(req.get('x-account-token'), req.get('x-device-id'));
app.post('/api/backup/upload', limit(30), express.raw({ type: 'application/octet-stream', limit: '80mb' }), wrap((req) => {
  const lk = backupLink(req), body = req.body;
  if (!Buffer.isBuffer(body) || body.length < 100 || body[0] !== 0x1f || body[1] !== 0x8b) throw new E('Not a backup file');
  const dir = backupDir(lk.customer_id); fs.mkdirSync(dir, { recursive: true });
  const name = new Date().toISOString().replace(/\D/g, '').slice(0, 8) + '-' + new Date().toISOString().replace(/\D/g, '').slice(8, 14) + '.db.gz';
  fs.writeFileSync(path.join(dir, name + '.part'), body); fs.renameSync(path.join(dir, name + '.part'), path.join(dir, name));
  const restaurant = decodeURIComponent(str(req.get('x-restaurant'))).slice(0, 80);
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ saved_at: new Date().toISOString(), restaurant, device: lk.device, device_id: lk.device_id }));
  for (const old of backupFiles(lk.customer_id).slice(KEEP)) { try { fs.unlinkSync(path.join(dir, old)); } catch {} }
  if (restaurant) Q(`UPDATE customers SET restaurant=? WHERE id=? AND (restaurant IS NULL OR restaurant='')`).run(restaurant, lk.customer_id);
  return { ok: true, saved_at: new Date().toISOString() };
}));
app.get('/api/backup/info', limit(60), wrap((req) => ({ backup: backupInfo(backupLink(req).customer_id) })));
app.get('/api/backup/latest', limit(10), (req, res) => {
  try { const lk = backupLink(req), f = backupFiles(lk.customer_id)[0];
    if (!f) return res.status(404).json({ error: 'No online backup yet' });
    res.type('application/octet-stream'); res.sendFile(path.join(backupDir(lk.customer_id), f));
  } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Server error' }); }
});
// the free 14-day trial, once per account, for the PC that signed in
app.post('/api/connect/trial', limit(10), wrap((req) => {
  const lk = linkRow(req.body?.account_token, req.body?.device_id), c = Q('SELECT * FROM customers WHERE id=?').get(lk.customer_id);
  if (Q(`SELECT 1 FROM licenses WHERE customer_id=? AND kind='trial'`).get(c.id)) throw new E('The free trial on this account was already used. Enter a license key instead.');
  const restaurant = str(req.body?.restaurant) || c.restaurant || '';
  const top = Q('SELECT code FROM plans WHERE active=1 ORDER BY sort DESC, monthly_price DESC').get();
  const lid = createKey(c.id, restaurant, top.code, 'trial', 'Free 14-day trial');
  const key = activateKey(Q('SELECT * FROM licenses WHERE id=?').get(lid), lk.device_id, lk.device);
  log(c.email, 'trial_started', lid, { device: lk.device });
  notify(`New free trial: ${restaurant || c.email}`, { restaurant, name: c.name, email: c.email, phone: c.phone || '', device: lk.device });
  const n = Q('SELECT * FROM licenses WHERE id=?').get(lid); return { key, kind: 'trial', plan: 'Free trial', expires_at: n.expires_at };
}));
app.post('/api/connect/approve', wrap((req) => {
  const c = asCustomer(req), b = req.body || {}, r = connectRow(b.code);
  if (r.status !== 'pending') throw new E('This PC is already connected');
  const restaurant = str(b.restaurant); if (restaurant && !str(c.restaurant)) Q('UPDATE customers SET restaurant=? WHERE id=?').run(restaurant, c.id);
  Q(`UPDATE connect_codes SET status='approved', customer_id=?, approved_at=datetime('now') WHERE code=?`).run(c.id, r.code);
  log(c.email, 'pc_connected', null, { device: r.device }); return { ok: true };
}));
app.post('/api/account/login', limit(10), wrap((req) => {
  const c = Q('SELECT * FROM customers WHERE email=?').get(str(req.body.email).toLowerCase());
  if (!c || !check(req.body.password, c.password_hash)) throw new E('Wrong email or password', 401);
  const t = tok(); Q('INSERT INTO sessions(token, kind, ref_id) VALUES (?,?,?)').run(t, 'customer', c.id); return { token: t };
}));
// forgot the Zynverix account password: a 6-digit code goes to the account's email (the one used to sign up)
app.post('/api/account/forgot', limit(5), wrap(async (req) => {
  const email = str(req.body?.email).toLowerCase(); if (!email.includes('@')) throw new E('Type the email you signed up with');
  const c = Q('SELECT * FROM customers WHERE email=?').get(email);
  if (c) {
    const r = Q('SELECT * FROM account_resets WHERE customer_id=?').get(c.id);
    if (!(r && !r.used && Date.now() - Date.parse(r.otp_at + 'Z') < 60000)) {
      const otp = String(crypto.randomInt(100000, 1000000));
      Q(`INSERT INTO account_resets(customer_id, otp) VALUES (?,?) ON CONFLICT(customer_id) DO UPDATE SET otp=excluded.otp, otp_at=datetime('now'), tries=0, used=0`).run(c.id, otp);
      log(c.email, 'account_reset_code_requested', null, {});
      const sent = await sendMail(c.email, `${otp} is your Zynverix account code`,
        `Assalam o Alaikum${c.name ? ' ' + c.name : ''},\n\nYour code to set a new password for your Zynverix account is:\n\n${otp}\n\nIt works for 30 minutes. If you did not ask for this, ignore this email; nothing changes.\n\nZynverix · pos.zynverix.com`,
        `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#17123a"><h2 style="margin:0 0 8px">Set a new password</h2>
         <p>Here is your code for your Zynverix account:</p><div style="font:800 34px monospace;letter-spacing:8px;background:#f6f4ff;border:2px dashed #c9c0ff;border-radius:12px;padding:16px;text-align:center">${otp}</div>
         <p>It works for 30 minutes.</p><p style="color:#6b6790;font-size:13px">If you did not ask for this, ignore this email. Nothing changes.</p><p style="color:#6b6790;font-size:13px">Zynverix · pos.zynverix.com</p></div>`);
      if (!sent) notify(`Account password code for ${c.email} (email could not be sent)`, { email: c.email, phone: c.phone || '', code: otp });
    }
  }
  return { ok: true, email_hint: maskEmail(email) }; // same answer whether or not the account exists
}));
app.post('/api/account/forgot/reset', limit(20), wrap((req) => {
  const c = Q('SELECT * FROM customers WHERE email=?').get(str(req.body?.email).toLowerCase());
  const r = c && Q('SELECT * FROM account_resets WHERE customer_id=?').get(c.id);
  if (!r || r.used || Date.now() - Date.parse(r.otp_at + 'Z') > 30 * 60000) throw new E('This code has run out. Ask for a new one.');
  if (r.tries >= 5) throw new E('Too many wrong codes. Ask for a new one.', 429);
  if (String(req.body?.code || '').replace(/\D/g, '') !== r.otp) { Q('UPDATE account_resets SET tries=tries+1 WHERE customer_id=?').run(c.id); throw new E('That code is not right'); }
  if (String(req.body?.password || '').length < 8) throw new E('Choose a password of at least 8 characters');
  Q('UPDATE customers SET password_hash=? WHERE id=?').run(hash(String(req.body.password)), c.id);
  Q('UPDATE account_resets SET used=1 WHERE customer_id=?').run(c.id);
  Q(`DELETE FROM sessions WHERE kind='customer' AND ref_id=?`).run(c.id); // sign out everywhere else
  log(c.email, 'account_password_reset', null, {});
  const t = tok(); Q('INSERT INTO sessions(token, kind, ref_id) VALUES (?,?,?)').run(t, 'customer', c.id); return { token: t };
}));
app.get('/api/account', wrap((req) => {
  const c = asCustomer(req);
  return { customer: { name: c.name, email: c.email, phone: c.phone, restaurant: c.restaurant },
    licenses: Q('SELECT l.*, p.name AS plan_name FROM licenses l JOIN plans p ON p.code=l.plan WHERE customer_id=? ORDER BY created_at DESC').all(c.id),
    payments: Q(`SELECT id, license_id, plan, cycle, amount, currency, gateway, status, created_at, paid_at, CASE WHEN status='pending' THEN token END token FROM payments WHERE customer_id=? ORDER BY id DESC`).all(c.id) };
}));
app.post('/api/account/logout', wrap((req) => { Q('DELETE FROM sessions WHERE token=?').run((req.headers.authorization || '').replace('Bearer ', '')); return { ok: true }; }));

// admin console
app.post('/api/admin/login', limit(10), wrap((req) => {
  const a = Q('SELECT * FROM admins WHERE email=?').get(str(req.body.email).toLowerCase());
  if (!a || !check(req.body.password, a.password_hash)) throw new E('Wrong email or password', 401);
  const t = tok(); Q('INSERT INTO sessions(token, kind, ref_id) VALUES (?,?,?)').run(t, 'admin', a.id); log(a.email, 'admin_login'); return { token: t };
}));
app.get('/api/admin/overview', wrap((req) => {
  asAdmin(req);
  const lic = Q(`SELECT l.*, p.monthly_price, p.yearly_price FROM licenses l JOIN plans p ON p.code=l.plan`).all();
  const active = lic.filter((l) => l.status === 'active' && l.activated_at && Date.parse(l.expires_at) > Date.now());
  const mrr = active.filter((l) => ['monthly', 'yearly'].includes(l.kind)).reduce((a, l) => a + (l.kind === 'yearly' ? l.yearly_price / 12 : l.monthly_price), 0);
  const soon = active.filter((l) => Date.parse(l.expires_at) - Date.now() < 14 * 864e5).map((l) => ({ id: l.id, restaurant: l.restaurant, plan: l.plan, expires_at: l.expires_at }));
  const month = new Date().toISOString().slice(0, 7);
  const rev = Q(`SELECT COALESCE(SUM(amount),0) v, COUNT(*) n FROM payments WHERE status='paid' AND strftime('%Y-%m', paid_at)=?`).get(month);
  const byPlan = {}; active.forEach((l) => (byPlan[l.plan] = (byPlan[l.plan] || 0) + 1));
  return { customers: Q('SELECT COUNT(*) c FROM customers').get().c, active: active.length, expired: lic.filter((l) => l.status === 'active' && l.activated_at && Date.parse(l.expires_at) <= Date.now()).length, unused: lic.filter((l) => !l.activated_at && l.status === 'active').length,
    revoked: lic.filter((l) => l.status === 'revoked').length, mrr: Math.round(mrr), revenue_month: rev.v, payments_month: rev.n, by_plan: byPlan, expiring_soon: soon,
    recent: Q(`SELECT p.*, c.restaurant, c.email FROM payments p JOIN customers c ON c.id=p.customer_id ORDER BY p.id DESC LIMIT 10`).all(),
    events: Q('SELECT * FROM events ORDER BY id DESC LIMIT 20').all(), gateway: getSet('gateway'), pending: Q(`SELECT COUNT(*) n FROM payments WHERE status='pending' AND gateway='manual'`).get().n };
}));
app.get('/api/admin/customers', wrap((req) => { asAdmin(req); return Q(`SELECT c.id, c.name, c.email, c.phone, c.restaurant, c.city, c.created_at, (SELECT COUNT(*) FROM licenses WHERE customer_id=c.id) licenses,
  (SELECT COALESCE(SUM(amount),0) FROM payments WHERE customer_id=c.id AND status='paid') paid FROM customers c ORDER BY c.id DESC`).all(); }));
app.get('/api/admin/licenses', wrap((req) => { asAdmin(req); return Q(`SELECT l.id, l.restaurant, l.plan, l.cycle, l.kind, l.code, l.activated_at, l.device_name, l.status, l.expires_at, l.note, l.created_at, l.updated_at, c.email, c.name, c.phone, l.key
  FROM licenses l JOIN customers c ON c.id=l.customer_id ORDER BY l.created_at DESC`).all(); }));
// manual payments (bank transfer, JazzCash, Easypaisa): confirm when the money has arrived, which issues or extends the license
app.post('/api/admin/payments/:id/mark-paid', wrap((req) => { const a = asAdmin(req); const p = Q('SELECT * FROM payments WHERE id=?').get(Number(req.params.id));
  if (!p) throw new E('Payment not found', 404); if (p.status === 'paid') throw new E('This payment is already marked paid');
  const note = str(req.body?.note) || 'manual payment confirmed'; Q('UPDATE payments SET note=? WHERE id=?').run(note, p.id);
  const lid = markPaid(p.id, note); log(a.email, 'payment_confirmed', 'ZP-' + p.id, { license: lid, note }); return { ok: true, license_id: lid }; }));
app.post('/api/admin/payments/:id/cancel', wrap((req) => { const a = asAdmin(req); const p = Q('SELECT * FROM payments WHERE id=?').get(Number(req.params.id));
  if (!p || p.status !== 'pending') throw new E('Only a waiting payment can be cancelled'); Q(`UPDATE payments SET status='failed', note=? WHERE id=?`).run(str(req.body?.note) || 'cancelled', p.id);
  log(a.email, 'payment_cancelled', 'ZP-' + p.id); return { ok: true }; }));
app.get('/api/admin/payments', wrap((req) => { asAdmin(req); return Q(`SELECT p.id, p.license_id, p.plan, p.cycle, p.amount, p.currency, p.gateway, p.tracker, p.status, p.created_at, p.paid_at, p.note, c.restaurant, c.email, c.phone, c.name
  FROM payments p JOIN customers c ON c.id=p.customer_id ORDER BY p.id DESC LIMIT 500`).all(); }));
// issue a license by hand (bank transfer, cash, a free pilot): records a manual payment too
app.post('/api/admin/licenses', wrap((req) => {
  const a = asAdmin(req), b = req.body || {};
  const email = str(b.email).toLowerCase(); if (!email.includes('@')) throw new E('Enter the customer email');
  if (!str(b.restaurant)) b.restaurant = Q('SELECT restaurant FROM customers WHERE email=?').get(email)?.restaurant || '';
  const plan = planRow(b.plan), kind = b.kind === 'lifetime' ? 'lifetime' : 'monthly';
  let c = Q('SELECT * FROM customers WHERE email=?').get(email);
  if (!c) c = Q('SELECT * FROM customers WHERE id=?').get(Number(Q('INSERT INTO customers(name, email, phone, restaurant, password_hash) VALUES (?,?,?,?,?)')
    .run(str(b.name) || str(b.restaurant), email, str(b.phone), str(b.restaurant), hash(tok())).lastInsertRowid));
  const lid = createKey(c.id, str(b.restaurant), plan.code, kind, str(b.note) || 'Issued by Zynverix');
  if (Number(b.amount) > 0) Q(`INSERT INTO payments(customer_id, license_id, plan, cycle, amount, gateway, token, status, paid_at, note) VALUES (?,?,?,?,?, 'manual', ?, 'paid', datetime('now'), ?)`)
    .run(c.id, lid, plan.code, kind, Number(b.amount), tok(), str(b.note) || 'manual');
  log(a.email, 'license_issued', lid, { plan: plan.code, kind, amount: b.amount });
  return Q('SELECT * FROM licenses WHERE id=?').get(lid);
}));
app.put('/api/admin/licenses/:id', wrap((req) => {
  const a = asAdmin(req), b = req.body || {};
  const l = Q('SELECT * FROM licenses WHERE id=?').get(req.params.id); if (!l) throw new E('License not found', 404);
  if (b.action === 'extend' && !l.activated_at) throw new E('This key is not in use yet; its time starts when it is entered');
  if (b.action === 'extend') { const days = parseInt(b.days, 10); if (!(days > 0 && days <= 1100)) throw new E('Days must be 1 to 1100');
    const base = Date.parse(l.expires_at) > Date.now() ? Date.parse(l.expires_at) : Date.now(); Q('UPDATE licenses SET expires_at=? WHERE id=?').run(new Date(base + days * 864e5).toISOString(), l.id); }
  else if (b.action === 'plan') { planRow(b.plan); Q('UPDATE licenses SET plan=? WHERE id=?').run(b.plan, l.id); }
  else if (b.action === 'revoke') Q(`UPDATE licenses SET status='revoked' WHERE id=?`).run(l.id);
  else if (b.action === 'restore') Q(`UPDATE licenses SET status='active' WHERE id=?`).run(l.id);
  else if (b.action === 'note') Q('UPDATE licenses SET note=? WHERE id=?').run(str(b.note), l.id);
  else if (b.action === 'move') Q('UPDATE licenses SET device_id=NULL, device_name=NULL WHERE id=?').run(l.id); // the key can be entered on a new PC (time keeps running)
  else throw new E('Unknown action');
  signLicense(l.id);
  log(a.email, 'license_' + b.action, l.id, b);
  return Q('SELECT * FROM licenses WHERE id=?').get(l.id);
}));
app.get('/api/admin/plans', wrap((req) => { asAdmin(req); return Q('SELECT * FROM plans ORDER BY sort').all().map((p) => ({ ...p, features: JSON.parse(p.features), limits: JSON.parse(p.limits), highlights: JSON.parse(p.highlights || '[]') })); }));
app.put('/api/admin/plans/:code', wrap((req) => {
  const a = asAdmin(req), b = req.body || {}; const p = planRow(req.params.code);
  const feats = Array.isArray(b.features) ? b.features.filter((f) => ALL.includes(f)) : p.features;
  Q('UPDATE plans SET name=?, tagline=?, monthly_price=?, yearly_price=?, lifetime_price=?, features=?, limits=?, highlights=?, active=? WHERE code=?').run(str(b.name) || p.name, str(b.tagline ?? p.tagline),
    Number(b.monthly_price ?? p.monthly_price), Number(b.yearly_price ?? p.yearly_price), Number(b.lifetime_price ?? p.lifetime_price), JSON.stringify(feats), JSON.stringify(b.limits || p.limits), JSON.stringify(b.highlights || p.highlights),
    b.active === undefined ? p.active : (b.active ? 1 : 0), p.code);
  Q(`SELECT id FROM licenses WHERE plan=? AND status='active'`).all(p.code).forEach((l) => signLicense(l.id)); // existing customers get the new features on their next check
  log(a.email, 'plan_changed', p.code, b);
  return planRow(p.code);
}));
app.get('/api/admin/settings', wrap((req) => { asAdmin(req); return { gateway: getSet('gateway'), contact_email: getSet('contact_email') || 'info@zynverix.com', contact_whatsapp: getSet('contact_whatsapp') || '', google_client_id: getSet('google_client_id') || '', manual_instructions: getSet('manual_instructions') || '', notify_url: getSet('notify_url') || '', safepay_env: getSet('safepay_env'), safepay_api_key: getSet('safepay_api_key'),
  safepay_secret_set: !!getSet('safepay_secret'), site_url: getSet('site_url'), grace_days: String(graceDays()), mail_ready: !!mailToken(), mail_mailbox: getSet('mail_mailbox') || '', public_key: PUBLIC_KEY }; }));
app.put('/api/admin/settings', wrap((req) => {
  const a = asAdmin(req), b = req.body || {};
  if (b.gateway && !['off', 'manual', 'test', 'safepay'].includes(b.gateway)) throw new E('Unknown payment mode');
  for (const k of ['gateway', 'safepay_env', 'safepay_api_key', 'site_url', 'contact_email', 'contact_whatsapp', 'manual_instructions', 'notify_url', 'google_client_id', 'grace_days', 'mail_mailbox']) if (b[k] !== undefined) setSet(k, str(b[k]));
  if (str(b.safepay_secret)) setSet('safepay_secret', str(b.safepay_secret));
  if (str(b.mail_token)) setSet('mail_token', str(b.mail_token));
  safepayClient = null; log(a.email, 'settings_changed', null, { ...b, safepay_secret: b.safepay_secret ? '(set)' : undefined, mail_token: b.mail_token ? '(set)' : undefined });
  return { ok: true };
}));
app.post('/api/admin/password', wrap((req) => {
  const a = asAdmin(req); if (str(req.body.password).length < 10) throw new E('Use at least 10 characters');
  Q('UPDATE admins SET password_hash=? WHERE id=?').run(hash(req.body.password), a.id); log(a.email, 'admin_password_changed'); return { ok: true };
}));

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
// the in-browser demo of the POS (built with pos/demo/build.py, copied here by scripts/release.js)
app.use('/demo', express.static(path.join(__dirname, 'demo')));
app.listen(PORT, () => console.log(`Zynverix portal on http://localhost:${PORT}`));
