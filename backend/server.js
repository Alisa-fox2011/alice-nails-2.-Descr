'use strict';

const express = require('express');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));

const PORT = Number(process.env.PORT || 3000);
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  connectionTimeoutMillis: 10000
});

app.use((req, res, next) => {
  const allowedOrigin = process.env.ALLOWED_ORIGIN;
  const origin = req.headers.origin;
  if (origin && allowedOrigin && origin.startsWith(allowedOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Telegram-Init-Data');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

function verifyTelegramInitData(initData, botToken) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const receivedHash = params.get('hash');
  const authDate = Number(params.get('auth_date'));
  if (!receivedHash || !Number.isFinite(authDate)) return null;

  const maxAge = Number(process.env.TELEGRAM_INIT_DATA_MAX_AGE || 86400);
  const now = Math.floor(Date.now() / 1000);
  if (authDate > now + 60 || now - authDate > maxAge) return null;

  params.delete('hash');
  params.delete('signature');
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => key + '=' + value)
    .join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calculatedHash = crypto.createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest();
  let suppliedHash;
  try { suppliedHash = Buffer.from(receivedHash, 'hex'); } catch { return null; }
  if (suppliedHash.length !== calculatedHash.length ||
      !crypto.timingSafeEqual(suppliedHash, calculatedHash)) return null;

  try {
    const user = JSON.parse(params.get('user') || 'null');
    return user && user.id ? user : null;
  } catch {
    return null;
  }
}

function telegramAuth(req, res, next) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token && process.env.NODE_ENV !== 'production') {
    req.telegramUser = null; // Local development only; production must configure the bot token.
    return next();
  }
  const user = verifyTelegramInitData(req.get('X-Telegram-Init-Data'), token);
  if (!user) return res.status(401).json({ error: 'Откройте запись через Telegram.' });
  req.telegramUser = user;
  next();
}

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'alice-nails-api' }));

app.get('/api/services', async (_req, res, next) => {
  try {
    const result = await pool.query(
      'SELECT id, name, price_rub, duration_minutes FROM services WHERE is_active = TRUE ORDER BY id'
    );
    res.json({ services: result.rows });
  } catch (error) { next(error); }
});

app.post('/api/bookings', (req, res, next) => {
  if (process.env.BOOKING_ENABLED !== 'true') {
    return res.status(423).json({ error: 'Онлайн-запись временно закрыта.' });
  }
  next();
}, telegramAuth, async (req, res, next) => {
  const { serviceId, name, phone, startsAt } = req.body || {};
  if (!Number.isInteger(Number(serviceId)) ||
      typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80 ||
      typeof phone !== 'string' || phone.trim().length < 7 || phone.trim().length > 30 ||
      typeof startsAt !== 'string' || !Number.isFinite(Date.parse(startsAt))) {
    return res.status(400).json({ error: 'Проверьте услугу, имя, телефон и дату записи.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const service = await client.query(
      'SELECT id, duration_minutes FROM services WHERE id = $1 AND is_active = TRUE FOR SHARE',
      [Number(serviceId)]
    );
    if (!service.rowCount) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Эта услуга сейчас недоступна.' });
    }

    const start = new Date(startsAt);
    const end = new Date(start.getTime() + service.rows[0].duration_minutes * 60000);
    if (start.getTime() <= Date.now()) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Выберите время в будущем.' });
    }

    const inserted = await client.query(
      `INSERT INTO bookings
       (service_id, client_name, client_phone, starts_at, ends_at, telegram_user_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, starts_at, ends_at, status`,
      [Number(serviceId), name.trim(), phone.trim(), start.toISOString(), end.toISOString(),
       req.telegramUser?.id || null]
    );
    await client.query('COMMIT');
    res.status(201).json({ booking: inserted.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.code === '23P01') {
      return res.status(409).json({ error: 'Это время уже занято. Выберите другое.' });
    }
    next(error);
  } finally {
    client.release();
  }
});

app.use((error, _req, res, _next) => {
  console.error('API error:', error.message);
  res.status(500).json({ error: 'Внутренняя ошибка сервера.' });
});

async function start() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required. See backend/.env.example');
  }
  await pool.query('SELECT 1');
  app.listen(PORT, '0.0.0.0', () => {
    console.log('ALICE booking API listening on port ' + PORT);
  });
}

if (require.main === module) {
  start().catch(error => {
    console.error('Startup failed:', error.message);
    process.exit(1);
  });
}

module.exports = { app, verifyTelegramInitData };
