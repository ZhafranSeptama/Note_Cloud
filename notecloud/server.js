/**
 * NoteCloud - Sistem Pencatatan Tugas & Inventaris
 * Backend: Node.js + Express + MySQL (mysql2/promise)
 *
 * Arsitektur target:
 *   [Client] -> [Load Balancer] -> [Web Server 1..N (app ini)] -> [Database Server (MySQL)]
 */

require('dotenv').config();

const express = require('express');
const mysql = require('mysql2/promise');
const os = require('os');
const path = require('path');

const app = express();
const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOSTNAME = os.hostname();
const ALLOWED_STATUS = ['Pending', 'Selesai'];

// ---------------------------------------------------------------------------
// Koneksi Database (connection pool)
// ---------------------------------------------------------------------------
const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT, 10) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'notecloud_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  connectTimeout: 5000, // jangan menggantung lama jika DB server mati
  enableKeepAlive: true,
  dateStrings: true,
});

// ---------------------------------------------------------------------------
// Helper: ambil IP lokal (IPv4 non-internal) server ini
// ---------------------------------------------------------------------------
function getServerIp() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      const isV4 = iface.family === 'IPv4' || iface.family === 4;
      if (isV4 && !iface.internal) return iface.address;
    }
  }
  return '127.0.0.1';
}

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------
app.set('trust proxy', true); // agar req.ip membaca X-Forwarded-For dari Load Balancer
app.use(express.json({ limit: '100kb' }));

// Header tambahan untuk membuktikan server mana yang merespons
app.use((req, res, next) => {
  res.setHeader('X-Served-By', HOSTNAME);
  next();
});

// Logging sederhana (terlihat di `pm2 logs`)
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    if (req.path === '/health') return; // jangan spam log dari health check LB
    console.log(
      `[${new Date().toISOString()}] ${req.ip} ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start}ms)`
    );
  });
  next();
});

// Frontend statis
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------------------
// Health Check untuk Load Balancer
// ---------------------------------------------------------------------------
app.get('/health', (req, res) => {
  res.status(200).type('text/plain').send('OK');
});

// ---------------------------------------------------------------------------
// Info Sistem / Infrastruktur
// ---------------------------------------------------------------------------
app.get('/api/system-info', async (req, res) => {
  let dbStatus = 'Disconnected';
  let dbLatencyMs = null;
  let dbError = null;

  const start = process.hrtime.bigint();
  try {
    await pool.query('SELECT 1');
    dbLatencyMs = Number(process.hrtime.bigint() - start) / 1e6;
    dbLatencyMs = Math.round(dbLatencyMs * 100) / 100;
    dbStatus = 'Connected';
  } catch (err) {
    dbError = err.code || err.message;
  }

  res.set('Cache-Control', 'no-store');
  res.json({
    hostname: HOSTNAME,
    server_ip: getServerIp(),
    db_status: dbStatus,
    db_latency_ms: dbLatencyMs,
    db_error: dbError,
    db_host: process.env.DB_HOST || null,
    uptime_seconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// ---------------------------------------------------------------------------
// REST API CRUD: /api/items
// ---------------------------------------------------------------------------

// READ semua item
app.get('/api/items', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, title, category, status, created_at FROM items ORDER BY created_at DESC, id DESC'
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// READ satu item
app.get('/api/items/:id', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, title, category, status, created_at FROM items WHERE id = ?',
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Item tidak ditemukan' });
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

// CREATE item
app.post('/api/items', async (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim();
    const category = String(req.body.category || 'Umum').trim() || 'Umum';

    if (!title) return res.status(400).json({ error: 'Judul wajib diisi' });
    if (title.length > 255) return res.status(400).json({ error: 'Judul maksimal 255 karakter' });
    if (category.length > 100) return res.status(400).json({ error: 'Kategori maksimal 100 karakter' });

    const [result] = await pool.query(
      'INSERT INTO items (title, category) VALUES (?, ?)',
      [title, category]
    );
    const [rows] = await pool.query(
      'SELECT id, title, category, status, created_at FROM items WHERE id = ?',
      [result.insertId]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    next(err);
  }
});

// UPDATE item (parsial: title, category, dan/atau status)
app.put('/api/items/:id', async (req, res, next) => {
  try {
    const fields = [];
    const values = [];

    if (req.body.title !== undefined) {
      const title = String(req.body.title).trim();
      if (!title || title.length > 255) return res.status(400).json({ error: 'Judul tidak valid' });
      fields.push('title = ?');
      values.push(title);
    }
    if (req.body.category !== undefined) {
      const category = String(req.body.category).trim();
      if (!category || category.length > 100) return res.status(400).json({ error: 'Kategori tidak valid' });
      fields.push('category = ?');
      values.push(category);
    }
    if (req.body.status !== undefined) {
      if (!ALLOWED_STATUS.includes(req.body.status)) {
        return res.status(400).json({ error: `Status harus salah satu dari: ${ALLOWED_STATUS.join(', ')}` });
      }
      fields.push('status = ?');
      values.push(req.body.status);
    }

    if (fields.length === 0) return res.status(400).json({ error: 'Tidak ada data yang diubah' });

    values.push(req.params.id);
    const [result] = await pool.query(`UPDATE items SET ${fields.join(', ')} WHERE id = ?`, values);
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Item tidak ditemukan' });

    const [rows] = await pool.query(
      'SELECT id, title, category, status, created_at FROM items WHERE id = ?',
      [req.params.id]
    );
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

// DELETE item
app.delete('/api/items/:id', async (req, res, next) => {
  try {
    const [result] = await pool.query('DELETE FROM items WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Item tidak ditemukan' });
    res.json({ message: 'Item berhasil dihapus', id: Number(req.params.id) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// 404 untuk API & Error handler
// ---------------------------------------------------------------------------
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Endpoint tidak ditemukan' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(`[ERROR] ${err.code || ''} ${err.message}`);
  const dbDown = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_ACCESS_DENIED_ERROR', 'ENOTFOUND', 'EHOSTUNREACH'];
  if (dbDown.includes(err.code)) {
    return res.status(503).json({ error: 'Database server tidak dapat dihubungi', code: err.code, served_by: HOSTNAME });
  }
  res.status(500).json({ error: 'Terjadi kesalahan pada server', served_by: HOSTNAME });
});

// ---------------------------------------------------------------------------
// Start server
// ---------------------------------------------------------------------------
const server = app.listen(PORT, '0.0.0.0', async () => {
  console.log('==============================================');
  console.log(` NoteCloud berjalan di http://0.0.0.0:${PORT}`);
  console.log(` Hostname : ${HOSTNAME}`);
  console.log(` Server IP: ${getServerIp()}`);
  console.log(` DB Host  : ${process.env.DB_HOST}:${process.env.DB_PORT || 3306}`);
  console.log('==============================================');
  try {
    await pool.query('SELECT 1');
    console.log('[DB] Koneksi ke MySQL berhasil');
  } catch (err) {
    console.error(`[DB] Gagal terhubung ke MySQL: ${err.code || err.message} (aplikasi tetap berjalan)`);
  }
});

// Graceful shutdown (dipakai oleh `pm2 reload` / `pm2 stop`)
function shutdown(signal) {
  console.log(`\n${signal} diterima, menutup server...`);
  server.close(async () => {
    await pool.end().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
