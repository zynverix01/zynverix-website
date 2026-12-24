// Zynverix POS — business logic and API routes.
// Shared by the Node server (server.js, node:sqlite) and the browser demo (sql.js).
// The `db` passed in needs: exec(sql) and prepare(sql) -> { get(...p), all(...p), run(...p) -> { lastInsertRowid } }.
(function (root) {
  const ROLES = ['admin', 'manager', 'cashier', 'waiter', 'delivery', 'rider', 'kitchen', 'warehouse'];
  const ORDER_TYPES = ['dine_in', 'takeaway', 'delivery'];
  const PAY_METHODS = ['cash', 'card', 'online', 'split'];
  const BOARD_STATUSES = ['preparing', 'ready', 'out_for_delivery', 'delivered'];
  const EXPENSE_CATS = ['Rent', 'Electricity', 'Gas', 'Water', 'Internet & Phone', 'Maintenance', 'Cleaning', 'Packaging', 'Marketing', 'Fuel', 'Other'];

  class HttpError extends Error { constructor(message, status = 400, code) { super(message); this.status = status; this.code = code; } }
  const fail = (msg, status, code) => { throw new HttpError(msg, status, code); };
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
  const num = (v, name, { min = 0, allowZero = true } = {}) => {
    const n = Number(v);
    if (v === '' || v === null || v === undefined || !Number.isFinite(n) || n < min || (!allowZero && n === 0)) fail(`${name} must be a valid number`);
    return n;
  };
  const str = (v) => (v === undefined || v === null ? null : String(v).trim() || null);
  const isMonth = (m) => /^\d{4}-\d{2}$/.test(m || '');
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

  // ---------------------------------------------------------------- schema
  const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, full_name TEXT NOT NULL,
    password_hash TEXT NOT NULL, role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'General',
    price REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, order_type TEXT NOT NULL, table_no INTEGER,
    customer_name TEXT, customer_phone TEXT, customer_address TEXT, status TEXT NOT NULL DEFAULT 'open',
    board_status TEXT, rider_name TEXT,
    subtotal REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0, tax REAL NOT NULL DEFAULT 0, delivery_charges REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0, payment_method TEXT, paid_cash REAL NOT NULL DEFAULT 0, paid_card REAL NOT NULL DEFAULT 0,
    paid_online REAL NOT NULL DEFAULT 0, cash_received REAL, change_given REAL, note TEXT, created_by INTEGER, closed_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), closed_at TEXT);
  CREATE TABLE IF NOT EXISTS order_items (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, item_id INTEGER, item_code TEXT,
    item_name TEXT NOT NULL, price REAL NOT NULL, qty INTEGER NOT NULL, line_total REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS wh_items (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'General',
    unit TEXT NOT NULL DEFAULT 'kg', min_qty REAL NOT NULL DEFAULT 0, qty REAL NOT NULL DEFAULT 0, avg_cost REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS wh_moves (id INTEGER PRIMARY KEY AUTOINCREMENT, wh_item_id INTEGER NOT NULL, move_type TEXT NOT NULL,
    qty REAL NOT NULL, unit_cost REAL NOT NULL, total_cost REAL NOT NULL, supplier TEXT, note TEXT, created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS employees (id INTEGER PRIMARY KEY AUTOINCREMENT, full_name TEXT NOT NULL, position TEXT, phone TEXT, cnic TEXT,
    monthly_salary REAL NOT NULL DEFAULT 0, join_date TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS salary_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id INTEGER NOT NULL, month TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0, bonus REAL NOT NULL DEFAULT 0, deduction REAL NOT NULL DEFAULT 0, method TEXT NOT NULL DEFAULT 'cash',
    note TEXT, created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, exp_date TEXT NOT NULL, category TEXT NOT NULL, description TEXT,
    amount REAL NOT NULL, method TEXT NOT NULL DEFAULT 'cash', created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS cash_days (day TEXT PRIMARY KEY, opening_cash REAL NOT NULL DEFAULT 0, counted_cash REAL, note TEXT,
    closed_by INTEGER, closed_at TEXT);
  CREATE TABLE IF NOT EXISTS stations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kitchen TEXT NOT NULL DEFAULT 'Main kitchen',
    printer_ip TEXT, printer_port INTEGER NOT NULL DEFAULT 9100, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS kots (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, station_id INTEGER NOT NULL, revision INTEGER NOT NULL,
    kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', created_by INTEGER, accepted_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), accepted_at TEXT, ready_at TEXT, done_at TEXT);
  CREATE TABLE IF NOT EXISTS kot_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, kot_id INTEGER NOT NULL, order_item_id INTEGER NOT NULL, action TEXT NOT NULL,
    qty INTEGER NOT NULL, item_name TEXT NOT NULL, name_ur TEXT, modifiers TEXT, note TEXT);
  CREATE TABLE IF NOT EXISTS print_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, kot_id INTEGER NOT NULL, station_id INTEGER NOT NULL, printer TEXT,
    status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, error TEXT, copy_of INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), updated_at TEXT);
  CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    user_id INTEGER, user_name TEXT, action TEXT NOT NULL, entity TEXT, entity_id INTEGER, details TEXT, reason TEXT, approver_id INTEGER, approver_name TEXT);
  CREATE TABLE IF NOT EXISTS refunds (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, amount REAL NOT NULL, tax REAL NOT NULL DEFAULT 0,
    method TEXT NOT NULL, reason TEXT NOT NULL, lines TEXT, created_by INTEGER, approved_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS locations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL, note TEXT,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE IF NOT EXISTS stock (location_id INTEGER NOT NULL, wh_item_id INTEGER NOT NULL, qty REAL NOT NULL DEFAULT 0, PRIMARY KEY (location_id, wh_item_id));
  CREATE TABLE IF NOT EXISTS transfers (id INTEGER PRIMARY KEY AUTOINCREMENT, from_location_id INTEGER NOT NULL, to_location_id INTEGER NOT NULL,
    wh_item_id INTEGER NOT NULL, qty_sent REAL NOT NULL, qty_received REAL, unit_cost REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'sent',
    note TEXT, receive_note TEXT, sent_by INTEGER, received_by INTEGER, sent_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), received_at TEXT);
  CREATE TABLE IF NOT EXISTS pipelines (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT, graph TEXT,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), updated_at TEXT);
  CREATE TABLE IF NOT EXISTS recipe_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, wh_item_id INTEGER NOT NULL, qty REAL NOT NULL,
    modifier_group TEXT, modifier_name TEXT);
  CREATE INDEX IF NOT EXISTS idx_transfers_to ON transfers(to_location_id, status);
  CREATE INDEX IF NOT EXISTS idx_recipe_item ON recipe_lines(item_id);
  CREATE TABLE IF NOT EXISTS pra_invoices (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, refund_id INTEGER, usin TEXT NOT NULL, invoice_type INTEGER NOT NULL,
    payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', pra_invoice_no TEXT, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, response TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), sent_at TEXT, next_try_at TEXT);
  CREATE TABLE IF NOT EXISTS rider_locations (user_id INTEGER PRIMARY KEY, lat REAL, lng REAL, accuracy REAL, at TEXT);
  CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
  CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
  CREATE INDEX IF NOT EXISTS idx_kots_status ON kots(status, station_id);
  CREATE INDEX IF NOT EXISTS idx_kots_order ON kots(order_id);
  CREATE INDEX IF NOT EXISTS idx_kotl_kot ON kot_lines(kot_id);
  CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
  CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds(order_id);
  CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
  CREATE INDEX IF NOT EXISTS idx_oi_order ON order_items(order_id);
  CREATE INDEX IF NOT EXISTS idx_moves_created ON wh_moves(created_at);
  CREATE INDEX IF NOT EXISTS idx_sal_month ON salary_payments(month);
  CREATE INDEX IF NOT EXISTS idx_exp_date ON expenses(exp_date);`;

  function createApi(rawDb, opts) {
    // statement cache + parameter cleaning (undefined -> null, boolean -> 0/1)
    const cache = new Map();
    const clean = (a) => a.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));
    const S = (sql) => {
      let st = cache.get(sql);
      if (!st) { st = rawDb.prepare(sql); cache.set(sql, st); }
      return { get: (...a) => st.get(...clean(a)), all: (...a) => st.all(...clean(a)), run: (...a) => st.run(...clean(a)) };
    };
    const exec = (sql) => rawDb.exec(sql);
    const tx = (fn) => { exec('BEGIN'); try { const r = fn(); exec('COMMIT'); return r; } catch (e) { exec('ROLLBACK'); throw e; } };

    // ---- migrate version-1 databases (tables had CHECK constraints for 2 roles / 2 order types)
    function migrate() {
      const old = (t) => (S(`SELECT sql FROM sqlite_master WHERE type='table' AND name=?`).get(t) || {}).sql || '';
      const needs = ['users', 'orders'].filter((t) => /CHECK\s*\(/i.test(old(t)));
      if (!needs.length) return;
      exec('PRAGMA foreign_keys=OFF'); exec('PRAGMA legacy_alter_table=ON');
      tx(() => {
        for (const t of [...needs, ...(needs.includes('orders') ? ['order_items'] : [])]) {
          exec(`ALTER TABLE ${t} RENAME TO ${t}_v1`);
        }
        exec(SCHEMA);
        for (const t of [...needs, ...(needs.includes('orders') ? ['order_items'] : [])]) {
          const newCols = S(`SELECT name FROM pragma_table_info('${t}')`).all().map((c) => c.name);
          const oldCols = S(`SELECT name FROM pragma_table_info('${t}_v1')`).all().map((c) => c.name);
          const cols = newCols.filter((c) => oldCols.includes(c)).join(',');
          exec(`INSERT INTO ${t}(${cols}) SELECT ${cols} FROM ${t}_v1`);
          exec(`DROP TABLE ${t}_v1`);
        }
        exec(`UPDATE orders SET paid_cash = total WHERE status='paid' AND payment_method='cash' AND paid_cash=0`);
        exec(`UPDATE orders SET paid_card = total WHERE status='paid' AND payment_method='card' AND paid_card=0`);
        exec(`UPDATE orders SET paid_online = total WHERE status='paid' AND payment_method='online' AND paid_online=0`);
      });
      cache.clear();
    }
    const hasTable = !!S(`SELECT name FROM sqlite_master WHERE type='table' AND name='orders'`).get();
    if (hasTable) migrate();
    exec(SCHEMA);
    // v3 columns (added in place so older databases upgrade automatically)
    const NEW_COLS = {
      users: { pin_hash: 'TEXT', station_id: 'INTEGER' },
      stations: { location_id: 'INTEGER' },
      wh_moves: { location_id: 'INTEGER', to_location_id: 'INTEGER', transfer_id: 'INTEGER', order_id: 'INTEGER', ref: 'TEXT' },
      items: { name_ur: 'TEXT', station_id: 'INTEGER', sold_out: 'INTEGER NOT NULL DEFAULT 0', modifiers: 'TEXT' },
      orders: { token_no: 'INTEGER', refunded: 'REAL NOT NULL DEFAULT 0', refunded_tax: 'REAL NOT NULL DEFAULT 0',
        print_count: 'INTEGER NOT NULL DEFAULT 0', version: 'INTEGER NOT NULL DEFAULT 1', channel: "TEXT NOT NULL DEFAULT 'pos'", public_token: 'TEXT',
        accept_status: 'TEXT', accepted_at: 'TEXT', reject_reason: 'TEXT', rider_id: 'INTEGER', customer_lat: 'REAL', customer_lng: 'REAL', picked_up_at: 'TEXT', delivered_at: 'TEXT', pra_status: 'TEXT', pra_invoice_no: 'TEXT', waiter_id: 'INTEGER', car_no: 'TEXT', takeaway_mode: 'TEXT' },
      order_items: { modifiers: 'TEXT', note: 'TEXT', sent_qty: 'INTEGER NOT NULL DEFAULT 0', status: "TEXT NOT NULL DEFAULT 'active'",
        station_id: 'INTEGER', refunded_qty: 'INTEGER NOT NULL DEFAULT 0', void_reason: 'TEXT', created_by: 'INTEGER' },
    };
    for (const [t, cols] of Object.entries(NEW_COLS)) {
      const have = S(`SELECT name FROM pragma_table_info('${t}')`).all().map((c) => c.name);
      for (const [c, def] of Object.entries(cols)) if (!have.includes(c)) exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);
    }
    exec('CREATE INDEX IF NOT EXISTS idx_orders_token ON orders(public_token)');
    cache.clear();
    if (S('SELECT COUNT(*) c FROM stations').get().c === 0) S(`INSERT INTO stations(name, kitchen) VALUES ('Main kitchen','Main kitchen')`).run();
    // v4: stock moves into locations. Existing stock goes to "Main store"; stations draw from "Main kitchen store".
    if (S('SELECT COUNT(*) c FROM locations').get().c === 0) {
      const hadStock = S('SELECT COUNT(*) c FROM wh_items').get().c > 0;
      const main = Number(S(`INSERT INTO locations(name, kind, note) VALUES ('Main store','warehouse',?)`).run(hadStock ? 'Created automatically for existing stock' : null).lastInsertRowid);
      const kit = Number(S(`INSERT INTO locations(name, kind) VALUES ('Main kitchen store','kitchen')`).run().lastInsertRowid);
      S(`INSERT INTO stock(location_id, wh_item_id, qty) SELECT ?, id, qty FROM wh_items WHERE qty!=0`).run(main);
      S('UPDATE wh_moves SET location_id=? WHERE location_id IS NULL').run(main);
      S('UPDATE stations SET location_id=? WHERE location_id IS NULL').run(kit);
    }

    // no automatic admin account: the first-run setup wizard creates the owner (POST /api/public/setup)

    // ---------------------------------------------------------------- helpers
    // restaurant brand colours (the owner picks them in the setup wizard or Settings > Branding)
    const HEX = /^#[0-9a-f]{6}$/i;
    const checkTheme = (b) => { for (const k of ['theme_primary', 'theme_sidebar', 'theme_highlight', 'theme_accent']) if (b[k] !== undefined && !HEX.test(String(b[k]))) fail('Colours must look like #1f3fa6'); };
    const themeOf = (s) => ({ primary: s.theme_primary, sidebar: s.theme_sidebar, highlight: s.theme_highlight, accent: s.theme_accent });
    const SETTING_DEFAULTS = {
      restaurant_name: 'My Restaurant', address: '', code_prefix: 'ITM', logo: '', phone: '',
      theme_preset: 'zynverix', theme_primary: '#4b2fe0', theme_sidebar: '#17123a', theme_highlight: '#2ee6a6', theme_accent: '#ff7a45', branding_set: '0', table_count: 10, tax_percent: 0,
      delivery_charges: 0, currency: 'Rs', receipt_footer: 'Thank you! Please visit again.', cashier_discount_pct: 10, kds_late_min: 15, qr_ordering_on: '1', online_ordering_on: '0', public_url: '', tax_percent_card: '',
      pra_enabled: '0', pra_mode: 'device', pra_env: 'sandbox', pra_pos_id: '', pra_token: '', pra_pct_code: '',
    };
    const NUMERIC_SETTINGS = ['table_count', 'tax_percent', 'delivery_charges', 'cashier_discount_pct', 'kds_late_min'];
    function settings() {
      const s = { ...SETTING_DEFAULTS };
      S('SELECT key, value FROM settings').all().forEach((r) => { if (r.key in s) s[r.key] = r.value; });
      NUMERIC_SETTINGS.forEach((k) => (s[k] = Number(s[k]) || 0));
      return s;
    }
    const today = () => S(`SELECT date('now','localtime') d`).get().d;
    const thisMonth = () => today().slice(0, 7);
    const pubUser = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role, active: u.active, created_at: u.created_at, has_pin: !!u.pin_hash, station_id: u.station_id || null });

    // ---------------------------------------------------------------- roles, approvals, audit
    const MGR = ['admin', 'manager'];
    const isMgr = (me) => MGR.includes(me.role);
    function audit(me, action, entity, entityId, details, extra = {}) {
      S(`INSERT INTO audit_log(user_id, user_name, action, entity, entity_id, details, reason, approver_id, approver_name) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(me ? me.id : null, me ? me.full_name : 'system', action, entity || null, entityId || null,
          details === undefined ? null : JSON.stringify(details), extra.reason || null, extra.approver ? extra.approver.id : null, extra.approver ? extra.approver.full_name : null);
    }
    // Manager / owner approval. A manager acting themselves is approved; anyone else needs a manager PIN on the same screen.
    function approve(me, body, what, { needReason = true } = {}) {
      const a = body.approval || {};
      const reason = str(a.reason) || str(body.reason);
      if (isMgr(me)) { if (needReason && !reason) fail(`A reason is needed to ${what}`, 400, 'REASON'); return { approver: me, reason }; }
      if (!a.pin) fail(`Manager approval is needed to ${what}`, 403, 'APPROVAL');
      const m = S(`SELECT * FROM users WHERE active=1 AND role IN ('admin','manager') AND pin_hash IS NOT NULL`).all()
        .find((u) => opts.verifyPassword(String(a.pin), u.pin_hash));
      if (!m) { audit(me, 'approval_failed', null, null, { what }); fail('Wrong manager PIN', 403, 'APPROVAL'); }
      if (needReason && !reason) fail(`A reason is needed to ${what}`, 400, 'APPROVAL');
      return { approver: m, reason };
    }

    // ---------------------------------------------------------------- menu options (modifiers)
    // item.modifiers = [{ name, required, max, options: [{ name, price }] }]   (max 0 = any number)
    function parseGroups(v) {
      if (v === undefined || v === null || v === '') return [];
      const g = typeof v === 'string' ? JSON.parse(v) : v;
      if (!Array.isArray(g)) fail('Options must be a list');
      return g.map((x) => {
        if (!str(x.name)) fail('Each option group needs a name');
        const options = (x.options || []).map((o) => ({ name: str(o.name) || fail('Each option needs a name'), price: r2(num(o.price || 0, 'Option price')) }));
        if (!options.length) fail(`Option group "${x.name}" has no choices`);
        return { name: str(x.name), required: !!x.required, max: Math.max(0, parseInt(x.max, 10) || 0), options };
      });
    }
    function pickModifiers(item, chosen) {
      const groups = item.modifiers ? JSON.parse(item.modifiers) : [];
      const out = [];
      for (const c of chosen || []) {
        const g = groups.find((x) => x.name === c.group); if (!g) fail(`"${c.group}" is not an option of ${item.name}`);
        const o = g.options.find((x) => x.name === (c.name || c.option)); if (!o) fail(`"${c.name || c.option}" is not a choice for ${g.name}`);
        out.push({ group: g.name, name: o.name, price: o.price });
      }
      for (const g of groups) {
        const n = out.filter((x) => x.group === g.name).length;
        if (g.required && n === 0) fail(`Choose ${g.name} for ${item.name}`);
        if (g.max && n > g.max) fail(`Choose at most ${g.max} for ${g.name}`);
      }
      return out;
    }
    const modText = (m) => (m ? JSON.parse(m) : []).map((x) => x.name).join(', ');

    // ---------------------------------------------------------------- orders
    const defaultStation = () => (S('SELECT id FROM stations WHERE active=1 ORDER BY id LIMIT 1').get() || {}).id;
    function readyQtyByLine(orderId) {
      const r = {};
      S(`SELECT kl.order_item_id id, SUM(kl.qty) q FROM kot_lines kl JOIN kots k ON k.id=kl.kot_id
         WHERE k.order_id=? AND kl.action='ADD' AND k.status IN ('ready','done') GROUP BY kl.order_item_id`).all(orderId).forEach((x) => (r[x.id] = x.q));
      return r;
    }
    function kitchenStatus(orderId) {
      const lines = S(`SELECT id, qty, sent_qty FROM order_items WHERE order_id=? AND status='active' AND sent_qty>0`).all(orderId);
      if (!lines.length) return 'none';
      const ready = readyQtyByLine(orderId);
      const done = lines.filter((l) => (ready[l.id] || 0) >= l.qty).length;
      if (done === lines.length) return 'ready';
      if (done > 0 || Object.keys(ready).length) return 'partial';
      const busy = S(`SELECT COUNT(*) n FROM kots WHERE order_id=? AND status IN ('accepted','preparing')`).get(orderId).n;
      return busy ? 'preparing' : 'sent';
    }
    function loadOrder(id) {
      const o = S(`SELECT o.*, u.full_name AS created_by_name, c.full_name AS closed_by_name, w.full_name AS waiter_name FROM orders o
                   LEFT JOIN users u ON u.id=o.created_by LEFT JOIN users c ON c.id=o.closed_by LEFT JOIN users w ON w.id=o.waiter_id WHERE o.id=?`).get(id);
      if (!o) return null;
      o.items = S(`SELECT oi.*, i.name_ur, st.name AS station_name FROM order_items oi LEFT JOIN items i ON i.id=oi.item_id
                   LEFT JOIN stations st ON st.id=oi.station_id WHERE order_id=? ORDER BY oi.id`).all(id)
        .map((l) => ({ ...l, modifiers: l.modifiers ? JSON.parse(l.modifiers) : [] }));
      o.refunds = S(`SELECT r.*, u.full_name AS created_by_name, a.full_name AS approved_by_name FROM refunds r LEFT JOIN users u ON u.id=r.created_by
                     LEFT JOIN users a ON a.id=r.approved_by WHERE order_id=? ORDER BY r.id`).all(id);
      o.kots = S(`SELECT k.id, k.revision, k.kind, k.status, k.created_at, st.name AS station FROM kots k JOIN stations st ON st.id=k.station_id
                  WHERE order_id=? ORDER BY k.id`).all(id);
      o.kitchen_status = kitchenStatus(id);
      return o;
    }
    const canHandleType = (role, type) =>
      MGR.includes(role) || ['cashier', 'waiter'].includes(role) || (role === 'delivery' && type !== 'dine_in');
    // the waiter who serves the table (picked by the cashier); a waiter who takes the order is the waiter
    const waiterFor = (me, body, current = null) => {
      if (me.role === 'waiter') return me.id;
      if (body.waiter_id === undefined) return current;
      if (body.waiter_id === null || body.waiter_id === '') return null;
      const w = S(`SELECT id FROM users WHERE id=? AND active=1`).get(Number(body.waiter_id)); if (!w) fail('Choose a waiter from the list');
      return w.id;
    };
    const carNo = (v) => String(str(v) || '').toUpperCase().replace(/\s+/g, ' ').slice(0, 20);
    function getOrderFor(me, id) {
      const o = loadOrder(Number(id));
      if (!o) fail('Order not found', 404);
      if (!canHandleType(me.role, o.order_type)) fail('You cannot open this order', 403);
      return o;
    }
    function recalcTotals(orderId, discount, orderType) {
      const s = settings();
      const subtotal = r2(S(`SELECT COALESCE(SUM(line_total),0) v FROM order_items WHERE order_id=? AND status='active'`).get(orderId).v);
      const disc = Math.min(r2(discount), subtotal);
      const tax = r2(((subtotal - disc) * s.tax_percent) / 100);
      const dc = orderType === 'delivery' ? s.delivery_charges : 0;
      S(`UPDATE orders SET subtotal=?, discount=?, tax=?, delivery_charges=?, total=?, version=version+1, updated_at=datetime('now','localtime') WHERE id=?`)
        .run(subtotal, disc, tax, dc, r2(subtotal - disc + tax + dc), orderId);
      return { subtotal, disc };
    }
    // Writes the order lines. Lines already sent to the kitchen can only go down with manager approval.
    function saveLines(me, order, lines, body) {
      const existing = {};
      (order ? order.items : []).filter((l) => l.status === 'active').forEach((l) => (existing[l.id] = l));
      const seen = new Set();
      const plan = [];
      for (const ln of lines) {
        const qty = parseInt(ln.qty, 10);
        if (!(qty >= 0) || qty > 999) fail('Quantity must be between 0 and 999');
        if (ln.id && existing[ln.id]) { seen.add(Number(ln.id)); plan.push({ kind: 'update', line: existing[ln.id], qty, note: ln.note }); continue; }
        if (ln.id) fail('A line on this order was changed by someone else. Reload the order.', 409, 'STALE');
        if (qty === 0) continue;
        const it = S('SELECT * FROM items WHERE id=?').get(Number(ln.item_id));
        if (!it || !it.active) fail(`Menu item ${ln.item_id} is not available`);
        if (it.sold_out) fail(`${it.name} is sold out`);
        plan.push({ kind: 'new', item: it, qty, mods: pickModifiers(it, ln.modifiers), note: str(ln.note) });
      }
      Object.values(existing).filter((l) => !seen.has(l.id)).forEach((l) => plan.push({ kind: 'update', line: l, qty: 0 }));
      const cuts = plan.filter((x) => x.kind === 'update' && x.qty < x.line.sent_qty);
      let ap = null;
      if (cuts.length) {
        ap = approve(me, body, 'cancel items already sent to the kitchen');
        audit(me, 'cancel_sent_items', 'order', order.id, cuts.map((c) => ({ item: c.line.item_name, from: c.line.qty, to: c.qty, sent: c.line.sent_qty })), ap);
      }
      for (const x of plan) {
        if (x.kind === 'new') {
          const price = r2(x.item.price + x.mods.reduce((a, m) => a + m.price, 0));
          S(`INSERT INTO order_items(order_id,item_id,item_code,item_name,price,qty,line_total,modifiers,note,station_id,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
            .run(order.id, x.item.id, x.item.code, x.item.name, price, x.qty, r2(price * x.qty), x.mods.length ? JSON.stringify(x.mods) : null, x.note,
              x.item.station_id || defaultStation(), me.id);
        } else if (x.qty === 0 && x.line.sent_qty === 0) {
          S('DELETE FROM order_items WHERE id=?').run(x.line.id);
        } else if (x.qty === 0) {
          S(`UPDATE order_items SET status='void', void_reason=?, line_total=0 WHERE id=?`).run(ap ? ap.reason : null, x.line.id);
        } else {
          const note = x.line.sent_qty === 0 && x.note !== undefined ? str(x.note) : x.line.note; // a sent note cannot change silently
          S('UPDATE order_items SET qty=?, line_total=?, note=? WHERE id=?').run(x.qty, r2(x.line.price * x.qty), note, x.line.id);
        }
      }
    }
    function checkDiscount(me, body, orderId, discount) {
      const sub = S(`SELECT COALESCE(SUM(line_total),0) v FROM order_items WHERE order_id=? AND status='active'`).get(orderId).v;
      const limit = (sub * settings().cashier_discount_pct) / 100;
      if (discount > 0 && discount > limit + 0.001 && !isMgr(me)) {
        const ap = approve(me, body, `give a discount above ${settings().cashier_discount_pct}%`);
        audit(me, 'discount_override', 'order', orderId, { discount, subtotal: sub }, ap);
      }
    }
    // Sends the difference between what is on the order and what the kitchen already has, as one ticket per station
    function sendToKitchen(me, orderId) {
      const lines = S(`SELECT oi.*, i.name_ur FROM order_items oi LEFT JOIN items i ON i.id=oi.item_id WHERE order_id=?`).all(orderId);
      const byStation = {};
      for (const l of lines) {
        const want = l.status === 'active' ? l.qty : 0;
        const delta = want - l.sent_qty;
        if (!delta) continue;
        const st = l.station_id || defaultStation();
        (byStation[st] = byStation[st] || []).push({ l, delta });
      }
      const made = [];
      for (const [st, list] of Object.entries(byStation)) {
        const prev = S('SELECT COUNT(*) n FROM kots WHERE order_id=?').get(orderId).n;
        const prevHere = S('SELECT COUNT(*) n FROM kots WHERE order_id=? AND station_id=?').get(orderId, Number(st)).n; // CHANGE only if this station already had a ticket
        const kid = Number(S(`INSERT INTO kots(order_id, station_id, revision, kind, created_by) VALUES (?,?,?,?,?)`)
          .run(orderId, Number(st), prev + 1, prevHere ? 'change' : 'new', me.id).lastInsertRowid);
        for (const { l, delta } of list) {
          S(`INSERT INTO kot_lines(kot_id, order_item_id, action, qty, item_name, name_ur, modifiers, note) VALUES (?,?,?,?,?,?,?,?)`)
            .run(kid, l.id, delta > 0 ? 'ADD' : 'CANCEL', Math.abs(delta), l.item_name, l.name_ur, l.modifiers, l.note);
          S('UPDATE order_items SET sent_qty=? WHERE id=?').run(l.sent_qty + delta, l.id);
          consumeForLine(me, orderId, l, delta);
        }
        const station = S('SELECT * FROM stations WHERE id=?').get(Number(st));
        if (station && station.printer_ip) S('INSERT INTO print_jobs(kot_id, station_id, printer) VALUES (?,?,?)').run(kid, station.id, `${station.printer_ip}:${station.printer_port}`);
        made.push(kid);
      }
      return made;
    }
    function kotView(kid) {
      const k = S(`SELECT k.*, st.name AS station, st.kitchen, o.order_type, o.table_no, o.token_no, o.note AS order_note, o.customer_name,
                   o.car_no, COALESCE(w.full_name, u.full_name) AS waiter FROM kots k JOIN stations st ON st.id=k.station_id JOIN orders o ON o.id=k.order_id
                   LEFT JOIN users u ON u.id=k.created_by LEFT JOIN users w ON w.id=o.waiter_id WHERE k.id=?`).get(kid);
      if (!k) return null;
      k.lines = S('SELECT * FROM kot_lines WHERE kot_id=? ORDER BY id').all(kid).map((x) => ({ ...x, modifiers: x.modifiers ? JSON.parse(x.modifiers) : [] }));
      k.other_stations = S(`SELECT DISTINCT st.name FROM kots k2 JOIN stations st ON st.id=k2.station_id WHERE k2.order_id=? AND k2.station_id!=?`)
        .all(k.order_id, k.station_id).map((x) => x.name);
      return k;
    }
    // Plain-text kitchen ticket (no prices) for thermal printers
    function kotText(k, copy) {
      const head = k.order_type === 'dine_in' ? `TABLE ${k.table_no}` : `${k.order_type === 'delivery' ? 'DELIVERY' : 'TAKEAWAY'} TOKEN ${k.token_no || ''}`;
      const out = [`${k.station.toUpperCase()}${copy ? '  ** COPY **' : ''}`, head, `Order #${k.order_id}  Ticket ${k.revision}${k.kind === 'change' ? ' CHANGE' : ''}`,
        `${k.created_at}  ${k.waiter || ''}`, '-'.repeat(32)];
      for (const l of k.lines) {
        out.push(`${l.action === 'CANCEL' ? 'CANCEL ' : k.kind === 'change' ? 'ADD ' : ''}${l.qty} x ${l.item_name}`);
        l.modifiers.forEach((m) => out.push(`   + ${m.name}`));
        if (l.note) out.push(`   NOTE: ${l.note}`);
      }
      if (k.order_note) out.push('-'.repeat(32), `ORDER NOTE: ${k.order_note}`);
      if (k.other_stations.length) out.push(`Also on this order: ${k.other_stations.join(', ')}`);
      return out.join('\n');
    }
    function whItem(id) { const w = S('SELECT * FROM wh_items WHERE id=?').get(Number(id)); if (!w) fail('Stock item not found'); return w; }

    // ---------------------------------------------------------------- stock by location (warehouses, processing steps, kitchen stores)
    // Move types: in (bought) · out (used in kitchen / recipes) · waste · xfer_out / xfer_in (between stages, value neutral)
    //             proc_out / proc_in (processing: input taken, output made, value carried over) · adjust (count difference)
    const LOC_KINDS = ['warehouse', 'process', 'kitchen'];
    const mainStore = () => (S(`SELECT id FROM locations WHERE active=1 AND kind='warehouse' ORDER BY id LIMIT 1`).get() || S('SELECT id FROM locations ORDER BY id LIMIT 1').get() || {}).id;
    function locRow(id) { const l = S('SELECT * FROM locations WHERE id=?').get(Number(id)); if (!l) fail('Location not found'); return l; }
    const stockAt = (loc, item) => r3((S('SELECT qty FROM stock WHERE location_id=? AND wh_item_id=?').get(loc, item) || { qty: 0 }).qty);
    function bump(loc, item, delta) {
      S(`INSERT INTO stock(location_id, wh_item_id, qty) VALUES (?,?,?) ON CONFLICT(location_id, wh_item_id) DO UPDATE SET qty=round(qty+excluded.qty, 3)`).run(loc, item, r3(delta));
      S('UPDATE wh_items SET qty=round(qty+?, 3) WHERE id=?').run(r3(delta), item);
    }
    function mv(me, m) {
      const r = S(`INSERT INTO wh_moves(wh_item_id, move_type, qty, unit_cost, total_cost, supplier, note, created_by, location_id, to_location_id, transfer_id, order_id, ref)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(m.item, m.type, r3(m.qty), r3(m.unit_cost || 0), r2((m.unit_cost || 0) * m.qty), str(m.supplier), str(m.note),
        me ? me.id : null, m.loc || null, m.to || null, m.transfer_id || null, m.order_id || null, m.ref || null);
      return Number(r.lastInsertRowid);
    }
    function needStock(loc, w, q) {
      const have = stockAt(loc, w.id);
      if (q > have + 1e-9) fail(`Only ${have} ${w.unit} of ${w.name} at ${locRow(loc).name}`);
    }
    // Bought / received from a supplier: raises the weighted average cost
    function stockIn(me, { location_id, wh_item_id, qty, unit_cost, supplier, note }) {
      const w = whItem(wh_item_id), loc = location_id ? locRow(location_id).id : mainStore();
      const q = r3(num(qty, 'Quantity', { allowZero: false })), cost = num(unit_cost, 'Unit cost');
      const total = Math.max(0, w.qty);
      S('UPDATE wh_items SET avg_cost=? WHERE id=?').run(r3(total + q > 0 ? (total * w.avg_cost + q * cost) / (total + q) : cost), w.id);
      bump(loc, w.id, q);
      return mv(me, { type: 'in', item: w.id, qty: q, unit_cost: cost, supplier, note, loc });
    }
    // Manual use or waste at one location (cannot go below zero)
    function stockOut(me, type, { location_id, wh_item_id, qty, note }) {
      const w = whItem(wh_item_id), loc = location_id ? locRow(location_id).id : mainStore();
      const q = r3(num(qty, 'Quantity', { allowZero: false }));
      needStock(loc, w, q);
      bump(loc, w.id, -q);
      return mv(me, { type, item: w.id, qty: q, unit_cost: w.avg_cost, note, loc });
    }
    // Kept for the v2 screens and API: in / out / waste at the main store unless a location is given
    function addMove(me, body) {
      if (body.move_type === 'in') return stockIn(me, body);
      if (['out', 'waste'].includes(body.move_type)) return stockOut(me, body.move_type, body);
      fail('Movement type must be in, out or waste');
    }
    // Recipes: grams of each material per plate, plus extra for chosen options
    function recipeFor(itemId, mods) {
      const rows = S(`SELECT r.*, w.name, w.unit, w.avg_cost FROM recipe_lines r JOIN wh_items w ON w.id=r.wh_item_id WHERE r.item_id=?`).all(itemId);
      const chosen = new Set((mods || []).map((m) => m.group + '|' + m.name));
      return rows.filter((r) => !r.modifier_name || chosen.has(r.modifier_group + '|' + r.modifier_name));
    }
    // Called whenever kitchen tickets go out: ADD takes ingredients out of the station's kitchen store, CANCEL puts them back
    function consumeForLine(me, orderId, line, delta) {
      const st = S('SELECT location_id FROM stations WHERE id=?').get(line.station_id || defaultStation());
      const loc = (st && st.location_id) || (S(`SELECT id FROM locations WHERE kind='kitchen' AND active=1 ORDER BY id LIMIT 1`).get() || {}).id || mainStore();
      const mods = line.modifiers ? (typeof line.modifiers === 'string' ? JSON.parse(line.modifiers) : line.modifiers) : [];
      for (const r of recipeFor(line.item_id, mods)) {
        const q = r3(r.qty * delta); // negative delta = returned
        bump(loc, r.wh_item_id, -q); // the kitchen store may go below zero: it is flagged on the live sheet, the order is never blocked
        mv(me, { type: 'out', item: r.wh_item_id, qty: q, unit_cost: r.avg_cost, loc, order_id: orderId, note: `${delta > 0 ? '' : 'returned · '}${line.item_name}`, ref: 'recipe' });
      }
    }
    function pipelineGraph(p) { const g = p.graph ? JSON.parse(p.graph) : { nodes: [], edges: [] }; return { ...p, graph: g }; }
    // Where each location can send stock, from the pipelines
    function nextStops(locId) {
      const out = new Map();
      for (const p of S('SELECT * FROM pipelines WHERE active=1').all().map(pipelineGraph)) {
        const mine = p.graph.nodes.filter((n) => n.location_id === locId).map((n) => n.id);
        for (const e of p.graph.edges.filter((e) => mine.includes(e.from))) {
          const to = p.graph.nodes.find((n) => n.id === e.to);
          if (to && !out.has(to.location_id)) out.set(to.location_id, p.name);
        }
      }
      return [...out.entries()].map(([id, pipeline]) => ({ ...S('SELECT id, name, kind FROM locations WHERE id=?').get(id), pipeline })).filter((x) => x.id);
    }

    // Cash register figures for one day
    function cashDay(day) {
      const d = S('SELECT * FROM cash_days WHERE day=?').get(day) || { day, opening_cash: 0, counted_cash: null, note: null, closed_by: null, closed_at: null };
      const sales = S(`SELECT COUNT(*) n, COALESCE(SUM(paid_cash),0) cash, COALESCE(SUM(paid_card),0) card, COALESCE(SUM(paid_online),0) online
                       FROM orders WHERE status='paid' AND date(closed_at)=?`).get(day);
      const ex = S(`SELECT COALESCE(SUM(CASE WHEN method='cash' THEN amount END),0) cash, COALESCE(SUM(CASE WHEN method!='cash' THEN amount END),0) other
                    FROM expenses WHERE exp_date=?`).get(day);
      const sal = S(`SELECT COALESCE(SUM(CASE WHEN method='cash' THEN amount END),0) cash, COALESCE(SUM(CASE WHEN method!='cash' THEN amount END),0) other
                     FROM salary_payments WHERE date(created_at)=?`).get(day);
      const ref = S(`SELECT COALESCE(SUM(CASE WHEN method='cash' THEN amount END),0) cash, COALESCE(SUM(CASE WHEN method!='cash' THEN amount END),0) other
                     FROM refunds WHERE date(created_at)=?`).get(day);
      const expected = r2(d.opening_cash + sales.cash - ex.cash - sal.cash - ref.cash);
      const closedBy = d.closed_by ? (S('SELECT full_name FROM users WHERE id=?').get(d.closed_by) || {}).full_name : null;
      return { ...d, closed_by_name: closedBy, paid_orders: sales.n, cash_sales: r2(sales.cash), card_sales: r2(sales.card), online_sales: r2(sales.online),
        cash_expenses: r2(ex.cash), other_expenses: r2(ex.other), cash_refunds: r2(ref.cash), other_refunds: r2(ref.other), cash_salaries: r2(sal.cash), other_salaries: r2(sal.other),
        expected_cash: expected, difference: d.counted_cash == null ? null : r2(d.counted_cash - expected) };
    }

    function payroll(month) {
      const emps = S(`SELECT * FROM employees WHERE active=1 OR id IN (SELECT employee_id FROM salary_payments WHERE month=?) ORDER BY full_name`).all(month);
      const rows = emps.map((e) => {
        const p = S(`SELECT COALESCE(SUM(amount),0) paid, COALESCE(SUM(bonus),0) bonus, COALESCE(SUM(deduction),0) deduction
                     FROM salary_payments WHERE employee_id=? AND month=?`).get(e.id, month);
        const payable = r2(e.monthly_salary + p.bonus - p.deduction);
        return { ...e, bonus: r2(p.bonus), deduction: r2(p.deduction), payable, paid: r2(p.paid), remaining: r2(payable - p.paid),
          payments: S(`SELECT sp.*, u.full_name AS created_by_name FROM salary_payments sp LEFT JOIN users u ON u.id=sp.created_by
                       WHERE employee_id=? AND month=? ORDER BY sp.id`).all(e.id, month) };
      });
      const sum = (k) => r2(rows.reduce((a, r) => a + r[k], 0));
      return { month, employees: rows, totals: { salary: sum('monthly_salary'), bonus: sum('bonus'), deduction: sum('deduction'),
        payable: sum('payable'), paid: sum('paid'), remaining: sum('remaining') } };
    }

    // Monthly audit: sales, payments, warehouse usage, salaries, expenses, profit & loss
    function monthlyReport(month) {
      const paidW = `status='paid' AND strftime('%Y-%m', created_at)=?`;
      const sales = S(`SELECT COUNT(*) orders, COALESCE(SUM(subtotal),0) gross, COALESCE(SUM(discount),0) discount, COALESCE(SUM(tax),0) tax,
        COALESCE(SUM(delivery_charges),0) delivery_charges, COALESCE(SUM(total),0) net,
        COALESCE(SUM(paid_cash),0) cash, COALESCE(SUM(paid_card),0) card, COALESCE(SUM(paid_online),0) online
        FROM orders WHERE ${paidW}`).get(month);
      const byType = S(`SELECT order_type, COUNT(*) orders, COALESCE(SUM(total),0) amount FROM orders WHERE ${paidW} GROUP BY order_type`).all(month);
      const cancelled = S(`SELECT COUNT(*) n, COALESCE(SUM(total),0) amount FROM orders WHERE status='cancelled' AND strftime('%Y-%m', created_at)=?`).get(month);
      const stock = S(`SELECT w.id, w.code, w.name, w.unit, w.qty AS stock_now, w.avg_cost,
          COALESCE(SUM(CASE WHEN m.move_type='in' THEN m.qty END),0) in_qty, COALESCE(SUM(CASE WHEN m.move_type='in' THEN m.total_cost END),0) in_value,
          COALESCE(SUM(CASE WHEN m.move_type='out' THEN m.qty END),0) used_qty, COALESCE(SUM(CASE WHEN m.move_type='out' THEN m.total_cost END),0) used_value,
          COALESCE(SUM(CASE WHEN m.move_type='waste' THEN m.qty WHEN m.move_type='adjust' THEN -m.qty END),0) waste_qty,
          COALESCE(SUM(CASE WHEN m.move_type='waste' THEN m.total_cost WHEN m.move_type='adjust' THEN -m.total_cost END),0) waste_value
        FROM wh_items w LEFT JOIN wh_moves m ON m.wh_item_id=w.id AND strftime('%Y-%m', m.created_at)=?
        GROUP BY w.id HAVING in_qty>0 OR used_qty>0 OR waste_qty>0 OR w.active=1 ORDER BY used_value DESC, w.name`).all(month)
        .map((x) => ({ ...x, stock_value_now: r2(x.stock_now * x.avg_cost) }));
      const whSum = (k) => r2(stock.reduce((a, x) => a + x[k], 0));
      const warehouse = { purchases: whSum('in_value'), used: whSum('used_value'), waste: whSum('waste_value'), stock_value_now: whSum('stock_value_now'), items: stock };
      const pr = payroll(month);
      const expByCat = S(`SELECT category, COUNT(*) n, SUM(amount) amount FROM expenses WHERE strftime('%Y-%m', exp_date)=? GROUP BY category ORDER BY amount DESC`).all(month);
      const expTotal = r2(expByCat.reduce((a, x) => a + x.amount, 0));
      const ref = S(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) amount, COALESCE(SUM(tax),0) tax FROM refunds WHERE strftime('%Y-%m', created_at)=?`).get(month);
      const revenue = r2(sales.net - sales.tax - (ref.amount - ref.tax));
      const cogs = r2(warehouse.used + warehouse.waste);
      const grossProfit = r2(revenue - cogs);
      const netProfit = r2(grossProfit - pr.totals.paid - expTotal);
      const daily = S(`WITH days AS (
          SELECT date(created_at) d FROM orders WHERE strftime('%Y-%m', created_at)=?1
          UNION SELECT date(created_at) FROM wh_moves WHERE strftime('%Y-%m', created_at)=?1
          UNION SELECT exp_date FROM expenses WHERE strftime('%Y-%m', exp_date)=?1)
        SELECT d AS day,
          (SELECT COUNT(*) FROM orders WHERE status='paid' AND date(created_at)=d) orders,
          (SELECT COALESCE(SUM(total),0) FROM orders WHERE status='paid' AND date(created_at)=d) sales,
          (SELECT COALESCE(SUM(total_cost),0) FROM wh_moves WHERE move_type!='in' AND date(created_at)=d) stock_used,
          (SELECT COALESCE(SUM(amount),0) FROM expenses WHERE exp_date=d) expenses
        FROM days ORDER BY d`).all(month);
      const topItems = S(`SELECT oi.item_code, oi.item_name, SUM(oi.qty) qty, SUM(oi.line_total) amount FROM order_items oi
        JOIN orders o ON o.id=oi.order_id WHERE o.status='paid' AND strftime('%Y-%m', o.created_at)=? GROUP BY oi.item_id ORDER BY qty DESC LIMIT 15`).all(month);
      Object.keys(sales).forEach((k) => (sales[k] = r2(sales[k])));
      return {
        month, generated_at: S(`SELECT datetime('now','localtime') t`).get().t, settings: settings(),
        sales: { ...sales, refunds: r2(ref.amount), refund_count: ref.n, refunds_tax: r2(ref.tax), by_type: byType, cancelled_orders: cancelled.n, cancelled_amount: r2(cancelled.amount), avg_order: sales.orders ? r2(sales.net / sales.orders) : 0 },
        warehouse, salaries: pr, expenses: { total: expTotal, by_category: expByCat },
        pnl: { revenue, cogs, gross_profit: grossProfit, salaries: pr.totals.paid, expenses: expTotal, net_profit: netProfit,
          margin: revenue ? r2((netProfit / revenue) * 100) : 0, food_cost_pct: revenue ? r2((cogs / revenue) * 100) : 0 },
        daily, topItems,
      };
    }

    // ---------------------------------------------------------------- PRA e-IMS (Punjab Revenue Authority)
    // Two ways in, as PRA documents them: the PRA fiscal device program on this PC (localhost:8524) or PRA's cloud API (POS ID + token).
    // "simulate" gives test numbers so the flow can be tried before PRA registration.
    const PRA_URLS = { device: 'http://localhost:8524/api/IMSFiscal/GetInvoiceNumberByModel',
      sandbox: 'https://ims.pral.com.pk/ims/sandbox/api/Live/PostData', production: 'https://ims.pral.com.pk/ims/production/api/Live/PostData' };
    const praOn = () => String(settings().pra_enabled) === '1' && hasFeature('pra');
    const praTime = (t) => (t || S(`SELECT datetime('now','localtime') t`).get().t).slice(0, 19);
    const usinOf = (orderId) => 'ZP' + String(orderId).padStart(7, '0');
    const PAY_MODE = { cash: 1, card: 2, online: 2, split: 5 };
    function praItems(lines, o, type, refUsin) {
      const s = settings(), discShare = o.subtotal > 0 ? o.discount / o.subtotal : 0, rate = o.subtotal - o.discount > 0 ? (o.tax / (o.subtotal - o.discount)) * 100 : Number(s.tax_percent) || 0;
      const items = lines.map((l) => {
        const sale = r2(l.price * l.qty), disc = r2(sale * discShare), tax = r2((sale - disc) * rate / 100);
        return { ItemCode: l.item_code || String(l.item_id), ItemName: l.item_name.slice(0, 150), PCTCode: s.pra_pct_code || '00000000', Quantity: l.qty, TaxRate: r2(rate),
          SaleValue: sale, Discount: disc, FurtherTax: 0, TaxCharged: tax, TotalAmount: r2(sale - disc + tax), InvoiceType: type, RefUSIN: refUsin || null };
      });
      return items;
    }
    function praPayload(o, items, type, usin, refUsin, payMode) {
      const sum = (k) => r2(items.reduce((a, i) => a + i[k], 0));
      return { InvoiceNumber: '', POSID: Number(settings().pra_pos_id) || 0, USIN: usin, RefUSIN: refUsin || null, DateTime: praTime(),
        BuyerName: o.customer_name || null, BuyerPhoneNumber: o.customer_phone || null, TotalSaleValue: sum('SaleValue'), TotalTaxCharged: sum('TaxCharged'),
        Discount: sum('Discount'), FurtherTax: 0, TotalBillAmount: sum('TotalAmount'), TotalQuantity: items.reduce((a, i) => a + i.Quantity, 0),
        PaymentMode: payMode, InvoiceType: type, Items: items };
    }
    function praQueue(o, kind, refund) {
      if (!praOn()) return;
      let payload, usin;
      if (kind === 'sale') {
        const lines = S(`SELECT * FROM order_items WHERE order_id=? AND status='active'`).all(o.id);
        const items = praItems(lines, o, 1);
        if (o.delivery_charges) items.push({ ItemCode: 'DELIVERY', ItemName: 'Delivery charges', PCTCode: settings().pra_pct_code || '00000000', Quantity: 1, TaxRate: 0,
          SaleValue: o.delivery_charges, Discount: 0, FurtherTax: 0, TaxCharged: 0, TotalAmount: o.delivery_charges, InvoiceType: 1, RefUSIN: null });
        usin = usinOf(o.id); payload = praPayload(o, items, 1, usin, null, PAY_MODE[o.payment_method] || 1);
      } else {
        const det = JSON.parse(refund.lines || '{}');
        const lines = (det.lines || []).map((d) => ({ ...S('SELECT * FROM order_items WHERE id=?').get(d.order_item_id), qty: d.qty }));
        const n = S(`SELECT COUNT(*) n FROM pra_invoices WHERE order_id=? AND invoice_type=3`).get(o.id).n + 1;
        const items = praItems(lines, o, 3, usinOf(o.id));
        if (det.delivery && o.delivery_charges) items.push({ ItemCode: 'DELIVERY', ItemName: 'Delivery charges', PCTCode: settings().pra_pct_code || '00000000', Quantity: 1, TaxRate: 0,
          SaleValue: o.delivery_charges, Discount: 0, FurtherTax: 0, TaxCharged: 0, TotalAmount: o.delivery_charges, InvoiceType: 3, RefUSIN: usinOf(o.id) });
        usin = usinOf(o.id) + '-R' + n; payload = praPayload(o, items, 3, usin, usinOf(o.id), refund.method === 'cash' ? 1 : 2);
      }
      const id = Number(S(`INSERT INTO pra_invoices(order_id, refund_id, usin, invoice_type, payload, status) VALUES (?,?,?,?,?, 'pending')`)
        .run(o.id, refund ? refund.id : null, usin, kind === 'sale' ? 1 : 3, JSON.stringify(payload)).lastInsertRowid);
      if (kind === 'sale') S(`UPDATE orders SET pra_status='pending' WHERE id=?`).run(o.id);
      if (settings().pra_mode === 'simulate') praResult(id, true, '9' + String(Date.now()).slice(-12) + String(id).padStart(6, '0'), null, { Code: '100', Response: 'Simulated (test mode)' });
    }
    function praResult(id, ok, invoiceNo, error, response) {
      const j = S('SELECT * FROM pra_invoices WHERE id=?').get(id); if (!j) return;
      const wait = Math.min(3600, 30 * 2 ** j.attempts); // 30 s, 1 min, 2 min … up to 1 hour between tries
      S(`UPDATE pra_invoices SET status=?, pra_invoice_no=?, attempts=attempts+1, last_error=?, response=?, sent_at=CASE WHEN ? THEN datetime('now','localtime') ELSE sent_at END,
         next_try_at=datetime('now','localtime', '+' || ? || ' seconds') WHERE id=?`)
        .run(ok ? 'sent' : j.attempts + 1 >= 8 ? 'failed' : 'pending', invoiceNo || null, error || null, response ? JSON.stringify(response) : null, ok ? 1 : 0, wait, id);
      if (j.invoice_type === 1) S('UPDATE orders SET pra_status=?, pra_invoice_no=? WHERE id=?').run(ok ? 'sent' : j.attempts + 1 >= 8 ? 'failed' : 'pending', invoiceNo || null, j.order_id);
    }
    const praJobs = () => {
      const s = settings(), mode = s.pra_mode || 'device';
      if (mode === 'simulate') return [];
      const url = mode === 'device' ? PRA_URLS.device : PRA_URLS[s.pra_env === 'production' ? 'production' : 'sandbox'];
      return S(`SELECT * FROM pra_invoices WHERE status='pending' AND (next_try_at IS NULL OR next_try_at <= datetime('now','localtime')) ORDER BY id LIMIT 20`).all()
        .map((j) => ({ id: j.id, url, token: mode === 'cloud' ? s.pra_token : null, payload: JSON.parse(j.payload), attempts: j.attempts }));
    };

    // ---------------------------------------------------------------- Zynverix licensing
    // A license key is signed by Zynverix (Ed25519). The POS checks the signature offline; no internet needed.
    // Payload: { lid, restaurant, email, plan, plan_name, features[], limits{users,tables,stations,locations}, issued_at, expires_at, grace_days }
    const ALL_FEATURES = ['pos', 'kds', 'takeaway_delivery', 'qr_ordering', 'online_ordering', 'tracking', 'riders', 'live_dashboard', 'inventory',
      'staff', 'expenses', 'cash', 'monthly_report', 'audit', 'pra'];
    const TRIAL_DAYS = 14;
    const nowIso = () => new Date().toISOString();
    let licCache = { key: null, payload: null, error: null };
    // every installation has its own id; a license key is tied to the PC that entered it first
    const installId = () => {
      let id = S(`SELECT value FROM settings WHERE key='install_id'`).get()?.value;
      if (!id) { id = 'PC-' + (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)); S('INSERT INTO settings(key,value) VALUES(?,?)').run('install_id', id); }
      return id;
    };
    const verifyHere = (key) => { const p = opts.verifyLicense(key); if (p.purpose) throw new Error('That is not a license key'); if (p.device_id && p.device_id !== installId()) throw new Error('This license key belongs to another PC'); return p; };
    // switched off for the Pakistan launch: customer QR/online ordering, tracking links and the rider app
    const OFF_FEATURES = new Set(['qr_ordering', 'online_ordering', 'tracking', 'riders']);
    function licenseState() { const st = licenseStateAll(); if (Array.isArray(st.features)) st.features = st.features.filter((f) => !OFF_FEATURES.has(f)); return st; }
    function licenseStateAll() {
      const s = {}; S(`SELECT key, value FROM settings WHERE key IN ('license_key','trial_started','license_revoked','license_checked_at')`).all().forEach((r) => (s[r.key] = r.value));
      const day = 86400000, now = Date.now();
      if (s.license_key) {
        if (licCache.key !== s.license_key) {
          licCache = { key: s.license_key, payload: null, error: null };
          try { licCache.payload = verifyHere(s.license_key); } catch (e) { licCache.error = e.message; }
        }
        const p = licCache.payload;
        if (p) {
          const exp = Date.parse(p.expires_at), grace = (p.grace_days ?? 7) * day, lifetime = p.kind === 'lifetime';
          const status = s.license_revoked === '1' ? 'revoked' : lifetime || now <= exp ? 'active' : now <= exp + grace ? 'grace' : 'expired';
          return { status, kind: p.kind || 'monthly', code: p.code || null, plan: p.plan, plan_name: p.plan_name || p.plan, restaurant: p.restaurant, email: p.email, lid: p.lid, features: p.features || [], limits: p.limits || {},
            expires_at: lifetime ? null : p.expires_at, days_left: lifetime ? null : Math.ceil((exp - now) / day), grace_until: lifetime ? null : new Date(exp + grace).toISOString(),
            checked_at: s.license_checked_at || null, renew_url: (opts.portalUrl || 'https://pos.zynverix.com') + '/account.html' };
        }
      }
      if (s.trial_started) {
        const end = Date.parse(s.trial_started) + TRIAL_DAYS * day;
        return { status: now <= end ? 'trial' : 'expired', plan: 'trial', plan_name: 'Free trial (all features)', features: ALL_FEATURES, limits: {},
          expires_at: new Date(end).toISOString(), days_left: Math.ceil((end - now) / day), key_error: licCache.error };
      }
      return { status: 'none', plan: null, features: [], limits: {}, key_error: licCache.error };
    }
    const usable = (st) => ['active', 'grace', 'trial'].includes(st.status);
    const hasFeature = (f) => { const st = licenseState(); return usable(st) && st.features.includes(f); };
    function checkLimit(what, current) {
      const lim = Number(licenseState().limits[what] || 0);
      if (lim && current >= lim) fail(`Your plan allows ${lim} ${what}. Upgrade your Zynverix plan to add more.`, 402, 'PLAN_LIMIT');
    }
    function setLicense(key) {
      const p = verifyHere(String(key).trim()); // throws if not genuine or made for another PC
      S('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('license_key', String(key).trim());
      S(`DELETE FROM settings WHERE key='license_revoked'`).run();
      licCache = { key: null, payload: null, error: null };
      return p;
    }
    // Which feature each part of the API needs
    const FEATURE_RULES = [
      [/^\/api\/(wh|stock|locations|pipelines|checkpoint|transfers|recipes)\b/, 'inventory'],
      [/^\/api\/(employees|payroll|salary-payments)\b/, 'staff'], [/^\/api\/expenses\b/, 'expenses'], [/^\/api\/cash-day\b/, 'cash'],
      [/^\/api\/reports\/monthly\b/, 'monthly_report'], [/^\/api\/audit\b/, 'audit'], [/^\/api\/(kds|kots)\b/, 'kds'], [/^\/api\/board\b/, 'takeaway_delivery'],
      [/^\/api\/(rider|riders)\b/, 'riders'], [/^\/api\/tables\/qr\b/, 'qr_ordering'], [/^\/api\/live\b/, 'live_dashboard'], [/^\/api\/pra\b/, 'pra'],
    ];
    const ALWAYS_OPEN = /^\/api\/(login|logout|me|license|public\/(setup|license|branding|login-users))/;

    // ---------------------------------------------------------------- routes
    const routes = [];
    const R = (method, pattern, roles, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), roles, fn });
    const ADMIN = ['admin'];
    const ALL = ROLES;
    const MENU_USERS = ['admin', 'manager', 'cashier', 'waiter', 'delivery', 'kitchen'];
    const ORDER_USERS = ['admin', 'manager', 'cashier', 'waiter', 'delivery'];
    const FOH = ['admin', 'manager', 'cashier', 'waiter'];
    const PAYERS = ['admin', 'manager', 'cashier', 'delivery'];
    const KDS = ['admin', 'manager', 'kitchen'];
    const WH = ['admin', 'manager', 'warehouse'];

    function validPin(pin) { if (!/^\d{4,6}$/.test(String(pin))) fail('PIN must be 4 to 6 digits'); return String(pin); }
    // --- first-run setup, branding, license
    const setupNeeded = () => S('SELECT COUNT(*) c FROM users').get().c === 0;
    R('GET', '/api/public/setup', null, () => ({ needs_setup: setupNeeded() }));
    R('POST', '/api/public/setup', null, ({ body }) => {
      if (!setupNeeded()) fail('This POS is already set up', 409);
      const username = String(body.username || '').trim().toLowerCase();
      if (!str(body.restaurant_name)) fail('Restaurant name is required');
      if (!username || String(body.password || '').length < 6) fail('Choose an owner username and a password of at least 6 characters');
      return tx(() => {
        if (body.license_key) setLicense(body.license_key);
        else S('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('trial_started', nowIso());
        if (body.logo && String(body.logo).length > 400000) fail('Logo is too big. Use a picture under 300 KB.');
        checkTheme(body);
        if (body.logo || body.theme_primary) body.branding_set = '1';
        for (const k of ['restaurant_name', 'address', 'phone', 'code_prefix', 'logo', 'theme_preset', 'theme_primary', 'theme_sidebar', 'theme_highlight', 'theme_accent', 'branding_set', 'account_token', 'owner_email']) if (body[k] !== undefined)
          S('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(body[k]).trim());
        const id = Number(S('INSERT INTO users(username, full_name, password_hash, role, pin_hash) VALUES (?,?,?,?,?)')
          .run(username, str(body.owner_name) || 'Owner', opts.hashPassword(String(body.password)), 'admin', body.pin ? opts.hashPassword(validPin(body.pin)) : null).lastInsertRowid);
        audit({ id, full_name: str(body.owner_name) || 'Owner' }, 'setup_completed', 'settings', null, { restaurant: body.restaurant_name, license: body.license_key ? 'key' : 'trial' });
        return { ok: true, license: licenseState() };
      });
    });
    R('GET', '/api/public/branding', null, () => { const s = settings(); return { restaurant_name: s.restaurant_name, logo: s.logo || null, theme: themeOf(s), license: (({ status, kind, plan_name, days_left }) => ({ status, kind, plan_name, days_left }))(licenseState()) }; });
    R('GET', '/api/license', ALL, () => ({ ...licenseState(), portal_url: opts.portalUrl || 'https://pos.zynverix.com' }));
    R('POST', '/api/license', ADMIN, ({ me, body }) => {
      let p;
      try { p = setLicense(body.key); } catch (e) { fail('This license key is not valid: ' + e.message); }
      audit(me, 'license_activated', 'license', null, { lid: p.lid, plan: p.plan, expires_at: p.expires_at });
      return licenseState();
    });

    // --- auth
    // the "Who's working?" login screen: names and roles only, never passwords
    R('GET', '/api/public/login-users', null, () => S('SELECT username, full_name, role FROM users WHERE active=1 ORDER BY full_name').all());
    R('POST', '/api/login', null, ({ body }) => {
      const u = S('SELECT * FROM users WHERE username=?').get(String(body.username || '').trim().toLowerCase());
      if (!u || !u.active || !opts.verifyPassword(String(body.password || ''), u.password_hash)) fail('Wrong username or password', 401);
      const token = opts.newToken();
      S('INSERT INTO sessions(token,user_id) VALUES (?,?)').run(token, u.id);
      return { token, user: pubUser(u) };
    });
    R('POST', '/api/logout', ALL, ({ token }) => { S('DELETE FROM sessions WHERE token=?').run(token); return { ok: true }; });
    R('GET', '/api/me', ALL, ({ me }) => pubUser(me));
    R('POST', '/api/me/password', ALL, ({ me, body }) => {
      if (!opts.verifyPassword(String(body.old_password || ''), me.password_hash)) fail('Current password is wrong');
      if (!body.new_password || String(body.new_password).length < 4) fail('New password must be at least 4 characters');
      S('UPDATE users SET password_hash=? WHERE id=?').run(opts.hashPassword(String(body.new_password)), me.id);
      return { ok: true };
    });

    // --- settings
    R('GET', '/api/settings', ALL, () => settings());
    R('PUT', '/api/settings', ADMIN, ({ me, body }) => {
      if (body.table_count !== undefined) { const lim = Number(licenseState().limits.tables || 0); if (lim && Number(body.table_count) > lim) fail(`Your plan allows ${lim} tables. Upgrade to add more.`, 402, 'PLAN_LIMIT'); }
      if (body.logo && String(body.logo).length > 400000) fail('Logo is too big. Use a picture under 300 KB.');
      checkTheme(body);
      audit(me, 'settings_changed', 'settings', null, { ...body, logo: body.logo ? '(image)' : undefined });
      for (const k of Object.keys(SETTING_DEFAULTS)) if (body[k] !== undefined)
        S('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(body[k]));
      return settings();
    });

    // --- users

    R('GET', '/api/users', ADMIN, () => S('SELECT * FROM users ORDER BY id').all().map(pubUser));
    R('POST', '/api/users', ADMIN, ({ me, body }) => {
      const username = String(body.username || '').trim().toLowerCase();
      if (!username || !str(body.full_name) || !body.password) fail('Name, username and password are required');
      if (!ROLES.includes(body.role)) fail('Invalid role');
      if (S('SELECT id FROM users WHERE username=?').get(username)) fail('That username is already taken');
      checkLimit('users', S('SELECT COUNT(*) c FROM users WHERE active=1').get().c);
      const r = S('INSERT INTO users(username, full_name, password_hash, role, pin_hash, station_id) VALUES (?,?,?,?,?,?)')
        .run(username, str(body.full_name), opts.hashPassword(String(body.password)), body.role,
          body.pin ? opts.hashPassword(validPin(body.pin)) : null, body.station_id ? Number(body.station_id) : null);
      audit(me, 'user_created', 'user', Number(r.lastInsertRowid), { username, role: body.role });
      return { id: Number(r.lastInsertRowid) };
    });
    R('PUT', '/api/users/:id', ADMIN, ({ me, body, p }) => {
      const u = S('SELECT * FROM users WHERE id=?').get(Number(p.id));
      if (!u) fail('User not found');
      if (u.id === me.id && ((body.active !== undefined && !body.active) || (body.role && body.role !== 'admin'))) fail('You cannot disable or downgrade your own admin account');
      if (body.role && !ROLES.includes(body.role)) fail('Invalid role');
      const station = body.station_id === undefined ? u.station_id : body.station_id ? Number(body.station_id) : null;
      S('UPDATE users SET full_name=?, role=?, active=?, station_id=? WHERE id=?').run(str(body.full_name) || u.full_name, body.role || u.role,
        body.active === undefined ? u.active : (body.active ? 1 : 0), station, u.id);
      if (body.password) S('UPDATE users SET password_hash=? WHERE id=?').run(opts.hashPassword(String(body.password)), u.id);
      if (body.pin) S('UPDATE users SET pin_hash=? WHERE id=?').run(opts.hashPassword(validPin(body.pin)), u.id);
      if (body.active !== undefined && !body.active) S('DELETE FROM sessions WHERE user_id=?').run(u.id);
      const changed = Object.keys(body).filter((k) => !['password', 'pin'].includes(k));
      audit(me, 'user_changed', 'user', u.id, { fields: changed, password_reset: !!body.password, pin_set: !!body.pin },
        { reason: body.active !== undefined && !body.active ? 'disabled' : null });
      return { ok: true };
    });

    // --- kitchens / stations
    R('GET', '/api/stations', ALL, () => S('SELECT st.*, l.name AS location_name FROM stations st LEFT JOIN locations l ON l.id=st.location_id ORDER BY kitchen, st.name').all());
    R('POST', '/api/stations', MGR, ({ me, body }) => {
      if (!str(body.name)) fail('Station name is required');
      checkLimit('stations', S('SELECT COUNT(*) c FROM stations WHERE active=1').get().c);
      const r = S('INSERT INTO stations(name, kitchen, printer_ip, printer_port, location_id) VALUES (?,?,?,?,?)')
        .run(str(body.name), str(body.kitchen) || 'Main kitchen', str(body.printer_ip), Number(body.printer_port) || 9100,
          Number(body.location_id) || (S(`SELECT id FROM locations WHERE kind='kitchen' AND active=1 ORDER BY id LIMIT 1`).get() || {}).id || null);
      audit(me, 'station_created', 'station', Number(r.lastInsertRowid), body);
      return S('SELECT * FROM stations WHERE id=?').get(Number(r.lastInsertRowid));
    });
    R('PUT', '/api/stations/:id', MGR, ({ me, body, p }) => {
      const st = S('SELECT * FROM stations WHERE id=?').get(Number(p.id)); if (!st) fail('Station not found');
      if (body.active !== undefined && !body.active) {
        const pending = S(`SELECT COUNT(*) n FROM kots WHERE station_id=? AND status NOT IN ('done')`).get(st.id).n;
        if (pending) fail(`This station still has ${pending} open tickets. Finish them first.`);
        if (S('SELECT COUNT(*) n FROM stations WHERE active=1 AND id!=?').get(st.id).n === 0) fail('At least one station must stay open');
        const fallback = S('SELECT id FROM stations WHERE active=1 AND id!=? ORDER BY id LIMIT 1').get(st.id).id;
        S('UPDATE items SET station_id=? WHERE station_id=?').run(fallback, st.id);
      }
      if (body.location_id) S('UPDATE stations SET location_id=? WHERE id=?').run(Number(body.location_id), st.id);
      S('UPDATE stations SET name=?, kitchen=?, printer_ip=?, printer_port=?, active=? WHERE id=?').run(str(body.name) || st.name, str(body.kitchen) || st.kitchen,
        body.printer_ip !== undefined ? str(body.printer_ip) : st.printer_ip, Number(body.printer_port) || st.printer_port,
        body.active === undefined ? st.active : (body.active ? 1 : 0), st.id);
      audit(me, 'station_changed', 'station', st.id, body);
      return S('SELECT * FROM stations WHERE id=?').get(st.id);
    });

    // --- menu items
    const itemRow = (id) => { const i = S('SELECT * FROM items WHERE id=?').get(id); return i && { ...i, modifiers: i.modifiers ? JSON.parse(i.modifiers) : [] }; };
    R('GET', '/api/items', MENU_USERS, ({ q }) =>
      S(`SELECT i.*, st.name AS station_name FROM items i LEFT JOIN stations st ON st.id=i.station_id ${q('all') === '1' ? '' : 'WHERE i.active=1'} ORDER BY category, i.name`).all()
        .map((i) => ({ ...i, modifiers: i.modifiers ? JSON.parse(i.modifiers) : [] })));
    R('POST', '/api/items', MGR, ({ me, body }) => {
      if (!str(body.name)) fail('Item name is required');
      const price = r2(num(body.price, 'Price'));
      const groups = parseGroups(body.modifiers);
      return tx(() => {
        const id = Number(S('INSERT INTO items(name, category, price, name_ur, station_id, modifiers) VALUES (?,?,?,?,?,?)')
          .run(str(body.name), str(body.category) || 'General', price, str(body.name_ur), Number(body.station_id) || defaultStation(),
            groups.length ? JSON.stringify(groups) : null).lastInsertRowid);
        S('UPDATE items SET code=? WHERE id=?').run((settings().code_prefix || 'ITM').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) + '-' + String(id).padStart(4, '0'), id);
        audit(me, 'item_created', 'item', id, { name: body.name, price });
        return itemRow(id);
      });
    });
    R('PUT', '/api/items/:id', MGR, ({ me, body, p }) => {
      const it = S('SELECT * FROM items WHERE id=?').get(Number(p.id)); if (!it) fail('Item not found');
      const groups = body.modifiers !== undefined ? parseGroups(body.modifiers) : null;
      const price = body.price !== undefined ? r2(num(body.price, 'Price')) : it.price;
      S('UPDATE items SET name=?, category=?, price=?, active=?, name_ur=?, station_id=?, modifiers=? WHERE id=?').run(str(body.name) || it.name,
        str(body.category) || it.category, price, body.active === undefined ? it.active : (body.active ? 1 : 0),
        body.name_ur !== undefined ? str(body.name_ur) : it.name_ur, body.station_id ? Number(body.station_id) : it.station_id,
        groups ? (groups.length ? JSON.stringify(groups) : null) : it.modifiers, it.id);
      if (price !== it.price) audit(me, 'price_changed', 'item', it.id, { from: it.price, to: price }); // old bills keep their price
      else audit(me, 'item_changed', 'item', it.id, Object.keys(body));
      return itemRow(it.id);
    });
    R('POST', '/api/items/:id/sold-out', ['admin', 'manager', 'cashier', 'waiter', 'delivery', 'kitchen'], ({ me, body, p }) => {
      const it = S('SELECT * FROM items WHERE id=?').get(Number(p.id)); if (!it) fail('Item not found');
      S('UPDATE items SET sold_out=? WHERE id=?').run(body.sold_out ? 1 : 0, it.id);
      audit(me, body.sold_out ? 'item_sold_out' : 'item_back_on_sale', 'item', it.id, { name: it.name });
      return itemRow(it.id);
    });

    // --- tables (dine-in) and takeaway/delivery board
    const printFailures = () => S(`SELECT COUNT(*) n FROM print_jobs WHERE status='failed'`).get().n;
    R('GET', '/api/tables', FOH, () => {
      const open = {};
      S(`SELECT o.id, o.table_no, o.total, o.created_at, COALESCE(w.full_name, u.full_name) AS waiter FROM orders o LEFT JOIN users u ON u.id=o.created_by LEFT JOIN users w ON w.id=o.waiter_id
         WHERE status='open' AND order_type='dine_in'`).all().forEach((o) => (open[o.table_no] = { ...o, kitchen_status: kitchenStatus(o.id) }));
      const tables = [];
      for (let n = 1; n <= settings().table_count; n++) tables.push({ table_no: n, order: open[n] || null });
      return { tables, print_failures: printFailures() };
    });
    // simple sales report: one page with cash/card, GST and PRA for any dates
    R('GET', '/api/reports/sales', MGR, ({ q }) => {
      const from = q('from') || today(), to = q('to') || from; if (!isDay(from) || !isDay(to)) fail('Invalid date');
      const W = `status='paid' AND date(created_at) BETWEEN ? AND ?`;
      const t = S(`SELECT COUNT(*) orders, COALESCE(SUM(subtotal),0) gross, COALESCE(SUM(discount),0) discount, COALESCE(SUM(tax),0) tax,
        COALESCE(SUM(delivery_charges),0) delivery, COALESCE(SUM(total),0) total, COALESCE(SUM(paid_cash),0) cash, COALESCE(SUM(paid_card),0) card,
        COALESCE(SUM(paid_online),0) online FROM orders WHERE ${W}`).get(from, to);
      t.refunds = r2(S(`SELECT COALESCE(SUM(amount),0) v FROM refunds WHERE date(created_at) BETWEEN ? AND ?`).get(from, to).v);
      const byType = S(`SELECT order_type, COUNT(*) orders, COALESCE(SUM(total),0) amount FROM orders WHERE ${W} GROUP BY order_type`).all(from, to);
      const byDay = S(`SELECT date(created_at) day, COUNT(*) orders, COALESCE(SUM(total),0) amount, COALESCE(SUM(paid_cash),0) cash, COALESCE(SUM(paid_card),0) card, COALESCE(SUM(tax),0) tax
        FROM orders WHERE ${W} GROUP BY day ORDER BY day`).all(from, to);
      const pra = S(`SELECT COALESCE(pra_status,'not sent') st, COUNT(*) n FROM orders WHERE ${W} GROUP BY st`).all(from, to);
      const expenses = r2(S(`SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE exp_date BETWEEN ? AND ?`).get(from, to).v);
      const waste = r2(S(`SELECT COALESCE(SUM(ABS(total_cost)),0) v FROM wh_moves WHERE move_type='waste' AND date(created_at) BETWEEN ? AND ?`).get(from, to).v);
      const top = S(`SELECT oi.item_name, SUM(oi.qty) qty, SUM(oi.line_total) amount FROM order_items oi JOIN orders o ON o.id=oi.order_id
        WHERE o.status='paid' AND oi.status='active' AND date(o.created_at) BETWEEN ? AND ? GROUP BY oi.item_name ORDER BY amount DESC LIMIT 10`).all(from, to);
      return { from, to, totals: t, byType, byDay, pra, expenses, waste, top, tax_percent: settings().tax_percent, pra_on: String(settings().pra_enabled) === '1' };
    });
    R('GET', '/api/waiters', ORDER_USERS, () => S(`SELECT id, full_name FROM users WHERE role='waiter' AND active=1 ORDER BY full_name`).all());
    R('GET', '/api/board', ['admin', 'manager', 'delivery', 'cashier', 'waiter'], () => {
      const open = S(`SELECT o.*, (SELECT SUM(qty) FROM order_items WHERE order_id=o.id AND status='active') item_count FROM orders o
                      WHERE status='open' AND order_type IN ('takeaway','delivery') ORDER BY id`).all().map((o) => ({ ...o, kitchen_status: kitchenStatus(o.id) }));
      const done = S(`SELECT o.*, (SELECT SUM(qty) FROM order_items WHERE order_id=o.id AND status='active') item_count FROM orders o
                      WHERE status!='open' AND order_type IN ('takeaway','delivery') AND date(created_at)=? ORDER BY id DESC`).all(today());
      const t = S(`SELECT COUNT(*) n, COALESCE(SUM(total),0) amount, COALESCE(SUM(paid_cash),0) cash, COALESCE(SUM(paid_card),0) card,
                   COALESCE(SUM(paid_online),0) online FROM orders WHERE status='paid' AND order_type IN ('takeaway','delivery') AND date(created_at)=?`).get(today());
      return { open, done, today: t, print_failures: printFailures() };
    });

    // --- orders
    R('GET', '/api/orders/open', FOH, ({ q }) => {
      const o = S(`SELECT id FROM orders WHERE status='open' AND order_type='dine_in' AND table_no=?`).get(Number(q('table')));
      return o ? loadOrder(o.id) : null;
    });
    R('GET', '/api/orders/:id', ORDER_USERS, ({ me, p }) => getOrderFor(me, p.id));
    R('GET', '/api/orders', ORDER_USERS, ({ me, q }) => {
      let from = q('from') || today(), to = q('to') || from;
      if (!isDay(from) || !isDay(to)) fail('Invalid date');
      if (!isMgr(me)) { from = today(); to = today(); } // staff only see today
      const typeW = me.role === 'delivery' ? `AND o.order_type!='dine_in'` : '';
      const orders = S(`SELECT o.*, u.full_name AS created_by_name, w.full_name AS waiter_name FROM orders o LEFT JOIN users u ON u.id=o.created_by LEFT JOIN users w ON w.id=o.waiter_id
                        WHERE date(o.created_at) BETWEEN ? AND ? ${typeW} ORDER BY o.id DESC`).all(from, to);
      const summary = S(`SELECT COUNT(*) orders, COALESCE(SUM(total),0) sales, COALESCE(SUM(paid_cash),0) cash, COALESCE(SUM(paid_card),0) card,
                         COALESCE(SUM(paid_online),0) online FROM orders o WHERE status='paid' AND date(created_at) BETWEEN ? AND ? ${typeW}`).get(from, to);
      summary.refunds = r2(S(`SELECT COALESCE(SUM(r.amount),0) v FROM refunds r JOIN orders o ON o.id=r.order_id WHERE date(r.created_at) BETWEEN ? AND ? ${typeW}`).get(from, to).v);
      const byType = S(`SELECT order_type, COUNT(*) orders, COALESCE(SUM(total),0) amount FROM orders o
                        WHERE status='paid' AND date(created_at) BETWEEN ? AND ? ${typeW} GROUP BY order_type`).all(from, to);
      const topItems = S(`SELECT oi.item_code, oi.item_name, SUM(oi.qty) qty, SUM(oi.line_total) amount FROM order_items oi JOIN orders o ON o.id=oi.order_id
                          WHERE o.status='paid' AND oi.status='active' AND date(o.created_at) BETWEEN ? AND ? ${typeW} GROUP BY oi.item_id ORDER BY qty DESC LIMIT 10`).all(from, to);
      return { from, to, orders, summary, byType, topItems };
    });
    R('POST', '/api/orders', ORDER_USERS, ({ me, body }) => {
      const type = body.order_type;
      if (!ORDER_TYPES.includes(type)) fail('Invalid order type');
      if (type !== 'dine_in' && !hasFeature('takeaway_delivery')) fail('Takeaway and delivery need a higher Zynverix plan.', 402, 'PLAN');
      if (!canHandleType(me.role, type)) fail(type === 'dine_in' ? 'Dine-in orders are handled at the tables' : 'Takeaway and delivery are handled by the delivery counter', 403);
      if (!Array.isArray(body.items) || !body.items.length) fail('Add at least one item to the order');
      const tableNo = type === 'dine_in' ? Number(body.table_no) : null;
      if (type === 'dine_in') {
        if (!(tableNo >= 1 && tableNo <= settings().table_count)) fail('Invalid table number');
        const busy = S(`SELECT id FROM orders WHERE status='open' AND order_type='dine_in' AND table_no=?`).get(tableNo);
        if (busy) fail(`Table ${tableNo} already has an open order (#${busy.id}). Reload the table.`, 409, 'STALE');
      }
      if (type === 'delivery' && (!str(body.customer_name) || !str(body.customer_phone))) fail('Customer name and phone are required for delivery');
      const id = tx(() => {
        const token = type === 'dine_in' ? null : 1 + S(`SELECT COALESCE(MAX(token_no),0) m FROM orders WHERE order_type!='dine_in' AND date(created_at)=?`).get(today()).m;
        const mode = type === 'takeaway' ? (body.takeaway_mode === 'car' ? 'car' : body.takeaway_mode === 'phone' ? 'phone' : 'counter') : null;
        if (mode === 'car' && !carNo(body.car_no)) fail('Write the car number plate');
        if (mode === 'phone' && (!str(body.customer_name) || !str(body.customer_phone))) fail('Phone orders need the customer name and phone');
        const oid = Number(S(`INSERT INTO orders(order_type, table_no, token_no, customer_name, customer_phone, customer_address, board_status, note, created_by, waiter_id, car_no, takeaway_mode)
                              VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(type, tableNo, token, str(body.customer_name), str(body.customer_phone), str(body.customer_address),
          type === 'dine_in' ? null : 'preparing', str(body.note), me.id, waiterFor(me, body), mode === 'car' ? carNo(body.car_no) : null, mode).lastInsertRowid);
        saveLines(me, { id: oid, items: [] }, body.items, body);
        if (!S(`SELECT COUNT(*) n FROM order_items WHERE order_id=?`).get(oid).n) fail('Add at least one item to the order');
        checkDiscount(me, body, oid, r2(body.discount || 0));
        recalcTotals(oid, body.discount || 0, type);
        sendToKitchen(me, oid);
        audit(me, 'order_created', 'order', oid, { type, table: tableNo, token });
        return oid;
      });
      return loadOrder(id);
    });
    R('PUT', '/api/orders/:id', ORDER_USERS, ({ me, body, p }) => {
      const o = getOrderFor(me, p.id);
      if (o.status !== 'open') fail('This order is already closed');
      if (body.version !== undefined && Number(body.version) !== o.version)
        fail('Someone else changed this order a moment ago. Reload it to see their changes, then add yours.', 409, 'STALE');
      if (!Array.isArray(body.items)) fail('Order lines are missing');
      if (o.order_type === 'delivery' && body.customer_name !== undefined && (!str(body.customer_name) || !str(body.customer_phone)))
        fail('Customer name and phone are required for delivery');
      tx(() => {
        const pick = (k) => (body[k] === undefined ? o[k] : str(body[k]));
        S('UPDATE orders SET customer_name=?, customer_phone=?, customer_address=?, note=?, waiter_id=?, car_no=? WHERE id=?')
          .run(pick('customer_name'), pick('customer_phone'), pick('customer_address'), pick('note'), waiterFor(me, body, o.waiter_id),
            body.car_no === undefined ? o.car_no : carNo(body.car_no) || null, o.id);
        saveLines(me, o, body.items, body);
        if (!S(`SELECT COUNT(*) n FROM order_items WHERE order_id=? AND status='active'`).get(o.id).n)
          fail('An order needs at least one item. To drop the whole order use Cancel order.');
        const disc = body.discount ?? o.discount;
        if (r2(disc) !== r2(o.discount)) checkDiscount(me, body, o.id, r2(disc));
        recalcTotals(o.id, disc, o.order_type);
        sendToKitchen(me, o.id);
      });
      return loadOrder(o.id);
    });
    R('POST', '/api/orders/:id/status', ['admin', 'manager', 'delivery', 'cashier'], ({ me, body, p }) => {
      const o = getOrderFor(me, p.id);
      if (o.order_type === 'dine_in') fail('Status is only for takeaway and delivery');
      if (o.status === 'cancelled') fail('Order is cancelled');
      if (body.board_status && !BOARD_STATUSES.includes(body.board_status)) fail('Invalid status');
      S('UPDATE orders SET board_status=?, rider_name=?, updated_at=datetime(\'now\',\'localtime\') WHERE id=?')
        .run(body.board_status || o.board_status, body.rider_name !== undefined ? str(body.rider_name) : o.rider_name, o.id);
      audit(me, 'order_status', 'order', o.id, { board_status: body.board_status, rider: body.rider_name });
      return loadOrder(o.id);
    });
    R('POST', '/api/orders/:id/pay', PAYERS, ({ me, body, p }) => {
      const o = getOrderFor(me, p.id);
      if (o.status !== 'open') fail('This order is already paid or closed', 409, 'STALE');
      if (body.version !== undefined && Number(body.version) !== o.version) fail('The order changed. Reload it and check the total before taking payment.', 409, 'STALE');
      const method = PAY_METHODS.includes(body.method) ? body.method : 'cash';
      if (body.version !== undefined) { // Punjab gives a lower tax rate for card / digital payment: re-price before taking money
        const q = quote(o, method);
        if (q.total !== o.total) { S('UPDATE orders SET tax=?, total=? WHERE id=?').run(q.tax, q.total, o.id); o.tax = q.tax; o.total = q.total; }
      }
      let cash = 0, card = 0, online = 0, received = null, change = null;
      if (method === 'cash') {
        cash = o.total;
        if (body.cash_received !== undefined && body.cash_received !== '' && body.cash_received !== null) {
          received = r2(num(body.cash_received, 'Cash received'));
          if (received < o.total) fail(`Cash received is less than the total (${o.total})`);
          change = r2(received - o.total);
        }
      } else if (method === 'card') card = o.total;
      else if (method === 'online') online = o.total;
      else {
        cash = r2(num(body.paid_cash, 'Cash part'));
        if (cash > o.total) fail('Cash part is more than the total');
        card = r2(o.total - cash);
      }
      tx(() => {
        S(`UPDATE orders SET status='paid', payment_method=?, paid_cash=?, paid_card=?, paid_online=?, cash_received=?, change_given=?, closed_by=?,
           board_status=CASE WHEN order_type='dine_in' THEN NULL WHEN order_type='delivery' THEN 'delivered' ELSE 'ready' END, version=version+1,
           closed_at=datetime('now','localtime'), updated_at=datetime('now','localtime') WHERE id=? AND status='open'`)
          .run(method, cash, card, online, received, change, me.id, o.id);
        audit(me, 'payment', 'order', o.id, { method, total: o.total, cash, card, online, received, change, reference: str(body.reference) });
        praQueue(S('SELECT * FROM orders WHERE id=?').get(o.id), 'sale');
      });
      return loadOrder(o.id);
    });
    function quote(o, method) {
      const s = settings(), cardRate = String(s.tax_percent_card).trim();
      const rate = ['card', 'online'].includes(method) && cardRate !== '' ? Number(cardRate) : Number(s.tax_percent) || 0;
      const tax = r2(((o.subtotal - o.discount) * rate) / 100);
      return { method, tax_rate: rate, tax, total: r2(o.subtotal - o.discount + tax + o.delivery_charges) };
    }
    R('GET', '/api/orders/:id/quote', ORDER_USERS, ({ me, p, q }) => quote(getOrderFor(me, p.id), q('method') || 'cash'));
    R('GET', '/api/pra/queue', MGR, () => ({ settings: (({ pra_enabled, pra_mode, pra_env, pra_pos_id, pra_pct_code }) => ({ pra_enabled, pra_mode, pra_env, pra_pos_id, pra_pct_code }))(settings()),
      counts: S(`SELECT status, COUNT(*) n FROM pra_invoices GROUP BY status`).all(),
      rows: S(`SELECT id, order_id, usin, invoice_type, status, pra_invoice_no, attempts, last_error, created_at, sent_at FROM pra_invoices ORDER BY id DESC LIMIT 200`).all() }));
    R('POST', '/api/pra/:id/retry', MGR, ({ me, p }) => { S(`UPDATE pra_invoices SET status='pending', attempts=0, next_try_at=NULL WHERE id=? AND status!='sent'`).run(Number(p.id)); audit(me, 'pra_retry', 'pra_invoice', Number(p.id), {}); return { ok: true }; });
    R('POST', '/api/orders/:id/cancel', ORDER_USERS, ({ me, body, p }) => {
      const o = getOrderFor(me, p.id);
      if (o.status !== 'open') fail('Only open orders can be cancelled');
      const ap = approve(me, body, 'cancel this order');
      tx(() => {
        S(`UPDATE order_items SET status='void', void_reason=?, line_total=0 WHERE order_id=? AND status='active'`).run(ap.reason, o.id);
        sendToKitchen(me, o.id); // CANCEL tickets for anything the kitchen already has
        S(`UPDATE orders SET status='cancelled', closed_by=?, closed_at=datetime('now','localtime'), version=version+1 WHERE id=?`).run(me.id, o.id);
        audit(me, 'order_cancelled', 'order', o.id, { total: o.total }, ap);
      });
      return { ok: true };
    });
    // Refund after payment: against the original bill, by line, never more than what is left
    R('POST', '/api/orders/:id/refund', PAYERS, ({ me, body, p }) => {
      const o = getOrderFor(me, p.id);
      if (o.status !== 'paid') fail('Only paid orders can be refunded. For an unpaid order remove the items or cancel it.');
      const method = ['cash', 'card', 'online'].includes(body.method) ? body.method : 'cash';
      const want = (body.lines || []).filter((l) => Number(l.qty) > 0);
      if (!want.length && !body.include_delivery) fail('Choose what to refund');
      const factor = o.subtotal > 0 ? (o.subtotal - o.discount + o.tax) / o.subtotal : 0;
      const taxFactor = o.subtotal > 0 ? o.tax / o.subtotal : 0;
      let gross = 0; const detail = [];
      for (const w of want) {
        const l = o.items.find((x) => x.id === Number(w.order_item_id) && x.status === 'active');
        if (!l) fail('That line is not on this order');
        const q = parseInt(w.qty, 10);
        if (q > l.qty - l.refunded_qty) fail(`Only ${l.qty - l.refunded_qty} of ${l.item_name} can still be refunded`);
        gross += l.price * q; detail.push({ order_item_id: l.id, item: l.item_name, qty: q, price: l.price });
      }
      const deliveryPart = body.include_delivery && !o.refunds.some((r) => JSON.parse(r.lines || '{}').delivery) ? o.delivery_charges : 0;
      let amount = r2(gross * factor + deliveryPart);
      const left = r2(o.total - o.refunded);
      if (amount > left + 0.01) fail(`Only ${left} is left to refund on this bill`);
      amount = Math.min(amount, left);
      if (method === 'cash' && amount > o.paid_cash + 0.01 && o.paid_cash < o.total) fail('This bill was not paid in cash. Refund it the way it was paid.');
      const ap = approve(me, body, 'refund this bill');
      const tax = r2(gross * taxFactor);
      tx(() => {
        S(`INSERT INTO refunds(order_id, amount, tax, method, reason, lines, created_by, approved_by) VALUES (?,?,?,?,?,?,?,?)`)
          .run(o.id, amount, tax, method, ap.reason, JSON.stringify({ lines: detail, delivery: !!deliveryPart }), me.id, ap.approver.id);
        detail.forEach((d) => S('UPDATE order_items SET refunded_qty=refunded_qty+? WHERE id=?').run(d.qty, d.order_item_id));
        S('UPDATE orders SET refunded=refunded+?, refunded_tax=refunded_tax+?, version=version+1 WHERE id=?').run(amount, tax, o.id);
        audit(me, 'refund', 'order', o.id, { amount, method, lines: detail, delivery: deliveryPart }, ap);
        const rf = S('SELECT * FROM refunds WHERE order_id=? ORDER BY id DESC LIMIT 1').get(o.id);
        praQueue(S('SELECT * FROM orders WHERE id=?').get(o.id), 'refund', rf);
      });
      return loadOrder(o.id);
    });
    // Receipt printing: first print is the original, later ones are marked DUPLICATE
    R('POST', '/api/orders/:id/print', ORDER_USERS, ({ me, body, p }) => {
      const o = getOrderFor(me, p.id);
      S('UPDATE orders SET print_count=print_count+1 WHERE id=?').run(o.id);
      const n = o.print_count + 1;
      if (n > 1) audit(me, 'receipt_reprint', 'order', o.id, { copy: n }, { reason: str(body.reason) });
      return { print_count: n };
    });

    // --- kitchen display
    R('GET', '/api/kds', KDS, ({ me, q }) => {
      const station = me.role === 'kitchen' && me.station_id ? me.station_id : Number(q('station')) || null;
      const stW = station ? 'AND k.station_id=' + station : '';
      const tickets = S(`SELECT k.id FROM kots k JOIN orders o ON o.id=k.order_id WHERE (k.status!='done') ${stW} AND k.created_at > datetime('now','localtime','-12 hours')
                         AND NOT (o.status!='open' AND k.status='ready' AND k.ready_at < datetime('now','localtime','-30 minutes')) ORDER BY k.id`).all().map((x) => kotView(x.id));
      // what is still to be made, by item: open lines minus what is already ready
      const open = S(`SELECT oi.*, o.id AS oid FROM order_items oi JOIN orders o ON o.id=oi.order_id
                      WHERE o.status!='cancelled' AND oi.status='active' AND oi.sent_qty>0 ${station ? 'AND oi.station_id=' + station : ''}
                      AND o.created_at > datetime('now','localtime','-1 day')`).all();
      const readyCache = {}; const totals = {};
      for (const l of open) {
        readyCache[l.oid] = readyCache[l.oid] || readyQtyByLine(l.oid);
        const left = l.qty - (readyCache[l.oid][l.id] || 0);
        if (left <= 0) continue;
        const key = l.item_name + (l.modifiers ? ' (' + modText(l.modifiers) + ')' : '');
        totals[key] = (totals[key] || 0) + left;
      }
      const failed = S(`SELECT pj.*, k.order_id FROM print_jobs pj JOIN kots k ON k.id=pj.kot_id WHERE pj.status='failed' ${station ? 'AND pj.station_id=' + station : ''} ORDER BY pj.id DESC LIMIT 20`).all();
      return { station, stations: S('SELECT * FROM stations WHERE active=1 ORDER BY kitchen, name').all(), tickets,
        to_make: Object.entries(totals).map(([name, qty]) => ({ name, qty })).sort((a, b) => b.qty - a.qty),
        late_min: settings().kds_late_min, failed_prints: failed, now: S(`SELECT datetime('now','localtime') t`).get().t };
    });
    R('POST', '/api/kds/:id/status', KDS, ({ me, body, p }) => {
      const k = S('SELECT * FROM kots WHERE id=?').get(Number(p.id)); if (!k) fail('Ticket not found');
      if (me.role === 'kitchen' && me.station_id && me.station_id !== k.station_id) fail('This ticket belongs to another station', 403);
      const next = body.status;
      if (!['accepted', 'preparing', 'ready', 'done', 'recall'].includes(next)) fail('Invalid ticket status');
      if (next === 'recall') S(`UPDATE kots SET status='preparing', ready_at=NULL, done_at=NULL WHERE id=?`).run(k.id);
      else S(`UPDATE kots SET status=?, accepted_by=COALESCE(accepted_by, ?), accepted_at=COALESCE(accepted_at, datetime('now','localtime')),
             ready_at=CASE WHEN ? IN ('ready','done') THEN COALESCE(ready_at, datetime('now','localtime')) ELSE ready_at END,
             done_at=CASE WHEN ?='done' THEN datetime('now','localtime') ELSE done_at END WHERE id=?`).run(next, me.id, next, next, k.id);
      // takeaway/delivery: when the whole order is ready, move it to Ready on the counter board
      const o = S('SELECT * FROM orders WHERE id=?').get(k.order_id);
      if (o.order_type !== 'dine_in' && o.board_status === 'preparing' && kitchenStatus(o.id) === 'ready')
        S(`UPDATE orders SET board_status=? WHERE id=?`).run(o.order_type === 'takeaway' ? 'ready' : 'preparing', o.id);
      audit(me, 'ticket_' + next, 'kot', k.id, { order: k.order_id });
      return kotView(k.id);
    });
    R('GET', '/api/kots/:id', ALL, ({ p }) => { const k = kotView(Number(p.id)); if (!k) fail('Ticket not found'); return { ...k, text: kotText(k) }; });
    R('POST', '/api/kots/:id/reprint', [...KDS, 'cashier', 'waiter', 'delivery'], ({ me, p }) => {
      const k = S('SELECT k.*, st.printer_ip, st.printer_port FROM kots k JOIN stations st ON st.id=k.station_id WHERE k.id=?').get(Number(p.id));
      if (!k) fail('Ticket not found');
      if (!k.printer_ip) fail('This station has no network printer. Use Print on this screen instead.');
      S('INSERT INTO print_jobs(kot_id, station_id, printer, copy_of) VALUES (?,?,?,?)').run(k.id, k.station_id, `${k.printer_ip}:${k.printer_port}`, k.id);
      audit(me, 'ticket_reprint', 'kot', k.id, {});
      return { ok: true };
    });

    // --- audit log
    R('GET', '/api/audit', MGR, ({ q }) => {
      const from = q('from') || today(), to = q('to') || from;
      if (!isDay(from) || !isDay(to)) fail('Invalid date');
      const act = q('action') ? `AND action LIKE '%' || ? || '%'` : '';
      const rows = S(`SELECT * FROM audit_log WHERE date(at) BETWEEN ? AND ? ${act} ORDER BY id DESC LIMIT 500`).all(...[from, to, ...(q('action') ? [q('action')] : [])]);
      return { from, to, rows: rows.map((r) => ({ ...r, details: r.details ? JSON.parse(r.details) : null })) };
    });

    // --- warehouse
    R('GET', '/api/wh/items', WH, ({ q }) =>
      S(`SELECT *, ROUND(qty*avg_cost,2) AS stock_value, (qty <= min_qty) AS low FROM wh_items ${q('all') === '1' ? '' : 'WHERE active=1'} ORDER BY category, name`).all());
    R('POST', '/api/wh/items', WH, ({ me, body }) => {
      if (!str(body.name)) fail('Stock item name is required');
      return tx(() => {
        const id = Number(S('INSERT INTO wh_items(name, category, unit, min_qty) VALUES (?,?,?,?)')
          .run(str(body.name), str(body.category) || 'General', str(body.unit) || 'kg', r3(num(body.min_qty || 0, 'Reorder level'))).lastInsertRowid);
        S('UPDATE wh_items SET code=? WHERE id=?').run('WH-' + String(id).padStart(4, '0'), id);
        if (Number(body.opening_qty) > 0) addMove(me, { wh_item_id: id, move_type: 'in', qty: body.opening_qty, unit_cost: body.unit_cost || 0, supplier: 'Opening stock', location_id: body.location_id });
        return S('SELECT * FROM wh_items WHERE id=?').get(id);
      });
    });
    R('PUT', '/api/wh/items/:id', WH, ({ body, p }) => {
      const w = whItem(p.id);
      S('UPDATE wh_items SET name=?, category=?, unit=?, min_qty=?, active=? WHERE id=?').run(str(body.name) || w.name, str(body.category) || w.category,
        str(body.unit) || w.unit, body.min_qty !== undefined ? r3(num(body.min_qty, 'Reorder level')) : w.min_qty,
        body.active === undefined ? w.active : (body.active ? 1 : 0), w.id);
      return S('SELECT * FROM wh_items WHERE id=?').get(w.id);
    });
    R('POST', '/api/wh/moves', WH, ({ me, body }) => ({ id: tx(() => { const id = addMove(me, body); audit(me, 'stock_' + body.move_type, 'wh_move', id, { item: body.wh_item_id, qty: body.qty, unit_cost: body.unit_cost }); return id; }) }));
    R('GET', '/api/wh/moves', WH, ({ me, q }) => {
      let from = q('from') || today(), to = q('to') || from;
      if (!isDay(from) || !isDay(to)) fail('Invalid date');
      const itemW = q('item') ? 'AND m.wh_item_id=' + Number(q('item')) : '';
      const moves = S(`SELECT m.*, w.code, w.name, w.unit, u.full_name AS created_by_name FROM wh_moves m JOIN wh_items w ON w.id=m.wh_item_id
                       LEFT JOIN users u ON u.id=m.created_by WHERE date(m.created_at) BETWEEN ? AND ? ${itemW} ORDER BY m.id DESC`).all(from, to);
      const sum = (t) => r2(moves.filter((m) => m.move_type === t).reduce((a, m) => a + m.total_cost, 0));
      return { from, to, moves, totals: { in: sum('in'), out: sum('out'), waste: sum('waste') } };
    });

    // --- locations, pipelines, checkpoints, recipes, live sheet
    const STOCK_USERS = [...WH, 'kitchen'];
    const canUseLoc = (me, l) => me.role !== 'kitchen' || l.kind === 'kitchen';
    R('GET', '/api/locations', STOCK_USERS, () =>
      S(`SELECT l.*, (SELECT COUNT(*) FROM stock s WHERE s.location_id=l.id AND s.qty!=0) AS materials,
         (SELECT ROUND(COALESCE(SUM(s.qty*w.avg_cost),0),2) FROM stock s JOIN wh_items w ON w.id=s.wh_item_id WHERE s.location_id=l.id) AS value,
         (SELECT COUNT(*) FROM transfers t WHERE t.to_location_id=l.id AND t.status='sent') AS incoming
         FROM locations l ORDER BY active DESC, CASE kind WHEN 'warehouse' THEN 1 WHEN 'process' THEN 2 ELSE 3 END, name`).all());
    R('POST', '/api/locations', MGR, ({ me, body }) => {
      if (!str(body.name)) fail('Name is required');
      if (!LOC_KINDS.includes(body.kind)) fail('Type must be warehouse, process or kitchen');
      checkLimit('locations', S('SELECT COUNT(*) c FROM locations WHERE active=1').get().c);
      const id = Number(S('INSERT INTO locations(name, kind, note) VALUES (?,?,?)').run(str(body.name), body.kind, str(body.note)).lastInsertRowid);
      audit(me, 'location_created', 'location', id, body);
      return S('SELECT * FROM locations WHERE id=?').get(id);
    });
    R('PUT', '/api/locations/:id', MGR, ({ me, body, p }) => {
      const l = locRow(p.id);
      if (body.active !== undefined && !body.active) {
        if (S('SELECT COUNT(*) n FROM stock WHERE location_id=? AND qty!=0').get(l.id).n) fail(`${l.name} still holds stock. Send it on or count it to zero first.`);
        if (S(`SELECT COUNT(*) n FROM transfers WHERE (to_location_id=? OR from_location_id=?) AND status='sent'`).get(l.id, l.id).n) fail(`${l.name} has transfers waiting to be received.`);
      }
      if (body.kind && !LOC_KINDS.includes(body.kind)) fail('Invalid type');
      S('UPDATE locations SET name=?, kind=?, note=?, active=? WHERE id=?').run(str(body.name) || l.name, body.kind || l.kind,
        body.note !== undefined ? str(body.note) : l.note, body.active === undefined ? l.active : (body.active ? 1 : 0), l.id);
      audit(me, 'location_changed', 'location', l.id, body);
      return locRow(l.id);
    });
    R('GET', '/api/pipelines', STOCK_USERS, () => S('SELECT * FROM pipelines ORDER BY active DESC, id').all().map(pipelineGraph));
    function cleanGraph(g) {
      if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) fail('Pipeline drawing is missing');
      // each location appears once per pipeline; a repeated one is merged into the first
      const nodes = [], byLoc = {}, alias = {};
      for (const n of g.nodes) {
        const loc = locRow(n.location_id).id, id = String(n.id);
        if (byLoc[loc]) { alias[id] = byLoc[loc]; continue; }
        byLoc[loc] = id; alias[id] = id;
        nodes.push({ id, location_id: loc, x: Math.round(Number(n.x) || 0), y: Math.round(Number(n.y) || 0) });
      }
      const ids = new Set(nodes.map((n) => n.id));
      const edges = []; const seen = new Set();
      for (const e of g.edges) {
        const from = alias[String(e.from)], to = alias[String(e.to)];
        if (!ids.has(from) || !ids.has(to) || from === to || seen.has(from + '>' + to)) continue;
        seen.add(from + '>' + to); edges.push({ from, to });
      }
      return { nodes, edges };
    }
    R('POST', '/api/pipelines', MGR, ({ me, body }) => {
      if (!str(body.name)) fail('Pipeline name is required');
      const g = cleanGraph(body.graph || { nodes: [], edges: [] });
      const id = Number(S('INSERT INTO pipelines(name, description, graph) VALUES (?,?,?)').run(str(body.name), str(body.description), JSON.stringify(g)).lastInsertRowid);
      audit(me, 'pipeline_created', 'pipeline', id, { name: body.name });
      return pipelineGraph(S('SELECT * FROM pipelines WHERE id=?').get(id));
    });
    R('PUT', '/api/pipelines/:id', MGR, ({ me, body, p }) => {
      const pl = S('SELECT * FROM pipelines WHERE id=?').get(Number(p.id)); if (!pl) fail('Pipeline not found');
      const g = body.graph ? cleanGraph(body.graph) : JSON.parse(pl.graph || '{"nodes":[],"edges":[]}');
      S('UPDATE pipelines SET name=?, description=?, graph=?, active=?, updated_at=datetime(\'now\',\'localtime\') WHERE id=?').run(str(body.name) || pl.name,
        body.description !== undefined ? str(body.description) : pl.description, JSON.stringify(g), body.active === undefined ? pl.active : (body.active ? 1 : 0), pl.id);
      audit(me, 'pipeline_changed', 'pipeline', pl.id, { nodes: g.nodes.length, edges: g.edges.length });
      return pipelineGraph(S('SELECT * FROM pipelines WHERE id=?').get(pl.id));
    });

    // Checkpoint: everything a person at one stage needs on their phone
    R('GET', '/api/checkpoint/:id', STOCK_USERS, ({ me, p }) => {
      const l = locRow(p.id); if (!canUseLoc(me, l)) fail('Kitchen staff can only update kitchen stores', 403);
      return { location: l,
        stock: S(`SELECT s.qty, w.id, w.code, w.name, w.unit, w.avg_cost, w.min_qty FROM stock s JOIN wh_items w ON w.id=s.wh_item_id
                  WHERE s.location_id=? AND (s.qty!=0) ORDER BY w.name`).all(l.id),
        incoming: S(`SELECT t.*, w.name, w.unit, f.name AS from_name, u.full_name AS sent_by_name FROM transfers t JOIN wh_items w ON w.id=t.wh_item_id
                     JOIN locations f ON f.id=t.from_location_id LEFT JOIN users u ON u.id=t.sent_by WHERE t.to_location_id=? AND t.status='sent' ORDER BY t.id`).all(l.id),
        outgoing: S(`SELECT t.*, w.name, w.unit, d.name AS to_name FROM transfers t JOIN wh_items w ON w.id=t.wh_item_id JOIN locations d ON d.id=t.to_location_id
                     WHERE t.from_location_id=? AND t.status='sent' ORDER BY t.id`).all(l.id),
        next: nextStops(l.id),
        recent: S(`SELECT m.*, w.name, w.unit, u.full_name AS by_name, t2.name AS to_name FROM wh_moves m JOIN wh_items w ON w.id=m.wh_item_id
                   LEFT JOIN users u ON u.id=m.created_by LEFT JOIN locations t2 ON t2.id=m.to_location_id
                   WHERE m.location_id=? AND (m.ref IS NULL OR m.ref!='recipe') ORDER BY m.id DESC LIMIT 25`).all(l.id),
        used_today: S(`SELECT w.name, w.unit, ROUND(SUM(m.qty),3) qty FROM wh_moves m JOIN wh_items w ON w.id=m.wh_item_id
                       WHERE m.location_id=? AND m.move_type='out' AND date(m.created_at)=? GROUP BY w.id ORDER BY qty DESC`).all(l.id, today()) };
    });
    const guardLoc = (me, id) => { const l = locRow(id); if (!l.active) fail(`${l.name} is closed`); if (!canUseLoc(me, l)) fail('Kitchen staff can only update kitchen stores', 403); return l; };
    R('POST', '/api/stock/in', WH, ({ me, body }) => tx(() => {
      guardLoc(me, body.location_id);
      const id = stockIn(me, body); audit(me, 'stock_in', 'wh_move', id, { location: body.location_id, item: body.wh_item_id, qty: body.qty, unit_cost: body.unit_cost, supplier: body.supplier });
      return { id };
    }));
    R('POST', '/api/stock/waste', STOCK_USERS, ({ me, body }) => tx(() => {
      guardLoc(me, body.location_id);
      if (!str(body.note)) fail('Say why it was wasted');
      const id = stockOut(me, 'waste', body); audit(me, 'stock_waste', 'wh_move', id, { location: body.location_id, item: body.wh_item_id, qty: body.qty }, { reason: body.note });
      return { id };
    }));
    R('POST', '/api/stock/use', STOCK_USERS, ({ me, body }) => tx(() => {
      guardLoc(me, body.location_id);
      const id = stockOut(me, 'out', body); audit(me, 'stock_used', 'wh_move', id, { location: body.location_id, item: body.wh_item_id, qty: body.qty });
      return { id };
    }));
    // Send to the next stage: leaves this location now, arrives when the next stage confirms
    R('POST', '/api/transfers', STOCK_USERS, ({ me, body }) => tx(() => {
      const from = guardLoc(me, body.from_location_id), to = locRow(body.to_location_id);
      if (from.id === to.id) fail('Choose a different stage to send to');
      if (!to.active) fail(`${to.name} is closed`);
      const w = whItem(body.wh_item_id), q = r3(num(body.qty, 'Quantity', { allowZero: false }));
      needStock(from.id, w, q);
      bump(from.id, w.id, -q);
      const id = Number(S(`INSERT INTO transfers(from_location_id, to_location_id, wh_item_id, qty_sent, unit_cost, note, sent_by) VALUES (?,?,?,?,?,?,?)`)
        .run(from.id, to.id, w.id, q, w.avg_cost, str(body.note), me.id).lastInsertRowid);
      mv(me, { type: 'xfer_out', item: w.id, qty: q, unit_cost: w.avg_cost, loc: from.id, to: to.id, transfer_id: id, note: body.note });
      audit(me, 'transfer_sent', 'transfer', id, { from: from.name, to: to.name, item: w.name, qty: q });
      return { id };
    }));
    // The receiving stage confirms what really arrived; any shortfall is recorded as transit loss
    R('POST', '/api/transfers/:id/receive', STOCK_USERS, ({ me, body, p }) => tx(() => {
      const t = S('SELECT * FROM transfers WHERE id=?').get(Number(p.id)); if (!t) fail('Transfer not found');
      if (t.status !== 'sent') fail('This transfer was already received', 409, 'STALE');
      guardLoc(me, t.to_location_id);
      const got = r3(num(body.qty_received, 'Quantity received'));
      if (got > t.qty_sent + 1e-9) fail(`More than was sent (${t.qty_sent}). Record the extra as a separate receipt.`);
      bump(t.to_location_id, t.wh_item_id, got);
      S(`UPDATE transfers SET status='received', qty_received=?, received_by=?, received_at=datetime('now','localtime'), receive_note=? WHERE id=?`)
        .run(got, me.id, str(body.note), t.id);
      if (got) mv(me, { type: 'xfer_in', item: t.wh_item_id, qty: got, unit_cost: t.unit_cost, loc: t.to_location_id, transfer_id: t.id });
      const short = r3(t.qty_sent - got);
      if (short > 0) mv(me, { type: 'waste', item: t.wh_item_id, qty: short, unit_cost: t.unit_cost, loc: t.to_location_id, transfer_id: t.id, note: 'short on arrival' + (body.note ? ' · ' + body.note : '') });
      audit(me, 'transfer_received', 'transfer', t.id, { sent: t.qty_sent, received: got, short }, { reason: str(body.note) });
      return { id: t.id, short };
    }));
    // Processing (cutting, cleaning, marinating…): input in, output out, the difference is the yield loss. Cost carries over to the output.
    R('POST', '/api/stock/process', STOCK_USERS, ({ me, body }) => tx(() => {
      const l = guardLoc(me, body.location_id);
      const win = whItem(body.input_item_id), wout = whItem(body.output_item_id || body.input_item_id);
      const qin = r3(num(body.input_qty, 'Input quantity', { allowZero: false })), qout = r3(num(body.output_qty, 'Output quantity'));
      needStock(l.id, win, qin);
      const value = qin * win.avg_cost, outCost = qout > 0 ? value / qout : 0;
      bump(l.id, win.id, -qin);
      mv(me, { type: 'proc_out', item: win.id, qty: qin, unit_cost: win.avg_cost, loc: l.id, note: body.note, ref: 'process' });
      if (qout > 0) {
        const cur = whItem(wout.id), total = Math.max(0, cur.qty);
        S('UPDATE wh_items SET avg_cost=? WHERE id=?').run(r3(total + qout > 0 ? (total * cur.avg_cost + value) / (total + qout) : outCost), wout.id);
        bump(l.id, wout.id, qout);
        mv(me, { type: 'proc_in', item: wout.id, qty: qout, unit_cost: outCost, loc: l.id, note: body.note, ref: 'process' });
      }
      const yieldPct = win.id === wout.id || win.unit === wout.unit ? r2((qout / qin) * 100) : null;
      audit(me, 'processed', 'location', l.id, { input: `${qin} ${win.unit} ${win.name}`, output: `${qout} ${wout.unit} ${wout.name}`, yield: yieldPct });
      return { yield_pct: yieldPct, output_unit_cost: r2(outCost) };
    }));
    // Physical count: the difference is recorded as a count adjustment
    R('POST', '/api/stock/count', STOCK_USERS, ({ me, body }) => tx(() => {
      const l = guardLoc(me, body.location_id), w = whItem(body.wh_item_id);
      const counted = r3(num(body.counted, 'Counted quantity')), sys = stockAt(l.id, w.id), diff = r3(counted - sys);
      if (!diff) return { diff: 0 };
      const big = Math.abs(diff * w.avg_cost) >= 5000;
      const ap = big ? approve(me, body, `accept a count difference of ${diff} ${w.unit} ${w.name}`) : null;
      bump(l.id, w.id, diff);
      mv(me, { type: 'adjust', item: w.id, qty: diff, unit_cost: w.avg_cost, loc: l.id, note: 'count ' + (body.note || '') });
      audit(me, 'stock_count', 'location', l.id, { item: w.name, system: sys, counted, diff }, ap || { reason: str(body.note) });
      return { diff, system: sys };
    }));

    // Recipes (grammage)
    R('GET', '/api/recipes/:itemId', [...MGR, 'kitchen'], ({ p }) => {
      const it = itemRow(Number(p.itemId)); if (!it) fail('Item not found');
      const lines = S(`SELECT r.*, w.name, w.unit, w.avg_cost FROM recipe_lines r JOIN wh_items w ON w.id=r.wh_item_id WHERE item_id=? ORDER BY r.modifier_name IS NOT NULL, r.id`).all(it.id);
      const base = lines.filter((l) => !l.modifier_name).reduce((a, l) => a + l.qty * l.avg_cost, 0);
      return { item: it, lines, plate_cost: r2(base), food_cost_pct: it.price ? r2((base / it.price) * 100) : null };
    });
    R('PUT', '/api/recipes/:itemId', MGR, ({ me, body, p }) => tx(() => {
      const it = itemRow(Number(p.itemId)); if (!it) fail('Item not found');
      const lines = (body.lines || []).filter((l) => l.wh_item_id && Number(l.qty) > 0);
      S('DELETE FROM recipe_lines WHERE item_id=?').run(it.id);
      for (const l of lines) {
        whItem(l.wh_item_id);
        if (l.modifier_name && !it.modifiers.some((g) => g.name === l.modifier_group && g.options.some((o) => o.name === l.modifier_name))) fail(`"${l.modifier_name}" is not an option of ${it.name}`);
        S('INSERT INTO recipe_lines(item_id, wh_item_id, qty, modifier_group, modifier_name) VALUES (?,?,?,?,?)')
          .run(it.id, Number(l.wh_item_id), r3(num(l.qty, 'Recipe quantity', { allowZero: false })), str(l.modifier_group), str(l.modifier_name));
      }
      audit(me, 'recipe_changed', 'item', it.id, { lines: lines.length });
      return { ok: true, lines: lines.length };
    }));
    R('GET', '/api/recipes', MGR, () => S(`SELECT i.id, i.code, i.name, i.price, COUNT(r.id) lines, ROUND(COALESCE(SUM(CASE WHEN r.modifier_name IS NULL THEN r.qty*w.avg_cost END),0),2) plate_cost
      FROM items i LEFT JOIN recipe_lines r ON r.item_id=i.id LEFT JOIN wh_items w ON w.id=r.wh_item_id WHERE i.active=1 GROUP BY i.id ORDER BY i.category, i.name`).all());

    // Live stock sheet: every material at every location, in transit, flags
    R('GET', '/api/stock/live', STOCK_USERS, () => {
      const locs = S('SELECT id, name, kind FROM locations WHERE active=1 ORDER BY CASE kind WHEN \'warehouse\' THEN 1 WHEN \'process\' THEN 2 ELSE 3 END, name').all();
      const items = S('SELECT id, code, name, unit, category, min_qty, avg_cost, qty FROM wh_items WHERE active=1 ORDER BY category, name').all();
      const cells = {}; S('SELECT location_id, wh_item_id, qty FROM stock').all().forEach((s) => (cells[s.wh_item_id + ':' + s.location_id] = s.qty));
      const transit = {}; S(`SELECT wh_item_id, SUM(qty_sent) q FROM transfers WHERE status='sent' GROUP BY wh_item_id`).all().forEach((t) => (transit[t.wh_item_id] = t.q));
      const day = (type) => { const o = {}; S(`SELECT wh_item_id, SUM(qty) q FROM wh_moves WHERE move_type=? AND date(created_at)=? GROUP BY wh_item_id`).all(type, today()).forEach((x) => (o[x.wh_item_id] = x.q)); return o; };
      const inToday = day('in'), usedToday = day('out'), wasteToday = day('waste');
      const rows = items.map((w) => {
        const by = locs.map((l) => r3(cells[w.id + ':' + l.id] || 0));
        const total = r3(by.reduce((a, b) => a + b, 0) + (transit[w.id] || 0));
        return { ...w, by_location: by, in_transit: r3(transit[w.id] || 0), total, value: r2(total * w.avg_cost),
          in_today: r3(inToday[w.id] || 0), used_today: r3(usedToday[w.id] || 0), waste_today: r3(wasteToday[w.id] || 0),
          low: total <= w.min_qty, negative: by.some((q) => q < 0) };
      });
      const transfers = S(`SELECT t.*, w.name, w.unit, f.name AS from_name, d.name AS to_name FROM transfers t JOIN wh_items w ON w.id=t.wh_item_id
                           JOIN locations f ON f.id=t.from_location_id JOIN locations d ON d.id=t.to_location_id WHERE t.status='sent' ORDER BY t.id`).all();
      return { at: S(`SELECT datetime('now','localtime') t`).get().t, locations: locs, rows, transfers,
        totals: { value: r2(rows.reduce((a, r) => a + r.value, 0)), low: rows.filter((r) => r.low).length, negative: rows.filter((r) => r.negative).length } };
    });

    // --- online ordering (table QR + website), customer tracking, riders, live dashboard
    const orderSecret = () => {
      let v = (S(`SELECT value FROM settings WHERE key='order_secret'`).get() || {}).value;
      if (!v) { v = opts.newToken(); S(`INSERT INTO settings(key,value) VALUES('order_secret',?)`).run(v); }
      return v;
    };
    // short code printed in each table's QR so nobody can order to a table they are not sitting at
    const tableKey = (n) => opts.hmac(orderSecret(), 'table:' + n).slice(0, 10);
    const onOff = (k) => String(settings()[k]) === '1';
    const SYS = { id: null, full_name: 'Online order', role: 'admin' };
    R('GET', '/api/public/menu', null, ({ q }) => {
      const s = settings(), st = licenseState();
      const qr = usable(st) && st.features.includes('qr_ordering') && onOff('qr_ordering_on');
      const online = usable(st) && st.features.includes('online_ordering') && onOff('online_ordering_on');
      if (!qr && !online) fail('Online ordering is not open at this restaurant right now.', 403, 'CLOSED');
      const table = q('t') ? Number(q('t')) : null;
      if (table && (!qr || q('k') !== tableKey(table))) fail('This table QR code is not valid. Ask the staff for help.', 403);
      return { restaurant: s.restaurant_name, address: s.address, phone: s.phone, logo: s.logo || null, theme: themeOf(s), currency: s.currency, tax_percent: s.tax_percent,
        delivery_charges: s.delivery_charges, table, modes: table ? ['table'] : [...(online ? ['takeaway', 'delivery'] : [])],
        items: S(`SELECT id, code, name, name_ur, category, price, modifiers, sold_out FROM items WHERE active=1 ORDER BY category, name`).all()
          .map((i) => ({ ...i, modifiers: i.modifiers ? JSON.parse(i.modifiers) : [] })) };
    });
    R('POST', '/api/public/orders', null, ({ body }) => {
      const mode = body.mode, st = licenseState();
      if (!['table', 'takeaway', 'delivery'].includes(mode)) fail('Choose dine-in, takeaway or delivery');
      if (mode === 'table') {
        if (!(st.features.includes('qr_ordering') && onOff('qr_ordering_on'))) fail('Table ordering is closed', 403, 'CLOSED');
        if (body.table_key !== tableKey(Number(body.table_no))) fail('This table QR code is not valid', 403);
      } else {
        if (!(st.features.includes('online_ordering') && onOff('online_ordering_on'))) fail('Online ordering is closed', 403, 'CLOSED');
        if (!str(body.customer_name) || !/^[0-9+\- ]{7,20}$/.test(String(body.customer_phone || ''))) fail('Please enter your name and a valid phone number');
        if (mode === 'delivery' && !str(body.customer_address)) fail('Please enter your delivery address');
      }
      if (!Array.isArray(body.items) || !body.items.length || body.items.length > 40) fail('Your cart is empty');
      const pending = S(`SELECT COUNT(*) n FROM orders WHERE status='pending' AND customer_phone=?`).get(str(body.customer_phone) || '-').n;
      if (pending >= 3) fail('You already have orders waiting for the restaurant to accept. Please wait a moment.');
      const type = mode === 'table' ? 'dine_in' : mode;
      return tx(() => {
        const token = opts.newToken().slice(0, 20);
        const oid = Number(S(`INSERT INTO orders(order_type, table_no, customer_name, customer_phone, customer_address, customer_lat, customer_lng, note, status, channel, public_token, accept_status)
          VALUES (?,?,?,?,?,?,?,?,'pending',?,?,'pending')`).run(type, mode === 'table' ? Number(body.table_no) : null, str(body.customer_name), str(body.customer_phone), str(body.customer_address),
          Number(body.lat) || null, Number(body.lng) || null, str(body.note), mode === 'table' ? 'qr' : 'online', token).lastInsertRowid);
        saveLines(SYS, { id: oid, items: [] }, body.items.map((l) => ({ item_id: l.item_id, qty: Math.min(20, parseInt(l.qty, 10) || 1), modifiers: l.modifiers, note: l.note })), {});
        recalcTotals(oid, 0, type);
        audit(SYS, 'online_order_placed', 'order', oid, { mode, table: body.table_no, phone: body.customer_phone });
        return { token, order_id: oid, total: S('SELECT total FROM orders WHERE id=?').get(oid).total };
      });
    });
    function trackView(o) {
      const ks = kitchenStatus(o.id), done = o.status === 'paid' || o.board_status === 'delivered';
      const step = (key, label, ok, at) => ({ key, label, done: !!ok, at: at || null });
      const steps = [step('placed', 'Order placed', true, o.created_at), step('accepted', o.channel === 'pos' ? 'Order taken' : 'Accepted by the restaurant', o.status !== 'pending' && o.status !== 'rejected', o.accepted_at),
        step('cooking', 'Being prepared', ['preparing', 'partial', 'ready'].includes(ks) || done || ['out_for_delivery', 'ready'].includes(o.board_status)),
        step('ready', o.order_type === 'delivery' ? 'Packed and ready' : 'Ready', ks === 'ready' || done || ['out_for_delivery', 'ready'].includes(o.board_status))];
      if (o.order_type === 'delivery') steps.push(step('out', 'On the way', o.board_status === 'out_for_delivery' || o.board_status === 'delivered', o.picked_up_at), step('delivered', 'Delivered', o.board_status === 'delivered', o.delivered_at));
      else steps.push(step('done', o.order_type === 'dine_in' ? 'Served · bill paid' : 'Picked up', o.status === 'paid', o.closed_at));
      const rider = o.order_type === 'delivery' && o.rider_id && o.board_status === 'out_for_delivery'
        ? S(`SELECT u.full_name AS name, r.lat, r.lng, r.at FROM users u LEFT JOIN rider_locations r ON r.user_id=u.id WHERE u.id=?`).get(o.rider_id) : null;
      return { order_id: o.id, token_no: o.token_no, type: o.order_type, table_no: o.table_no, status: o.status, rejected: o.status === 'rejected', reject_reason: o.reject_reason,
        steps, items: S(`SELECT item_name, qty, modifiers, line_total FROM order_items WHERE order_id=? AND status='active'`).all(o.id).map((l) => ({ ...l, modifiers: l.modifiers ? JSON.parse(l.modifiers) : [] })),
        total: o.total, delivery_charges: o.delivery_charges, created_at: o.created_at, rider, customer: o.customer_lat ? { lat: o.customer_lat, lng: o.customer_lng } : null,
        restaurant: settings().restaurant_name, restaurant_phone: settings().phone, logo: settings().logo || null, theme: themeOf(settings()) };
    }
    R('GET', '/api/public/track/:token', null, ({ p }) => {
      const o = S('SELECT * FROM orders WHERE public_token=?').get(String(p.token)); if (!o) fail('Order not found', 404);
      return trackView(o);
    });
    // staff: a tracking link for any takeaway / delivery order (send it to the customer by SMS / WhatsApp)
    R('POST', '/api/orders/:id/tracking-link', ORDER_USERS, ({ me, p }) => {
      const o = getOrderFor(me, p.id);
      if (!hasFeature('tracking')) fail('Customer tracking needs a higher Zynverix plan.', 402, 'PLAN');
      let t = o.public_token; if (!t) { t = opts.newToken().slice(0, 20); S('UPDATE orders SET public_token=? WHERE id=?').run(t, o.id); }
      return { token: t, url: (settings().public_url || '').replace(/\/$/, '') + '/track/' + t };
    });
    const ONLINE_STAFF = ['admin', 'manager', 'cashier', 'waiter', 'delivery'];
    R('GET', '/api/online/pending', ONLINE_STAFF, ({ me }) => {
      const typeW = ['cashier', 'waiter'].includes(me.role) ? `AND order_type='dine_in'` : me.role === 'delivery' ? `AND order_type!='dine_in'` : '';
      return S(`SELECT * FROM orders WHERE status='pending' ${typeW} ORDER BY id`).all().map((o) => ({ ...o,
        items: S(`SELECT item_name, qty, modifiers, note, line_total FROM order_items WHERE order_id=?`).all(o.id).map((l) => ({ ...l, modifiers: l.modifiers ? JSON.parse(l.modifiers) : [] })) }));
    });
    R('POST', '/api/online/:id/accept', ONLINE_STAFF, ({ me, p }) => tx(() => {
      const o = S('SELECT * FROM orders WHERE id=?').get(Number(p.id));
      if (!o || o.status !== 'pending') fail('This order was already handled', 409, 'STALE');
      if (!canHandleType(me.role, o.order_type)) fail('Another counter handles this order', 403);
      if (o.order_type === 'dine_in') {
        const open = S(`SELECT id FROM orders WHERE status='open' AND order_type='dine_in' AND table_no=?`).get(o.table_no);
        if (open) { // the table already has a bill: add this round to it
          S('UPDATE order_items SET order_id=? WHERE order_id=?').run(open.id, o.id);
          const cur = S('SELECT discount FROM orders WHERE id=?').get(open.id);
          recalcTotals(open.id, cur.discount, 'dine_in'); sendToKitchen(me, open.id);
          S(`UPDATE orders SET status='merged', accept_status='accepted', accepted_at=datetime('now','localtime'), note=COALESCE(note,'') || ' → added to order #' || ? WHERE id=?`).run(open.id, o.id);
          S('UPDATE orders SET public_token=COALESCE(public_token, ?) WHERE id=?').run(o.public_token, open.id);
          audit(me, 'online_order_accepted', 'order', open.id, { from: o.id, merged: true });
          return loadOrder(open.id);
        }
      }
      const token = o.order_type === 'dine_in' ? null : 1 + S(`SELECT COALESCE(MAX(token_no),0) m FROM orders WHERE order_type!='dine_in' AND date(created_at)=?`).get(today()).m;
      S(`UPDATE orders SET status='open', accept_status='accepted', accepted_at=datetime('now','localtime'), token_no=?, created_by=?, board_status=? WHERE id=?`)
        .run(token, me.id, o.order_type === 'dine_in' ? null : 'preparing', o.id);
      sendToKitchen(me, o.id);
      audit(me, 'online_order_accepted', 'order', o.id, { channel: o.channel });
      return loadOrder(o.id);
    }));
    R('POST', '/api/online/:id/reject', ONLINE_STAFF, ({ me, body, p }) => {
      const o = S('SELECT * FROM orders WHERE id=?').get(Number(p.id));
      if (!o || o.status !== 'pending') fail('This order was already handled', 409, 'STALE');
      S(`UPDATE orders SET status='rejected', accept_status='rejected', reject_reason=?, closed_at=datetime('now','localtime') WHERE id=?`).run(str(body.reason) || 'Not available right now', o.id);
      audit(me, 'online_order_rejected', 'order', o.id, {}, { reason: str(body.reason) });
      return { ok: true };
    });
    R('GET', '/api/tables/qr', MGR, () => {
      const s = settings(); const base = (s.public_url || '').replace(/\/$/, '');
      const tables = []; for (let n = 1; n <= s.table_count; n++) tables.push({ table_no: n, url: `${base}/order?t=${n}&k=${tableKey(n)}`, path: `/order?t=${n}&k=${tableKey(n)}` });
      return { public_url: base, tables, online_url: base + '/order', online_path: '/order' };
    });

    // riders
    R('GET', '/api/riders', ['admin', 'manager', 'delivery'], () => S(`SELECT u.id, u.full_name, r.lat, r.lng, r.accuracy, r.at,
      (SELECT COUNT(*) FROM orders o WHERE o.rider_id=u.id AND o.status='open') AS active_jobs FROM users u LEFT JOIN rider_locations r ON r.user_id=u.id
      WHERE u.role='rider' AND u.active=1 ORDER BY u.full_name`).all());
    R('POST', '/api/orders/:id/assign-rider', ['admin', 'manager', 'delivery'], ({ me, body, p }) => {
      if (!hasFeature('riders')) fail('Rider tracking needs the Pro plan.', 402, 'PLAN');
      const o = getOrderFor(me, p.id);
      if (o.order_type !== 'delivery') fail('Only delivery orders get a rider');
      const r = body.rider_id ? S(`SELECT * FROM users WHERE id=? AND role='rider' AND active=1`).get(Number(body.rider_id)) : null;
      if (body.rider_id && !r) fail('Rider not found');
      S('UPDATE orders SET rider_id=?, rider_name=? WHERE id=?').run(r ? r.id : null, r ? r.full_name : null, o.id);
      audit(me, 'rider_assigned', 'order', o.id, { rider: r ? r.full_name : null });
      return loadOrder(o.id);
    });
    R('GET', '/api/rider/jobs', ['rider'], ({ me }) => S(`SELECT * FROM orders WHERE rider_id=? AND (status='open' OR date(closed_at)=?) ORDER BY status='open' DESC, id DESC`).all(me.id, today())
      .map((o) => ({ ...o, items: S(`SELECT item_name, qty FROM order_items WHERE order_id=? AND status='active'`).all(o.id), kitchen_status: kitchenStatus(o.id) })));
    R('POST', '/api/rider/jobs/:id/status', ['rider'], ({ me, body, p }) => {
      const o = S('SELECT * FROM orders WHERE id=? AND rider_id=?').get(Number(p.id), me.id); if (!o) fail('This delivery is not assigned to you', 403);
      if (body.status === 'picked_up') S(`UPDATE orders SET board_status='out_for_delivery', picked_up_at=datetime('now','localtime') WHERE id=?`).run(o.id);
      else if (body.status === 'delivered') S(`UPDATE orders SET board_status='delivered', delivered_at=datetime('now','localtime') WHERE id=?`).run(o.id);
      else fail('Invalid status');
      audit(me, 'rider_' + body.status, 'order', o.id, {});
      return { ok: true };
    });
    R('POST', '/api/rider/location', ['rider'], ({ me, body }) => {
      const lat = Number(body.lat), lng = Number(body.lng);
      if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) fail('Invalid location');
      S(`INSERT INTO rider_locations(user_id, lat, lng, accuracy, at) VALUES (?,?,?,?,datetime('now','localtime'))
         ON CONFLICT(user_id) DO UPDATE SET lat=excluded.lat, lng=excluded.lng, accuracy=excluded.accuracy, at=excluded.at`).run(me.id, lat, lng, Number(body.accuracy) || null);
      return { ok: true };
    });

    // owner live dashboard
    R('GET', '/api/live', MGR, () => {
      const t = today();
      const day = S(`SELECT COUNT(*) orders, COALESCE(SUM(total),0) sales FROM orders WHERE status='paid' AND date(closed_at)=?`).get(t);
      const byChannel = S(`SELECT COALESCE(channel,'pos') channel, COUNT(*) n, COALESCE(SUM(total),0) amount FROM orders WHERE status='paid' AND date(closed_at)=? GROUP BY channel`).all(t);
      const hourly = S(`SELECT CAST(strftime('%H', closed_at) AS INTEGER) h, SUM(total) amount, COUNT(*) n FROM orders WHERE status='paid' AND date(closed_at)=? GROUP BY h ORDER BY h`).all(t);
      const open = S(`SELECT order_type, COUNT(*) n, COALESCE(SUM(total),0) amount FROM orders WHERE status='open' GROUP BY order_type`).all();
      const pending = S(`SELECT COUNT(*) n FROM orders WHERE status='pending'`).get().n;
      const kitchen = S(`SELECT st.id, st.name, st.kitchen,
          SUM(CASE WHEN k.status='new' THEN 1 ELSE 0 END) waiting, SUM(CASE WHEN k.status IN ('accepted','preparing') THEN 1 ELSE 0 END) cooking,
          SUM(CASE WHEN k.status='ready' THEN 1 ELSE 0 END) ready, MIN(CASE WHEN k.status IN ('new','accepted','preparing') THEN k.created_at END) oldest
        FROM stations st LEFT JOIN kots k ON k.station_id=st.id AND k.created_at > datetime('now','localtime','-12 hours') WHERE st.active=1 GROUP BY st.id ORDER BY st.kitchen, st.name`).all();
      const speed = S(`SELECT ROUND(AVG((julianday(ready_at)-julianday(created_at))*1440),1) m FROM kots WHERE ready_at IS NOT NULL AND date(created_at)=?`).get(t).m;
      const now = S(`SELECT datetime('now','localtime') t`).get().t;
      const feed = S(`SELECT at, user_name, action, entity_id, details FROM audit_log WHERE action IN ('order_created','payment','online_order_placed','online_order_accepted','refund','order_cancelled','rider_picked_up','rider_delivered','ticket_ready')
                      ORDER BY id DESC LIMIT 25`).all().map((x) => ({ ...x, details: x.details ? JSON.parse(x.details) : null }));
      const riders = S(`SELECT u.id, u.full_name, r.lat, r.lng, r.at FROM users u LEFT JOIN rider_locations r ON r.user_id=u.id WHERE u.role='rider' AND u.active=1`).all()
        .map((r) => ({ ...r, jobs: S(`SELECT id, token_no, customer_name, customer_address, board_status FROM orders WHERE rider_id=? AND status='open'`).all(r.id) }));
      const low = S(`SELECT COUNT(*) n FROM wh_items WHERE active=1 AND qty <= min_qty`).get().n;
      return { now, today: { ...day, avg: day.orders ? r2(day.sales / day.orders) : 0, by_channel: byChannel, hourly }, open, pending, kitchen, avg_ticket_min: speed,
        feed, riders, low_stock: low, tables: settings().table_count };
    });

    // --- staff & salaries
    R('GET', '/api/employees', ADMIN, ({ q }) => S(`SELECT * FROM employees ${q('all') === '1' ? '' : 'WHERE active=1'} ORDER BY full_name`).all());
    R('POST', '/api/employees', ADMIN, ({ body }) => {
      if (!str(body.full_name)) fail('Employee name is required');
      const r = S('INSERT INTO employees(full_name, position, phone, cnic, monthly_salary, join_date) VALUES (?,?,?,?,?,?)')
        .run(str(body.full_name), str(body.position), str(body.phone), str(body.cnic), r2(num(body.monthly_salary, 'Monthly salary')), str(body.join_date));
      return S('SELECT * FROM employees WHERE id=?').get(Number(r.lastInsertRowid));
    });
    R('PUT', '/api/employees/:id', ADMIN, ({ body, p }) => {
      const e = S('SELECT * FROM employees WHERE id=?').get(Number(p.id)); if (!e) fail('Employee not found');
      const pick = (k) => (body[k] === undefined ? e[k] : str(body[k]));
      S('UPDATE employees SET full_name=?, position=?, phone=?, cnic=?, monthly_salary=?, join_date=?, active=? WHERE id=?')
        .run(pick('full_name') || e.full_name, pick('position'), pick('phone'), pick('cnic'),
          body.monthly_salary !== undefined ? r2(num(body.monthly_salary, 'Monthly salary')) : e.monthly_salary, pick('join_date'),
          body.active === undefined ? e.active : (body.active ? 1 : 0), e.id);
      return S('SELECT * FROM employees WHERE id=?').get(e.id);
    });
    R('GET', '/api/payroll', ADMIN, ({ q }) => { const m = q('month') || thisMonth(); if (!isMonth(m)) fail('Invalid month'); return payroll(m); });
    R('POST', '/api/salary-payments', ADMIN, ({ me, body }) => {
      const e = S('SELECT * FROM employees WHERE id=?').get(Number(body.employee_id)); if (!e) fail('Employee not found');
      if (!isMonth(body.month)) fail('Invalid month');
      const amount = r2(num(body.amount || 0, 'Amount')), bonus = r2(num(body.bonus || 0, 'Bonus')), deduction = r2(num(body.deduction || 0, 'Deduction'));
      if (!amount && !bonus && !deduction) fail('Enter an amount, bonus or deduction');
      const method = ['cash', 'bank'].includes(body.method) ? body.method : 'cash';
      const r = S('INSERT INTO salary_payments(employee_id, month, amount, bonus, deduction, method, note, created_by) VALUES (?,?,?,?,?,?,?,?)')
        .run(e.id, body.month, amount, bonus, deduction, method, str(body.note), me.id);
      return { id: Number(r.lastInsertRowid) };
    });
    R('DELETE', '/api/salary-payments/:id', ADMIN, ({ me, p }) => { const e = S('SELECT * FROM salary_payments WHERE id=?').get(Number(p.id)); S('DELETE FROM salary_payments WHERE id=?').run(Number(p.id)); audit(me, 'salary_entry_deleted', 'salary_payment', Number(p.id), e); return { ok: true }; });

    // --- expenses
    R('GET', '/api/expenses', MGR, ({ q }) => {
      const from = q('from') || thisMonth() + '-01', to = q('to') || today();
      if (!isDay(from) || !isDay(to)) fail('Invalid date');
      const rows = S(`SELECT e.*, u.full_name AS created_by_name FROM expenses e LEFT JOIN users u ON u.id=e.created_by
                      WHERE exp_date BETWEEN ? AND ? ORDER BY exp_date DESC, e.id DESC`).all(from, to);
      return { from, to, categories: EXPENSE_CATS, expenses: rows, total: r2(rows.reduce((a, x) => a + x.amount, 0)) };
    });
    R('POST', '/api/expenses', MGR, ({ me, body }) => {
      const d = body.exp_date || today(); if (!isDay(d)) fail('Invalid date');
      const r = S('INSERT INTO expenses(exp_date, category, description, amount, method, created_by) VALUES (?,?,?,?,?,?)')
        .run(d, str(body.category) || 'Other', str(body.description), r2(num(body.amount, 'Amount', { allowZero: false })),
          ['cash', 'card', 'bank'].includes(body.method) ? body.method : 'cash', me.id);
      return { id: Number(r.lastInsertRowid) };
    });
    R('DELETE', '/api/expenses/:id', MGR, ({ me, p }) => { const e = S('SELECT * FROM expenses WHERE id=?').get(Number(p.id)); S('DELETE FROM expenses WHERE id=?').run(Number(p.id)); audit(me, 'expense_deleted', 'expense', Number(p.id), e); return { ok: true }; });

    // --- cash & card register
    R('GET', '/api/cash-day', MGR, ({ q }) => { const d = q('day') || today(); if (!isDay(d)) fail('Invalid date'); return cashDay(d); });
    R('PUT', '/api/cash-day', MGR, ({ me, body }) => {
      const d = body.day || today(); if (!isDay(d)) fail('Invalid date');
      const cur = S('SELECT * FROM cash_days WHERE day=?').get(d);
      const opening = body.opening_cash !== undefined ? r2(num(body.opening_cash, 'Opening cash')) : (cur ? cur.opening_cash : 0);
      const counted = body.counted_cash === undefined ? (cur ? cur.counted_cash : null)
        : (body.counted_cash === '' || body.counted_cash === null ? null : r2(num(body.counted_cash, 'Counted cash')));
      const closing = counted != null;
      S(`INSERT INTO cash_days(day, opening_cash, counted_cash, note, closed_by, closed_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT(day) DO UPDATE SET opening_cash=excluded.opening_cash, counted_cash=excluded.counted_cash, note=excluded.note,
         closed_by=excluded.closed_by, closed_at=excluded.closed_at`)
        .run(d, opening, counted, body.note !== undefined ? str(body.note) : (cur ? cur.note : null), closing ? me.id : null,
          closing ? S(`SELECT datetime('now','localtime') t`).get().t : null);
      audit(me, closing ? 'day_closed' : 'opening_cash_set', 'cash_day', null, { day: d, opening, counted });
      return cashDay(d);
    });

    // --- dashboards & reports
    R('GET', '/api/dashboard', MGR, () => {
      const t = today(), m = thisMonth();
      const day = S(`SELECT COUNT(*) orders, COALESCE(SUM(total),0) sales, COALESCE(SUM(paid_cash),0) cash, COALESCE(SUM(paid_card),0) card,
                     COALESCE(SUM(paid_online),0) online FROM orders WHERE status='paid' AND date(created_at)=?`).get(t);
      const byType = S(`SELECT order_type, COUNT(*) orders, COALESCE(SUM(total),0) amount FROM orders WHERE status='paid' AND date(created_at)=? GROUP BY order_type`).all(t);
      const open = S(`SELECT order_type, COUNT(*) n, COALESCE(SUM(total),0) amount FROM orders WHERE status='open' GROUP BY order_type`).all();
      const low = S(`SELECT code, name, unit, qty, min_qty FROM wh_items WHERE active=1 AND qty <= min_qty ORDER BY name`).all();
      const used = S(`SELECT COALESCE(SUM(total_cost),0) v FROM wh_moves WHERE move_type!='in' AND date(created_at)=?`).get(t).v;
      const rep = monthlyReport(m);
      const last7 = S(`SELECT date(created_at) day, COUNT(*) orders, SUM(total) sales FROM orders WHERE status='paid'
                       AND date(created_at) > date('now','localtime','-7 days') GROUP BY day ORDER BY day`).all();
      return { today: t, day: { ...day, stock_used: r2(used) }, byType, open, low_stock: low, last7,
        month: { month: m, sales: rep.sales.net, orders: rep.sales.orders, cogs: rep.pnl.cogs, salaries: rep.pnl.salaries,
          expenses: rep.pnl.expenses, net_profit: rep.pnl.net_profit } };
    });
    R('GET', '/api/reports/monthly', MGR, ({ q }) => { const m = q('month') || thisMonth(); if (!isMonth(m)) fail('Invalid month'); return monthlyReport(m); });

    // ---------------------------------------------------------------- dispatcher
    function handle(method, path, query, body, token) {
      const q = (k) => (query && query.get ? query.get(k) : query ? query[k] : null);
      for (const rt of routes) {
        if (rt.method !== method) continue;
        const m = path.match(rt.re);
        if (!m) continue;
        let me = null;
        if (rt.roles) {
          me = token ? S(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`).get(token) : null;
          if (!me || !me.active) fail('Please log in again', 401);
          if (!rt.roles.includes(me.role)) fail('You do not have access to this', 403);
        }
        if (!ALWAYS_OPEN.test(path)) {
          const st = licenseState();
          if (!usable(st) && (method !== 'GET' || path.startsWith('/api/public')))
            fail(st.status === 'none' ? 'This POS has no license yet. Enter a license key or start the free trial.' : st.status === 'revoked' ? 'This license was cancelled by Zynverix. Contact support.' :
              'Your Zynverix subscription has ended. Renew it to keep taking orders; your data is safe and still readable.', 402, 'LICENSE');
          const rule = FEATURE_RULES.find(([re]) => re.test(path));
          if (rule && usable(st) && !st.features.includes(rule[1])) fail(`This needs a higher Zynverix plan (${rule[1].replace(/_/g, ' ')}).`, 402, 'PLAN');
        }
        return rt.fn({ me, body: body || {}, q, p: m.groups || {}, token });
      }
      fail('Not found', 404);
    }
    // print queue for the server's kitchen-printer worker
    const printQueue = {
      pending: () => S(`SELECT * FROM print_jobs WHERE status='queued' OR (status='retry' AND attempts<5) ORDER BY id LIMIT 10`).all()
        .map((j) => { const k = kotView(j.kot_id); return { ...j, text: k ? kotText(k, !!j.copy_of) : '' }; }),
      mark: (id, status, error) => S(`UPDATE print_jobs SET status=?, attempts=attempts+1, error=?, updated_at=datetime('now','localtime') WHERE id=?`).run(status, error || null, id),
    };
    // forgot owner password: only called by the server after Zynverix confirmed the owner (signed reset pass for this PC)
    const owners = () => S(`SELECT id, username, full_name FROM users WHERE role='admin' AND active=1 ORDER BY id`).all();
    const ownerReset = (username, password) => {
      const u = S(`SELECT * FROM users WHERE role='admin' AND active=1 AND username=?`).get(String(username || '').trim().toLowerCase());
      if (!u) fail('Choose the owner login to reset');
      if (String(password || '').length < 6) fail('Choose a password of at least 6 characters');
      S('UPDATE users SET password_hash=? WHERE id=?').run(opts.hashPassword(String(password)), u.id);
      audit(null, 'owner_password_reset', 'user', u.id, { username: u.username, via: 'Zynverix account' });
      return { username: u.username, full_name: u.full_name };
    };
    return { handle, HttpError, printQueue, owner: { list: owners, reset: ownerReset }, pra: { jobs: praJobs, result: praResult }, license: { state: licenseState, set: setLicense, installId, restaurantName: () => S(`SELECT value FROM settings WHERE key='restaurant_name'`).get()?.value || '', accountToken: () => S(`SELECT value FROM settings WHERE key='account_token'`).get()?.value || null, revoked: (v) => S('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('license_revoked', v ? '1' : '0'), checked: () => S('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('license_checked_at', nowIso()) }, constants: { ROLES, ORDER_TYPES, PAY_METHODS, BOARD_STATUSES, EXPENSE_CATS } };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createApi };
  else root.createApi = createApi;
})(typeof window !== 'undefined' ? window : globalThis);
