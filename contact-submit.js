/**
 * contact-submit.js  v0.2 / server v3.6
 * 独立 Contact 工单：SQLite contact_tickets + 飞书 FEISHU_CONTACT_WEBHOOK_URL + 邮件模板 key=contact
 * 用法：require('./contact-submit').registerContactRoutes(app, { db, axios, nodemailer });
 */
'use strict';

function getBeijingParts(d) {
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
    const p = parts.find((x) => x.type === t);
    return p ? p.value : '';
  };
  const hour = get('hour') === '24' ? '00' : get('hour');
  return {
    ymd: `${get('year')}${get('month')}${get('day')}`,
    display: `${get('year')}-${get('month')}-${get('day')} ${hour}:${get('minute')}:${get('second')}`
  };
}

function resolveTemplateKey(raw) {
  let key = String(raw || 'contact').trim() || 'contact';
  if (key === 'warranty') key = 'warranty_success';
  return key;
}

function renderTpl(str, vars) {
  let out = String(str || '');
  Object.keys(vars || {}).forEach((k) => {
    const re = new RegExp('\\{\\{\\s*' + k + '\\s*\\}\\}', 'g');
    out = out.replace(re, vars[k] == null ? '' : String(vars[k]));
  });
  return out;
}

function ensureTables(db) {
  db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS contact_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_no TEXT UNIQUE NOT NULL,
      name TEXT,
      email TEXT,
      country TEXT,
      product_model TEXT,
      order_id TEXT,
      phone TEXT,
      message TEXT,
      page_url TEXT,
      created_at TEXT,
      feishu_ok INTEGER DEFAULT 0,
      email_ok INTEGER DEFAULT 0
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS contact_ticket_seq (
      biz_date TEXT PRIMARY KEY,
      last_seq INTEGER NOT NULL DEFAULT 0
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS mail_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      template_key TEXT UNIQUE,
      subject TEXT,
      body TEXT
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS mail_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      config_key TEXT UNIQUE,
      config_value TEXT
    )`);
    const subject = '【YOIMOIMO】工单提交成功 {{ticket_no}}';
    const body = [
      '亲爱的 {{name}}，',
      '',
      '我们已收到您的留言。',
      '',
      '工单编号：{{ticket_no}}',
      '邮箱：{{email}}',
      '订单号：{{order_id}}',
      '',
      '留言内容：',
      '{{message}}',
      '',
      '我们会尽快回复您，请留意邮箱。',
      '',
      '—— YOIMOIMO 客服团队'
    ].join('\n');
    db.run(
      `INSERT OR IGNORE INTO mail_templates (template_key, subject, body) VALUES ('contact', ?, ?)`,
      [subject, body]
    );
  });
}

function nextTicketNo(db, cb) {
  const { ymd } = getBeijingParts();
  db.serialize(() => {
    db.run('BEGIN IMMEDIATE', (e0) => {
      if (e0) return cb(e0);
      db.get(
        'SELECT last_seq FROM contact_ticket_seq WHERE biz_date = ?',
        [ymd],
        (e1, row) => {
          if (e1) {
            db.run('ROLLBACK');
            return cb(e1);
          }
          const next = row && row.last_seq != null ? Number(row.last_seq) + 1 : 1;
          if (next > 999) {
            db.run('ROLLBACK');
            return cb(new Error('当日工单序号已超过 999'));
          }
          db.run(
            `INSERT INTO contact_ticket_seq (biz_date, last_seq) VALUES (?, ?)
             ON CONFLICT(biz_date) DO UPDATE SET last_seq = excluded.last_seq`,
            [ymd, next],
            (e2) => {
              if (e2) {
                db.run('ROLLBACK');
                return cb(e2);
              }
              db.run('COMMIT', (e3) => {
                if (e3) return cb(e3);
                const ticketNo = ymd + String(next).padStart(3, '0');
                cb(null, ticketNo);
              });
            }
          );
        }
      );
    });
  });
}

function loadSmtp(db, cb) {
  db.all('SELECT config_key, config_value FROM mail_configs', [], (err, rows) => {
    if (err) return cb(err);
    const config = {};
    (rows || []).forEach((r) => {
      config[r.config_key] = r.config_value;
    });
    cb(null, config);
  });
}

function loadTemplate(db, key, cb) {
  const k = resolveTemplateKey(key);
  db.get(
    'SELECT subject, body FROM mail_templates WHERE template_key = ?',
    [k],
    (err, row) => {
      if (err) return cb(err);
      if (row) return cb(null, row);
      if (k === 'warranty_success') {
        return db.get(
          "SELECT subject, body FROM mail_templates WHERE template_key = 'warranty'",
          [],
          cb
        );
      }
      cb(null, null);
    }
  );
}

function sendContactEmail(deps, fields, ticketNo, cb) {
  const { db, nodemailer } = deps;
  loadSmtp(db, (e1, config) => {
    if (e1) return cb(e1);
    if (!config.smtp_host || !config.smtp_user || !config.smtp_pass) {
      return cb(new Error('SMTP 未配置'));
    }
    loadTemplate(db, 'contact', (e2, tpl) => {
      if (e2) return cb(e2);
      const vars = {
        ticket_no: ticketNo,
        name: fields.name || '',
        email: fields.email || '',
        message: fields.message || '',
        order_id: fields.order_id || '',
        country: fields.country_label || fields.country || '',
        product_model: fields.product_label || fields.product_model || '',
        phone: fields.phone || '',
        brandName: 'YOIMOIMO'
      };
      const subject = renderTpl(
        (tpl && tpl.subject) || '【YOIMOIMO】工单提交成功 {{ticket_no}}',
        vars
      );
      const body = renderTpl(
        (tpl && tpl.body) ||
          '亲爱的 {{name}}，\n\n我们已收到您的留言，工单编号：{{ticket_no}}。\n\n我们会尽快回复您。\n\n—— YOIMOIMO 客服团队',
        vars
      );
      const port = parseInt(config.smtp_port || '465', 10);
      const transporter = nodemailer.createTransport({
        host: config.smtp_host,
        port: port,
        secure: String(config.smtp_port || '465') === '465',
        auth: { user: config.smtp_user, pass: config.smtp_pass }
      });
      transporter
        .sendMail({
          from: `"YOIMOIMO Support" <${config.smtp_user}>`,
          to: fields.email,
          subject: subject,
          text: body
        })
        .then(() => cb(null))
        .catch((e) => cb(e));
    });
  });
}

function pushFeishuContact(deps, fields, ticketNo, createdAt, cb) {
  const { axios } = deps;
  const url = process.env.FEISHU_CONTACT_WEBHOOK_URL;
  if (!url) {
    console.warn('[contact-submit] FEISHU_CONTACT_WEBHOOK_URL 未配置，跳过飞书');
    return cb(null, false);
  }
  const payload = {
    工单号: ticketNo,
    姓名: fields.name || '',
    邮箱: fields.email || '',
    国家: fields.country_label || fields.country || '',
    产品型号: fields.product_label || fields.product_model || '',
    订单号: fields.order_id || '',
    电话: fields.phone || '',
    留言: fields.message || '',
    提交时间: createdAt
  };
  axios
    .post(url, payload)
    .then(() => cb(null, true))
    .catch((e) => {
      console.error('[contact-submit] 飞书推送失败:', e.message);
      cb(e, false);
    });
}

function registerContactRoutes(app, deps) {
  if (!app || !deps || !deps.db) {
    throw new Error('registerContactRoutes: app 与 deps.db 必填');
  }
  const { db, axios, nodemailer } = deps;
  ensureTables(db);

  // 邮件模板 key= 读写由 PATCH-contact-v36.sh 改写原 /api/get-mail-template 与 /api/save-mail-template
  // （走既有写鉴权）。此处只注册公开的 contact-submit。

  app.post('/api/contact-submit', (req, res) => {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim();
    const message = String(body.message || body.comment || '').trim();
    const country = String(body.country || '').trim();
    const country_label = String(body.country_label || '').trim();
    const product_model = String(body.product_model || '').trim();
    const product_label = String(body.product_label || '').trim();
    const order_id = String(body.order_id || body.ordernumber || body.orderNumber || '').trim();
    const phone = String(body.phone || '').trim();
    const page_url = String(body.pageUrl || body.page_url || '').trim();

    if (!name || !email || !message) {
      return res.status(400).json({
        success: false,
        error: 'Name, Email and Message are required'
      });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, error: 'Invalid email' });
    }

    const fields = {
      name,
      email,
      message,
      country,
      country_label,
      product_model,
      product_label,
      order_id,
      phone,
      page_url
    };
    const { display: createdAt } = getBeijingParts();

    nextTicketNo(db, (err, ticketNo) => {
      if (err) {
        console.error('[contact-submit] ticket_no', err);
        return res.status(500).json({ success: false, error: 'Ticket number failed' });
      }

      db.run(
        `INSERT INTO contact_tickets
          (ticket_no, name, email, country, product_model, order_id, phone, message, page_url, created_at, feishu_ok, email_ok)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
        [
          ticketNo,
          name,
          email,
          country_label || country,
          product_label || product_model,
          order_id,
          phone,
          message,
          page_url,
          createdAt
        ],
        function (insErr) {
          if (insErr) {
            console.error('[contact-submit] insert', insErr);
            return res.status(500).json({ success: false, error: 'DB insert failed' });
          }

          // 先回前端成功（带工单号），飞书/邮件异步；失败写日志并更新标记
          res.status(200).json({ success: true, ticket_no: ticketNo });

          pushFeishuContact(
            { axios },
            fields,
            ticketNo,
            createdAt,
            (fe, ok) => {
              if (ok) {
                db.run('UPDATE contact_tickets SET feishu_ok = 1 WHERE ticket_no = ?', [ticketNo]);
              }
            }
          );

          sendContactEmail({ db, nodemailer }, fields, ticketNo, (ee) => {
            if (ee) {
              console.error('[contact-submit] 邮件失败:', ee.message);
            } else {
              console.log('[contact-submit] 邮件已发至', email, ticketNo);
              db.run('UPDATE contact_tickets SET email_ok = 1 WHERE ticket_no = ?', [ticketNo]);
            }
          });
        }
      );
    });
  });

  console.log('[contact-submit] routes ready: POST /api/contact-submit');
}

module.exports = {
  registerContactRoutes,
  ensureTables,
  resolveTemplateKey,
  getBeijingParts
};
