const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const axios = require('axios');
const nodemailer = require('nodemailer');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors({ origin: ['https://yoimoimolife.com', 'https://www.yoimoimolife.com', 'https://api.yoimoimolife.com', 'https://h5.yoimoimolife.com'], credentials: true }));
app.use(express.json({ limit: '10mb' }));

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
  const { orderId, platform, country, product_model, name, fullName, email, phone } = req.body;
  const finalName = name || fullName || '';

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
          axios.post(process.env.FEISHU_WEBHOOK_URL, mappedData).catch(e => console.error(e.message));
        }
      });
    }

    res.json({ success: true, id: this.lastID });
  }); stmt.finalize();
});

// --- 2. Shopify 拦截数据 (v3.0 核心改动：自动发邮件) ---
app.post('/api/shopify-form', async (req, res) => { 
  try { 
    const { formType, pageUrl, data } = req.body; 
    db.run(`INSERT INTO records (form_type, page_url, raw_data) VALUES (?, ?, ?)`, [formType, pageUrl, JSON.stringify(data)]); 
    
    // 🎯 从 Shopify 传来的乱码里提取关键信息用于发信
    let email = "", name = "", orderId = "";
    
    // 穷举所有可能的字段名
    for (let key in data) {
      const lowerKey = key.toLowerCase();
      if (lowerKey.includes('email')) email = data[key];
      if (lowerKey.includes('first_name') || lowerKey === 'name') name = data[key];
      if (lowerKey.includes('ordernumber')) orderId = data[key];
    }

    // 🔥 触发自动发信逻辑
    if (email) {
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
      if (err) return res.status(500).json({ error: 'DB Error' }); 
      const mappedData = {}; 
      rules.forEach(rule => { 
        if (rule.feishu_field === '来源') { mappedData[rule.feishu_field] = 'Shopify'; } 
        else { mappedData[rule.feishu_field] = deepFind(data, rule.shopify_key) || ""; }
      }); 
      if (process.env.FEISHU_WEBHOOK_URL) { axios.post(process.env.FEISHU_WEBHOOK_URL, mappedData).catch(e => console.error(e.message)); } 
      res.status(200).json({ success: true }); 
    }); 
  } catch (error) { res.status(500).json({ error: 'Server Error' }); } 
});

// 新增：读取/保存邮件模板
app.get('/api/get-mail-template', (req, res) => { db.get("SELECT subject, body FROM mail_templates WHERE template_key = 'warranty_success'", [], (err, row) => { if (err) return res.status(500).json({ error: err.message }); res.json(row || {}); }); });
app.post('/api/save-mail-template', (req, res) => { const { subject, body } = req.body; db.run("UPDATE mail_templates SET subject = ?, body = ? WHERE template_key = 'warranty_success'", [subject, body], (err) => { if (err) return res.status(500).json({ error: err.message }); res.json({ success: true }); }); });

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

app.listen(PORT, '127.0.0.1', () => { console.log(`Server running on port ${PORT} - Version 3.0`); });
