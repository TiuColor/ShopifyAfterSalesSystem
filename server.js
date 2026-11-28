const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const axios = require('axios');
const nodemailer = require('nodemailer');
require('dotenv').config();


function formatBeijingSubmitTime(d) {
  const date = d || new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(date);
  const get = (t) => {
    const x = parts.find((p) => p.type === t);
    return x ? x.value : '';
  };
  const hour = get('hour') === '24' ? '00' : get('hour');
  return get('year') + '-' + get('month') + '-' + get('day') + ' ' + hour + ':' + get('minute') + ':' + get('second');
}


const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors({ origin: ['https://yoimoimolife.com', 'https://www.yoimoimolife.com', 'https://api.yoimoimolife.com', 'https://h5.yoimoimolife.com'], credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// === AUTH GATE EARLY (v2.7) BEGIN ===
app.use(function __yoimoimoAuthGate(req, res, next) {
  if (typeof global.__yoimoimoRequireWriteAuth === 'function') {
    return global.__yoimoimoRequireWriteAuth(req, res, next);
  }
  next();
});
// === AUTH GATE EARLY (v2.7) END ===
 // v3.3：接主题自写 HTML 表单的普通表单提交

const db = new sqlite3.Database('/root/yoimoimoli-api/submissions.db');

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS records (id INTEGER PRIMARY KEY AUTOINCREMENT, form_type TEXT, page_url TEXT, raw_data TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  db.run(`CREATE TABLE IF NOT EXISTS field_mappings (id INTEGER PRIMARY KEY AUTOINCREMENT, feishu_field TEXT UNIQUE, shopify_key TEXT)`);
  db.run(`CREATE TABLE IF NOT EXISTS portal_links (id INTEGER PRIMARY KEY AUTOINCREMENT, link_key TEXT UNIQUE, url TEXT)`);
  db.run(`CREATE TABLE IF NOT EXISTS warranty_records (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT, platform TEXT, country TEXT, product_model TEXT, name TEXT, email TEXT, phone TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  db.run(`CREATE TABLE IF NOT EXISTS support_tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_no TEXT UNIQUE, issue_type TEXT, description TEXT, attachments TEXT, order_id TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  db.run(`CREATE TABLE IF NOT EXISTS mail_configs (id INTEGER PRIMARY KEY AUTOINCREMENT, config_key TEXT UNIQUE, config_value TEXT)`);
  db.run(`CREATE TABLE IF NOT EXISTS mail_templates (id INTEGER PRIMARY KEY AUTOINCREMENT, template_key TEXT UNIQUE, subject TEXT, body TEXT)`);

  db.run(`ALTER TABLE warranty_records ADD COLUMN product_model TEXT`, (err) => {});

  const stmtLinks = db.prepare(`INSERT OR IGNORE INTO portal_links (link_key, url) VALUES (?, ?)`);
  stmtLinks.run('warranty', ''); stmtLinks.run('support', ''); stmtLinks.run('manual', ''); stmtLinks.run('faq', ''); stmtLinks.run('recipes', ''); stmtLinks.run('official_website', ''); stmtLinks.finalize();

  db.run(`INSERT OR IGNORE INTO mail_templates (template_key, subject, body) VALUES ('warranty_success', '您的质保已成功激活 - {{brandName}}', '亲爱的 {{name}}，\n\n感谢您购买 {{brandName}}！您的设备（订单号：{{orderId}}）已成功激活官方质保。\n\n请妥善保管此邮件作为凭证。')`);
});

const deepFind = (obj, targetKey) => {
  const lowerTarget = targetKey.toLowerCase();
  for (let key in obj) {
    const val = obj[key]; const lowerKey = key.toLowerCase();
    if (lowerKey === lowerTarget || lowerKey.includes(lowerTarget)) { if (typeof val !== 'object' || val === null) return val; }
    if (lowerTarget.includes('custom.')) { const stripped = lowerTarget.replace('custom.', ''); if (lowerKey.includes(stripped) && (typeof val !== 'object' || val === null)) return val; }
    if (typeof val === 'object' && val !== null) { const found = deepFind(val, targetKey); if (found) return found; }
  }
  return "";
};

const platformMap = { 'Amazon': 'AM', 'OTTO': 'OT', 'TikTok Shop': 'TK', 'Official Store': 'OS', 'Other': 'OT', 'amazon': 'AM', 'otto': 'OT' };
const countryMap = { 'United States': 'US', 'Germany': 'DE', 'United Kingdom': 'UK', 'France': 'FR', 'Canada': 'CA', 'Other': 'OT', 'US': 'US', 'UK': 'UK' };

// --- 1. H5 质保提交 ---
app.post('/api/submit-warranty', (req, res) => {
  const { platform, country, product_model, email, phone } = req.body;
  const orderId = req.body.order_id || req.body.orderId;
  const finalName = req.body.name || req.body.fullName || '';

  const stmt = db.prepare(`INSERT INTO warranty_records (order_id, platform, country, product_model, name, email, phone) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  stmt.run([orderId, platform, country, product_model, finalName, email, phone], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    
    // 发邮件
    db.all("SELECT config_key, config_value FROM mail_configs", [], (err, configRows) => {
      if (!err && configRows.length > 0) {
        const config = {}; configRows.forEach(r => config[r.config_key] = r.config_value);
        if (config.smtp_host && config.smtp_user && config.smtp_pass) {
          const transporter = nodemailer.createTransport({ host: config.smtp_host, port: parseInt(config.smtp_port || '465'), secure: config.smtp_port === '465', auth: { user: config.smtp_user, pass: config.smtp_pass } });
          db.get("SELECT subject, body FROM mail_templates WHERE template_key = 'warranty_success'", [], (err, tpl) => {
             let subject = tpl ? tpl.subject : 'Warranty Activated'; let body = tpl ? tpl.body : 'Your warranty is activated.';
             subject = subject.replace(/{{orderId}}/g, orderId).replace(/{{name}}/g, finalName).replace(/{{brandName}}/g, 'FROSTFLOW');
             body = body.replace(/{{orderId}}/g, orderId).replace(/{{name}}/g, finalName).replace(/{{brandName}}/g, 'FROSTFLOW');
             transporter.sendMail({ from: `"FROSTFLOW Support" <${config.smtp_user}>`, to: email, subject: subject, text: body }).catch(e => console.error(e.message));
          });
        }
      }
    });

    // 推飞书
    if (process.env.FEISHU_WEBHOOK_URL) {
      const formattedData = {
        "custom.platform": platformMap[platform] || platform,
        "country": countryMap[country] || country,
        "custom.ordernumber_1": orderId,
        "email": email,
        "name": finalName, 
        "first_name": finalName,
        "phone_number": phone,
        "product_model": product_model
      };

      db.all("SELECT feishu_field, shopify_key FROM field_mappings", [], (err, rules) => {
        if (!err) {
          const mappedData = {};
          rules.forEach(rule => {
            if (rule.feishu_field === '来源') { mappedData[rule.feishu_field] = 'Web'; }
            else { mappedData[rule.feishu_field] = deepFind(formattedData, rule.shopify_key) || ""; }
          });
          if (mappedData && typeof mappedData === 'object') { mappedData['提交时间'] = formatBeijingSubmitTime(); }
        axios.post(process.env.FEISHU_WEBHOOK_URL, mappedData).catch(e => console.error(e.message));
        }
      });
    }

    res.json({ success: true, id: this.lastID });
  }); stmt.finalize();
});

// --- 2. Shopify 质保提交 (v3.3：直接 POST，扁平命名字段；兼容旧 JSON 格式) ---
app.post('/api/shopify-form', async (req, res) => {
  try {
    const isFormPost = req.is('application/x-www-form-urlencoded');
    const formType = req.body.formType || 'warranty';
    const isContact = formType === 'contact';
    const pageUrl = req.body.pageUrl || '';
    let data;

    if (req.body.data && typeof req.body.data === 'object') {
      // 旧格式：JSON { formType, pageUrl, data }（Pixel / 手动测试），保持兼容
      data = req.body.data;
    } else {
      // 新格式：主题自写 HTML 表单直接 POST 的扁平字段，转成映射表认识的带名字段
      const platform = req.body.platform || '';
      const country = req.body.country || '';
      const product_model = req.body.product_model || '';
      const orderId = req.body.order_id || req.body.ordernumber || req.body.orderNumber || '';
      const email = req.body.email || '';
      const finalName = req.body.first_name || req.body.name || req.body.fullName || '';
      const phone = req.body.phone || '';
      const message = req.body.message || req.body.comment || '';
      data = {
        "custom.platform": platformMap[platform] || platform,
        "country": countryMap[country] || country,
        "custom.ordernumber_1": orderId,
        "email": email,
        "name": finalName,
        "first_name": finalName,
        "phone_number": phone,
        "product_model": product_model,
        "message": message
      };
    }
    data.__formType = formType;

    db.run(`INSERT INTO records (form_type, page_url, raw_data) VALUES (?, ?, ?)`, [formType, pageUrl, JSON.stringify(data)]);

    // 🎯 从传来的数据里提取关键信息用于发信
    let email = "", name = "", orderId = "";

    // 穷举所有可能的字段名
    for (let key in data) {
      const lowerKey = key.toLowerCase();
      if (lowerKey.includes('email')) email = data[key];
      if (lowerKey.includes('first_name') || lowerKey === 'name') name = data[key];
      if (lowerKey.includes('ordernumber')) orderId = data[key];
    }

    // 🔥 触发自动发信逻辑（Contact 表单不发质保激活邮件）
    if (email && !isContact) {
      db.all("SELECT config_key, config_value FROM mail_configs", [], (err, configRows) => {
        if (!err && configRows.length > 0) {
          const config = {}; configRows.forEach(r => config[r.config_key] = r.config_value);
          if (config.smtp_host && config.smtp_user && config.smtp_pass) {
            const transporter = nodemailer.createTransport({ host: config.smtp_host, port: parseInt(config.smtp_port || '465'), secure: config.smtp_port === '465', auth: { user: config.smtp_user, pass: config.smtp_pass } });
            db.get("SELECT subject, body FROM mail_templates WHERE template_key = 'warranty_success'", [], (err, tpl) => {
               let subject = tpl ? tpl.subject : 'Warranty Activated'; let body = tpl ? tpl.body : 'Your warranty is activated.';
               subject = subject.replace(/{{orderId}}/g, orderId).replace(/{{name}}/g, name).replace(/{{brandName}}/g, 'FROSTFLOW');
               body = body.replace(/{{orderId}}/g, orderId).replace(/{{name}}/g, name).replace(/{{brandName}}/g, 'FROSTFLOW');
               transporter.sendMail({ from: `"FROSTFLOW Support" <${config.smtp_user}>`, to: email, subject: subject, text: body })
                 .then(() => console.log(`✅ Shopify 邮件已发至 ${email}`))
                 .catch(e => console.error('Shopify 邮件发送失败:', e.message));
            });
          }
        }
      });
    }

    // 推飞书逻辑保持不变
    db.all("SELECT feishu_field, shopify_key FROM field_mappings", [], (err, rules) => {
      if (err) {
        if (isFormPost) return res.redirect(302, 'https://yoimoimolife.com/pages/active-warranty?submitted=error');
        return res.status(500).json({ error: 'DB Error' });
      }
      const mappedData = {};
      rules.forEach(rule => {
        if (rule.feishu_field === '来源') { mappedData[rule.feishu_field] = isContact ? 'Contact' : 'Shopify'; }
        else { mappedData[rule.feishu_field] = deepFind(data, rule.shopify_key) || ""; }
      });
      if (isContact && (data.message || '')) { mappedData['留言'] = data.message; }
      console.log('推送飞书的数据:', mappedData);
      if (process.env.FEISHU_WEBHOOK_URL) { if (mappedData && typeof mappedData === 'object') { mappedData['提交时间'] = formatBeijingSubmitTime(); }
        axios.post(process.env.FEISHU_WEBHOOK_URL, mappedData).catch(e => console.error(e.message)); }
      // Contact：永远返回 JSON（前端 fetch 后再走 Shopify 原生 contact）
      if (isContact) return res.status(200).json({ success: true, formType: 'contact' });
      // 质保普通表单提交：存完、推完飞书后带用户回质保页面显示成功状态；JSON 调用保持返回 JSON
      if (isFormPost) return res.redirect(302, 'https://yoimoimolife.com/pages/active-warranty?submitted=1');
      res.status(200).json({ success: true });
    });
  } catch (error) { res.status(500).json({ error: 'Server Error' }); }
});

// 新增：读取/保存邮件模板
app.get('/api/get-mail-template', (req, res) => { let key = String((req.query && req.query.key) || 'warranty_success').trim() || 'warranty_success'; if (key === 'warranty') key = 'warranty_success'; if (key === 'contact_ticket') key = 'contact'; db.get("SELECT subject, body FROM mail_templates WHERE template_key = ?", [key], (err, row) => { if (err) return res.status(500).json({ error: err.message }); res.json(Object.assign({ template_key: key }, row || {})); }); });
app.post('/api/save-mail-template', (req, res) => { let key = String((req.body && req.body.key) || (req.query && req.query.key) || 'warranty_success').trim() || 'warranty_success'; if (key === 'warranty') key = 'warranty_success'; if (key === 'contact_ticket') key = 'contact'; const subject = (req.body && req.body.subject) || ''; const body = (req.body && req.body.body) || ''; db.run("INSERT INTO mail_templates (template_key, subject, body) VALUES (?, ?, ?) ON CONFLICT(template_key) DO UPDATE SET subject = excluded.subject, body = excluded.body", [key, subject, body], (err) => { if (err) return res.status(500).json({ error: err.message }); res.json({ success: true, key: key }); }); });

// 其他接口...
app.get('/api/get-mail-config', (req, res) => { db.all("SELECT config_key, config_value FROM mail_configs", [], (err, rows) => { if (err) return res.status(500).json({ error: err.message }); const result = {}; rows.forEach(r => result[r.config_key] = r.config_value); res.json(result); }); });
app.post('/api/save-mail-config', (req, res) => { const config = req.body; const stmt = db.prepare("INSERT OR REPLACE INTO mail_configs (config_key, config_value) VALUES (?, ?)"); for (let key in config) { stmt.run(key, config[key]); } stmt.finalize(); res.json({ success: true }); });
app.post('/api/test-email', (req, res) => { const { testEmail } = req.body; db.all("SELECT config_key, config_value FROM mail_configs", [], (err, configRows) => { if (err || !configRows.length) return res.status(500).json({ error: '未配置SMTP' }); const config = {}; configRows.forEach(r => config[r.config_key] = r.config_value); const transporter = nodemailer.createTransport({ host: config.smtp_host, port: parseInt(config.smtp_port || '465'), secure: config.smtp_port === '465', auth: { user: config.smtp_user, pass: config.smtp_pass } }); transporter.sendMail({ from: `"FROSTFLOW Test" <${config.smtp_user}>`, to: testEmail, subject: "测试邮件", text: "测试成功！您的 SMTP 配置无误。" }).then(() => res.json({ success: true })).catch(e => res.status(500).json({ error: e.message })); }); });
app.use(express.static('/root/yoimoimoli-api/public'));
app.get('/api/get-links', (req, res) => { db.all("SELECT link_key, url FROM portal_links", [], (err, rows) => { if (err) return res.status(500).json({ error: err.message }); const result = {}; rows.forEach(row => { result[row.link_key] = row.url; }); res.json(result); }); });
app.post('/api/save-links', (req, res) => { const links = req.body; const stmt = db.prepare("UPDATE portal_links SET url = ? WHERE link_key = ?"); for (let key in links) { stmt.run(links[key], key); } stmt.finalize(); res.json({ success: true }); });
app.get('/api/get-mappings', (req, res) => { db.all("SELECT feishu_field, shopify_key FROM field_mappings", [], (err, rows) => { if (err) return res.status(500).json({ error: err.message }); res.json(rows); }); });
app.post('/api/save-mappings', (req, res) => { const mappings = req.body; db.run("DELETE FROM field_mappings", (err) => { if (err) return res.status(500).json({ error: err.message }); const stmt = db.prepare("INSERT INTO field_mappings (feishu_field, shopify_key) VALUES (?, ?)"); mappings.forEach(m => { stmt.run(m.feishu_field, m.shopify_key); }); stmt.finalize(); res.json({ success: true }); }); });
app.post('/api/submit-ticket', (req, res) => { const { issueType, description, attachments, orderId } = req.body; const today = new Date(); const dateStr = today.toISOString().slice(0, 10).replace(/-/g, ''); const prefix = `YMT-${dateStr}-`; db.get(`SELECT ticket_no FROM support_tickets WHERE ticket_no LIKE ? ORDER BY ticket_no DESC LIMIT 1`, [`${prefix}%`], (err, row) => { let nextNo = 1; if (row && row.ticket_no) { nextNo = parseInt(row.ticket_no.split('-')[2]) + 1; } const ticketNo = `${prefix}${String(nextNo).padStart(4, '0')}`; const stmt = db.prepare(`INSERT INTO support_tickets (ticket_no, issue_type, description, attachments, order_id) VALUES (?, ?, ?, ?, ?)`); stmt.run([ticketNo, issueType, description, JSON.stringify(attachments || []), orderId], function(err) { if (err) return res.status(500).json({ error: err.message }); res.json({ success: true, ticketNo: ticketNo }); }); stmt.finalize(); }); });




// === AUTH + FORM OPTIONS (v2.7) BEGIN ===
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
  const m = String(h).match(/^Bearer\s+(.+)$/i);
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
  db.run(`CREATE TABLE IF NOT EXISTS form_options (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    field_key TEXT NOT NULL,
    label TEXT NOT NULL,
    value TEXT NOT NULL,
    sort_order INTEGER DEFAULT 0
  )`);
} catch (e) { console.error('form_options create', e); }

try {
  db.run(`CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    menus TEXT DEFAULT '[]',
    created_at TEXT DEFAULT (datetime('now'))
  )`);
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
// === AUTH + FORM OPTIONS (v2.7) END ===

// === CONTACT SUBMIT (v3.6) BEGIN ===
try {
  const __contactSubmit = require('./contact-submit');
  __contactSubmit.registerContactRoutes(app, { db, axios, nodemailer });
} catch (e) {
  console.error('[contact-submit] register failed', e);
}
// === CONTACT SUBMIT (v3.6) END ===

app.listen(PORT, '127.0.0.1', () => { console.log(`Server running on port ${PORT} - Version 3.7`); });
