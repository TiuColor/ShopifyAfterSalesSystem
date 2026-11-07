/**
 * YOIMOIMO admin v2.7 — run on Vultr: node patch-server.js
 * Idempotent. Inserts AUTH GATE early + AUTH/FORM OPTIONS before app.listen.
 * Seeds admin_users + form_options when missing.
 */
const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();
const serverPath = fs.existsSync(path.join(ROOT, 'server.js'))
  ? path.join(ROOT, 'server.js')
  : null;
if (!serverPath) {
  console.error('server.js not found in', ROOT);
  process.exit(1);
}

const MARK_BEGIN = '// === AUTH + FORM OPTIONS (v2.7) BEGIN ===';
const MARK_END = '// === AUTH + FORM OPTIONS (v2.7) END ===';
const EARLY_BEGIN = '// === AUTH GATE EARLY (v2.7) BEGIN ===';
const EARLY_END = '// === AUTH GATE EARLY (v2.7) END ===';

const OLD_BLOCKS = [
  ['// === FORM OPTIONS (v2.6) BEGIN ===', '// === FORM OPTIONS (v2.6) END ==='],
  [MARK_BEGIN, MARK_END],
  [EARLY_BEGIN, EARLY_END],
];

function escRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const EARLY_SNIPPET = `
${EARLY_BEGIN}
app.use(function __yoimoimoAuthGate(req, res, next) {
  if (typeof global.__yoimoimoRequireWriteAuth === 'function') {
    return global.__yoimoimoRequireWriteAuth(req, res, next);
  }
  next();
});
${EARLY_END}
`.trim();

const SNIPPET = `
${MARK_BEGIN}
const __crypto = require('crypto');
const __ADMIN_TOKEN_SECRET = process.env.ADMIN_TOKEN_SECRET || 'yoimoimo-admin-v27-secret';
const __adminSessions = new Map();
const __SUPER_MENUS = ['links', 'mapping', 'warranty', 'email', 'permissions'];
const __TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function __hashPassword(password) {
  const salt = __crypto.randomBytes(16).toString('hex');
  const hash = __crypto.scryptSync(String(password), salt, 64).toString('hex');
  return salt + ':' + hash;
}
function __verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split(':');
    if (parts.length !== 2) return false;
    const salt = parts[0];
    const hash = parts[1];
    const hashBuf = Buffer.from(hash, 'hex');
    const test = __crypto.scryptSync(String(password), salt, 64);
    if (hashBuf.length !== test.length) return false;
    return __crypto.timingSafeEqual(hashBuf, test);
  } catch (e) {
    return false;
  }
}
function __issueToken(user) {
  const token = __crypto.randomBytes(32).toString('hex');
  let menus = [];
  if (user.role === 'super' || user.username === 'color') {
    menus = __SUPER_MENUS.slice();
  } else {
    try {
      menus = JSON.parse(user.menus || '[]');
      if (!Array.isArray(menus)) menus = [];
    } catch (e) {
      menus = [];
    }
  }
  __adminSessions.set(token, {
    userId: user.id,
    username: user.username,
    role: user.role,
    menus: menus,
    exp: Date.now() + __TOKEN_TTL_MS,
  });
  return { token, menus };
}
function __getBearer(req) {
  const h = req.headers.authorization || req.headers.Authorization || '';
  const m = String(h).match(/^Bearer\\s+(.+)$/i);
  return m ? m[1].trim() : '';
}
function __authSession(req) {
  const token = __getBearer(req);
  if (!token) return null;
  const sess = __adminSessions.get(token);
  if (!sess) return null;
  if (sess.exp < Date.now()) {
    __adminSessions.delete(token);
    return null;
  }
  return sess;
}
function __requireAuth(req, res, next) {
  const sess = __authSession(req);
  if (!sess) return res.status(401).json({ ok: false, error: '未登录或已过期' });
  req.admin = sess;
  next();
}
function __requireSuper(req, res, next) {
  const sess = __authSession(req);
  if (!sess) return res.status(401).json({ ok: false, error: '未登录或已过期' });
  if (sess.role !== 'super') return res.status(403).json({ ok: false, error: '无权限' });
  req.admin = sess;
  next();
}

global.__yoimoimoRequireWriteAuth = function (req, res, next) {
  const p = req.path || (req.url || '').split('?')[0];
  const isWrite =
    req.method === 'POST' &&
    (p === '/api/save-links' ||
      p === '/api/save-mappings' ||
      p === '/api/save-mail-config' ||
      p === '/api/save-mail-template' ||
      p === '/api/test-email' ||
      p === '/api/save-form-options');
  if (!isWrite) return next();
  const sess = __authSession(req);
  if (!sess) return res.status(401).json({ ok: false, error: '未登录或已过期' });
  req.admin = sess;
  next();
};

try {
  db.run(\`CREATE TABLE IF NOT EXISTS form_options (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    field_key TEXT NOT NULL,
    label TEXT NOT NULL,
    value TEXT NOT NULL,
    sort_order INTEGER DEFAULT 0
  )\`);
} catch (e) { console.error('form_options create', e); }

try {
  db.run(\`CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    menus TEXT DEFAULT '[]',
    created_at TEXT DEFAULT (datetime('now'))
  )\`);
} catch (e) { console.error('admin_users create', e); }

function __seedUserIfMissing(username, password, role, menusJson) {
  db.get('SELECT id FROM admin_users WHERE username = ?', [username], (err, row) => {
    if (err) return console.error('seed user lookup', username, err);
    if (row) return;
    db.run(
      'INSERT INTO admin_users (username, password_hash, role, menus) VALUES (?, ?, ?, ?)',
      [username, __hashPassword(password), role, menusJson],
      (e2) => {
        if (e2) console.error('seed user insert', username, e2);
        else console.log('seeded admin user:', username, role);
      }
    );
  });
}
__seedUserIfMissing('color', '258369zX@', 'super', JSON.stringify(__SUPER_MENUS));
__seedUserIfMissing('admin', '20261020Yo', 'staff', '[]');

db.get('SELECT COUNT(*) AS c FROM form_options', [], (err, row) => {
  if (err) return console.error('form_options count', err);
  if (row && row.c > 0) return;
  let seedPath = require('path').join(process.cwd(), 'seed-form-options.json');
  if (!require('fs').existsSync(seedPath)) {
    seedPath = require('path').join(process.cwd(), 'seed.json');
  }
  if (!require('fs').existsSync(seedPath)) {
    console.log('no seed-form-options.json — skip form_options seed');
    return;
  }
  try {
    const list = JSON.parse(require('fs').readFileSync(seedPath, 'utf8'));
    const stmt = db.prepare(
      'INSERT INTO form_options (field_key, label, value, sort_order) VALUES (?, ?, ?, ?)'
    );
    (list || []).forEach((r, i) => {
      stmt.run(
        String(r.field_key || 'Platform').trim(),
        String(r.label || '').trim(),
        String(r.value || '').trim(),
        r.sort_order != null ? Number(r.sort_order) : i
      );
    });
    stmt.finalize((e2) => {
      if (e2) console.error('seed form_options', e2);
      else console.log('seeded form_options:', (list || []).length);
    });
  } catch (e) {
    console.error('seed form_options parse', e);
  }
});

app.post('/api/admin/login', (req, res) => {
  const username = String((req.body && req.body.username) || '').trim();
  const password = String((req.body && req.body.password) || '');
  if (!username || !password) {
    return res.status(400).json({ ok: false, error: '请输入账号和密码' });
  }
  db.get('SELECT * FROM admin_users WHERE username = ?', [username], (err, user) => {
    if (err) return res.status(500).json({ ok: false, error: err.message });
    if (!user || !__verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ ok: false, error: '账号或密码错误' });
    }
    const issued = __issueToken(user);
    res.json({
      ok: true,
      token: issued.token,
      username: user.username,
      role: user.role,
      menus: issued.menus,
    });
  });
});

app.post('/api/admin/logout', (req, res) => {
  const token = __getBearer(req);
  if (token) __adminSessions.delete(token);
  res.json({ ok: true });
});

app.get('/api/admin/me', (req, res) => {
  const sess = __authSession(req);
  if (!sess) return res.status(401).json({ ok: false, error: '未登录或已过期' });
  res.json({
    ok: true,
    username: sess.username,
    role: sess.role,
    menus: sess.role === 'super' ? __SUPER_MENUS.slice() : sess.menus,
  });
});

app.get('/api/admin/users', __requireSuper, (req, res) => {
  db.all(
    'SELECT id, username, role, menus, created_at FROM admin_users ORDER BY id ASC',
    [],
    (err, rows) => {
      if (err) return res.status(500).json({ ok: false, error: err.message });
      res.json({ ok: true, users: rows || [] });
    }
  );
});

app.post('/api/admin/users', __requireSuper, (req, res) => {
  const username = String((req.body && req.body.username) || '').trim();
  const password = String((req.body && req.body.password) || '');
  let menus = (req.body && req.body.menus) || [];
  if (!Array.isArray(menus)) menus = [];
  menus = menus.filter((m) => ['links', 'mapping', 'warranty', 'email'].indexOf(m) >= 0);
  if (!username || !password) {
    return res.status(400).json({ ok: false, error: '请填写账号和密码' });
  }
  if (username === 'color') {
    return res.status(400).json({ ok: false, error: '不能创建 color 账号' });
  }
  db.run(
    'INSERT INTO admin_users (username, password_hash, role, menus) VALUES (?, ?, ?, ?)',
    [username, __hashPassword(password), 'staff', JSON.stringify(menus)],
    function (err) {
      if (err) {
        if (String(err.message).indexOf('UNIQUE') >= 0) {
          return res.status(400).json({ ok: false, error: '账号已存在' });
        }
        return res.status(500).json({ ok: false, error: err.message });
      }
      res.json({ ok: true, id: this.lastID });
    }
  );
});

app.put('/api/admin/users/:id', __requireSuper, (req, res) => {
  const id = Number(req.params.id);
  db.get('SELECT * FROM admin_users WHERE id = ?', [id], (err, user) => {
    if (err) return res.status(500).json({ ok: false, error: err.message });
    if (!user) return res.status(404).json({ ok: false, error: '用户不存在' });
    if (user.username === 'color' || user.role === 'super') {
      return res.status(400).json({ ok: false, error: '不能修改超级账号权限' });
    }
    const updates = [];
    const params = [];
    if (req.body && req.body.password) {
      updates.push('password_hash = ?');
      params.push(__hashPassword(req.body.password));
    }
    if (req.body && Array.isArray(req.body.menus)) {
      const menus = req.body.menus.filter(
        (m) => ['links', 'mapping', 'warranty', 'email'].indexOf(m) >= 0
      );
      updates.push('menus = ?');
      params.push(JSON.stringify(menus));
    }
    if (!updates.length) return res.json({ ok: true });
    params.push(id);
    db.run(
      'UPDATE admin_users SET ' + updates.join(', ') + ' WHERE id = ?',
      params,
      (e2) => {
        if (e2) return res.status(500).json({ ok: false, error: e2.message });
        res.json({ ok: true });
      }
    );
  });
});

app.delete('/api/admin/users/:id', __requireSuper, (req, res) => {
  const id = Number(req.params.id);
  db.get('SELECT * FROM admin_users WHERE id = ?', [id], (err, user) => {
    if (err) return res.status(500).json({ ok: false, error: err.message });
    if (!user) return res.status(404).json({ ok: false, error: '用户不存在' });
    if (user.username === 'color' || user.role === 'super') {
      return res.status(400).json({ ok: false, error: '不能删除超级账号' });
    }
    if (req.admin && req.admin.userId === user.id) {
      return res.status(400).json({ ok: false, error: '不能删除自己' });
    }
    db.run('DELETE FROM admin_users WHERE id = ?', [id], (e2) => {
      if (e2) return res.status(500).json({ ok: false, error: e2.message });
      res.json({ ok: true });
    });
  });
});

app.get('/api/get-form-options', (req, res) => {
  const fieldKey = req.query.field_key ? String(req.query.field_key) : '';
  if (fieldKey) {
    db.all(
      'SELECT field_key, label, value, sort_order FROM form_options WHERE field_key = ? ORDER BY sort_order ASC, id ASC',
      [fieldKey],
      (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(rows || []);
      }
    );
  } else {
    db.all(
      'SELECT field_key, label, value, sort_order FROM form_options ORDER BY sort_order ASC, id ASC',
      [],
      (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(rows || []);
      }
    );
  }
});

app.get('/api/form-options', (req, res) => {
  db.all(
    'SELECT field_key, label, value, sort_order FROM form_options ORDER BY sort_order ASC, id ASC',
    [],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      const list = rows || [];
      const grouped = {};
      list.forEach((r) => {
        if (!grouped[r.field_key]) grouped[r.field_key] = [];
        grouped[r.field_key].push({ label: r.label, value: r.value });
      });
      res.json({ options: list, grouped });
    }
  );
});

app.post('/api/save-form-options', (req, res) => {
  const body = req.body;
  if (body && body.field_key && Array.isArray(body.rows)) {
    const fieldKey = String(body.field_key).trim();
    const rows = body.rows;
    db.serialize(() => {
      db.run('DELETE FROM form_options WHERE field_key = ?', [fieldKey], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        const stmt = db.prepare(
          'INSERT INTO form_options (field_key, label, value, sort_order) VALUES (?, ?, ?, ?)'
        );
        rows.forEach((r, i) => {
          stmt.run(
            fieldKey,
            String(r.label || '').trim(),
            String(r.value || '').trim(),
            r.sort_order != null ? Number(r.sort_order) : i
          );
        });
        stmt.finalize((e2) => {
          if (e2) return res.status(500).json({ error: e2.message });
          res.json({ ok: true, field_key: fieldKey, count: rows.length });
        });
      });
    });
    return;
  }
  const rows = Array.isArray(body) ? body : [];
  db.serialize(() => {
    db.run('DELETE FROM form_options', (err) => {
      if (err) return res.status(500).json({ error: err.message });
      const stmt = db.prepare(
        'INSERT INTO form_options (field_key, label, value, sort_order) VALUES (?, ?, ?, ?)'
      );
      rows.forEach((r, i) => {
        stmt.run(
          String(r.field_key || 'Platform').trim(),
          String(r.label || '').trim(),
          String(r.value || '').trim(),
          r.sort_order != null ? Number(r.sort_order) : i
        );
      });
      stmt.finalize((e2) => {
        if (e2) return res.status(500).json({ error: e2.message });
        res.json({ ok: true, count: rows.length });
      });
    });
  });
});
${MARK_END}
`.trim();

let codeSrc = fs.readFileSync(serverPath, 'utf8');
const bak = serverPath + '.bak-v27-' + Date.now();
fs.copyFileSync(serverPath, bak);
console.log('backup:', bak);

OLD_BLOCKS.forEach(([b, e]) => {
  const re = new RegExp(escRe(b) + '[\\s\\S]*?' + escRe(e), 'm');
  if (re.test(codeSrc)) {
    codeSrc = codeSrc.replace(re, '\n');
    console.log('removed old block:', b);
  }
});

// Insert early auth gate after express.json / bodyParser if present
const earlyAnchors = [
  /app\.use\(\s*express\.json\s*\(\s*\)\s*\)\s*;?/,
  /app\.use\(\s*bodyParser\.json\s*\(\s*\)\s*\)\s*;?/,
  /app\.use\(\s*express\.urlencoded\s*\([^)]*\)\s*\)\s*;?/,
];
let earlyInserted = false;
for (const re of earlyAnchors) {
  if (re.test(codeSrc)) {
    codeSrc = codeSrc.replace(re, (m) => m + '\n\n' + EARLY_SNIPPET + '\n');
    earlyInserted = true;
    console.log('inserted AUTH GATE EARLY after', re);
    break;
  }
}
if (!earlyInserted) {
  const idx = codeSrc.search(/app\.(get|post|put|delete)\s*\(/);
  if (idx >= 0) {
    codeSrc = codeSrc.slice(0, idx) + EARLY_SNIPPET + '\n\n' + codeSrc.slice(idx);
    earlyInserted = true;
    console.log('inserted AUTH GATE EARLY before first route (fallback)');
  }
}
if (!earlyInserted) {
  console.warn('WARN: could not insert early auth gate — write APIs may stay open until gate is placed manually');
}

const listenRe = /app\.listen\s*\(/;
if (!listenRe.test(codeSrc)) {
  console.error('Cannot find app.listen( in server.js — insert manually');
  process.exit(2);
}
codeSrc = codeSrc.replace(listenRe, SNIPPET + '\n\napp.listen(');
console.log('inserted AUTH + FORM OPTIONS (v2.7) before app.listen');

fs.writeFileSync(serverPath, codeSrc);
console.log('server.js patched OK');

if (!fs.existsSync(path.join(ROOT, 'seed-form-options.json'))) {
  console.log('note: place seed-form-options.json in', ROOT, 'before pm2 restart if form_options table is empty');
}
