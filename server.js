const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const mysql = require('mysql2/promise');
const { DatabaseSync } = require('node:sqlite');

const port = process.env.PORT || 3000;
const dbPath = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');
const jwtSecret = process.env.JWT_SECRET || 'localguide-secret';
const adminEmail = process.env.ADMIN_EMAIL || 'admin@localguide.com';
const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
const smtpHost = process.env.SMTP_HOST;
const smtpPort = Number(process.env.SMTP_PORT || 587);
const smtpUser = process.env.SMTP_USER;
const smtpPass = process.env.SMTP_PASS;
const smtpFrom = process.env.SMTP_FROM || 'noreply@localguide.com';
const mysqlHost = process.env.MYSQL_HOST;
const mysqlUser = process.env.MYSQL_USER;
const mysqlPassword = process.env.MYSQL_PASSWORD;
const mysqlDatabase = process.env.MYSQL_DATABASE;

function getDatabaseMode(env = process.env) {
  return env.MYSQL_HOST && env.MYSQL_USER && env.MYSQL_PASSWORD && env.MYSQL_DATABASE ? 'mysql' : 'sqlite';
}

let db;
let dbMode = getDatabaseMode();

async function ensureDb() {
  if (dbMode === 'mysql') {
    const connection = await mysql.createConnection({
      host: mysqlHost,
      user: mysqlUser,
      password: mysqlPassword,
      database: mysqlDatabase,
      waitForConnections: true,
      connectionLimit: 10
    });
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) NOT NULL UNIQUE,
        password VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB
    `);
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS contacts (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB
    `);
    return connection;
  }

  const sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  return sqliteDb;
}

async function initializeDb() {
  db = await ensureDb();
  return db;
}

function readFileSafe(filePath, contentType, res) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  });
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function createJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', jwtSecret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

function verifyJwt(token) {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;
  const expected = crypto.createHmac('sha256', jwtSecret).update(`${header}.${body}`).digest('base64url');
  if (expected !== signature) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

async function insertUser(name, email, password) {
  if (dbMode === 'mysql') {
    const [result] = await db.execute('INSERT INTO users (name, email, password) VALUES (?, ?, ?)', [name, email, password]);
    return { insertId: result.insertId };
  }

  db.prepare('INSERT INTO users (name, email, password) VALUES (?, ?, ?)').run(name, email, password);
  return { insertId: db.prepare('SELECT last_insert_rowid() AS id').get().id };
}

async function insertContact(name, email, message) {
  if (dbMode === 'mysql') {
    const [result] = await db.execute('INSERT INTO contacts (name, email, message) VALUES (?, ?, ?)', [name, email, message]);
    return { insertId: result.insertId };
  }

  db.prepare('INSERT INTO contacts (name, email, message) VALUES (?, ?, ?)').run(name, email, message);
  return { insertId: db.prepare('SELECT last_insert_rowid() AS id').get().id };
}

async function findUserByEmail(email) {
  if (dbMode === 'mysql') {
    const [rows] = await db.execute('SELECT id, name, email FROM users WHERE email = ?', [email]);
    return rows[0] || null;
  }
  return db.prepare('SELECT id, name, email FROM users WHERE email = ?').get(email) || null;
}

async function findUserByCredentials(email, password) {
  if (dbMode === 'mysql') {
    const [rows] = await db.execute('SELECT id, name, email FROM users WHERE email = ? AND password = ?', [email, password]);
    return rows[0] || null;
  }
  return db.prepare('SELECT id, name, email FROM users WHERE email = ? AND password = ?').get(email, password) || null;
}

async function getUsersFromDb() {
  if (dbMode === 'mysql') {
    const [rows] = await db.execute('SELECT id, name, email, created_at FROM users ORDER BY id DESC');
    return rows;
  }
  return db.prepare('SELECT id, name, email, created_at FROM users ORDER BY id DESC').all();
}

async function getContactsFromDb() {
  if (dbMode === 'mysql') {
    const [rows] = await db.execute('SELECT id, name, email, message, created_at FROM contacts ORDER BY id DESC');
    return rows;
  }
  return db.prepare('SELECT id, name, email, message, created_at FROM contacts ORDER BY id DESC').all();
}

async function sendEmailNotification(contact) {
  if (!smtpHost || !smtpUser || !smtpPass) {
    return;
  }

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    auth: { user: smtpUser, pass: smtpPass }
  });

  await transporter.sendMail({
    from: smtpFrom,
    to: smtpUser,
    subject: 'New LocalGuide contact request',
    text: `Name: ${contact.name}\nEmail: ${contact.email}\nMessage: ${contact.message}`
  });
}

const server = http.createServer((req, res) => {
  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;

  if (req.method === 'POST' && pathname === '/api/signup') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const data = JSON.parse(body);
        const existing = await findUserByEmail(data.email);
        if (existing) {
          return sendJson(res, 409, { success: false, message: 'Email already exists' });
        }
        await insertUser(data.name, data.email, data.password);
        sendJson(res, 201, { success: true, message: 'User registered successfully' });
      } catch (error) {
        sendJson(res, 400, { success: false, message: 'Invalid JSON' });
      }
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/login') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const data = JSON.parse(body);
        const user = await findUserByCredentials(data.email, data.password);
        if (!user) {
          return sendJson(res, 401, { success: false, message: 'Invalid email or password' });
        }
        sendJson(res, 200, { success: true, message: 'Login successful', user: { name: user.name, email: user.email } });
      } catch (error) {
        sendJson(res, 400, { success: false, message: 'Invalid JSON' });
      }
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/contact') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const data = JSON.parse(body);
        await insertContact(data.name, data.email, data.message);
        try {
          await sendEmailNotification({ name: data.name, email: data.email, message: data.message });
        } catch (emailError) {
          console.error('Email failed', emailError.message);
        }
        sendJson(res, 201, { success: true, message: 'Message received' });
      } catch (error) {
        sendJson(res, 400, { success: false, message: 'Invalid JSON' });
      }
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/admin/login') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body);
        if (data.email === adminEmail && data.password === adminPassword) {
          const token = createJwt({ sub: adminEmail, role: 'admin' });
          return sendJson(res, 200, { success: true, token, message: 'Admin login successful' });
        }
        sendJson(res, 401, { success: false, message: 'Invalid admin credentials' });
      } catch {
        sendJson(res, 400, { success: false, message: 'Invalid JSON' });
      }
    });
    return;
  }

  if (pathname === '/api/admin/dashboard') {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    const payload = verifyJwt(token);

    if (!payload || payload.role !== 'admin') {
      return sendJson(res, 401, { success: false, message: 'Unauthorized' });
    }

    (async () => {
      const users = await getUsersFromDb();
      const contacts = await getContactsFromDb();
      sendJson(res, 200, {
        success: true,
        stats: {
          users: users.length,
          contacts: contacts.length
        },
        users,
        contacts
      });
    })();
    return;
  }

  if (pathname === '/api/users') {
    sendJson(res, 200, { users: dbMode === 'mysql' ? [] : db.prepare('SELECT id, name, email, created_at FROM users ORDER BY id DESC').all() });
    return;
  }

  if (pathname === '/api/contacts') {
    sendJson(res, 200, { contacts: dbMode === 'mysql' ? [] : db.prepare('SELECT id, name, email, message, created_at FROM contacts ORDER BY id DESC').all() });
    return;
  }

  if (pathname === '/admin') {
    const html = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }

  const filePath = pathname === '/' ? '/home.html' : pathname;
  const fullPath = path.join(__dirname, filePath);
  const ext = path.extname(fullPath).toLowerCase();

  const contentTypeMap = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml'
  };

  const contentType = contentTypeMap[ext] || 'application/octet-stream';
  readFileSafe(fullPath, contentType, res);
});

async function startServer() {
  await initializeDb();
  server.listen(port, () => {
    console.log(`Server running at http://localhost:${port}`);
    console.log(`Database mode: ${dbMode}`);
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { getDatabaseMode, startServer };
