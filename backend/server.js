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
  if (origin && allowedOrigin && origin === allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Telegram-Init-Data');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, OPTIONS');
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


function adminAuth(req, res, next) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const adminId = process.env.ADMIN_TELEGRAM_USER_ID;
  if (!token || !adminId) {
    return res.status(503).json({ error: 'Панель мастера ещё не настроена.' });
  }
  const user = verifyTelegramInitData(req.get('X-Telegram-Init-Data'), token);
  if (!user) return res.status(401).json({ error: 'Откройте панель через Telegram.' });
  if (String(user.id) !== String(adminId)) {
    return res.status(403).json({ error: 'Доступ разрешён только мастеру.' });
  }
  req.telegramUser = user;
  next();
}

async function notifyMasterAboutBooking(booking) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.ADMIN_CHAT_ID;
  if (!token || !chatId) return;

  const date = new Date(booking.starts_at).toLocaleString('ru-RU', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: process.env.BOOKING_TIME_ZONE || 'Europe/Moscow'
  });
  const message = [
    'Новая заявка ALICE — Nails with Love',
    'Услуга: ' + booking.service_name,
    'Цена: ' + booking.price_rub + ' ₽',
    'Клиент: ' + booking.client_name,
    'Телефон: ' + booking.client_phone,
    'Дата и время: ' + date,
    'Статус: ожидает подтверждения'
  ].join('\n');

  try {
    const response = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: message }),
      signal: AbortSignal.timeout(5000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) {
      console.error('Telegram booking notification failed:', response.status);
    }
  } catch (error) {
    console.error('Telegram booking notification failed:', error.name || 'network error');
  }
}

const admin = express.Router();
admin.use(adminAuth);

admin.get('/overview', async (_req, res, next) => {
  try {
    const [services, weekly, exceptions] = await Promise.all([
      pool.query('SELECT id, name, price_rub, duration_minutes, is_active FROM services ORDER BY id'),
      pool.query('SELECT weekday, is_working, start_time, end_time FROM weekly_schedule ORDER BY weekday'),
      pool.query('SELECT exception_date, is_working, start_time, end_time, note FROM schedule_exceptions WHERE exception_date >= CURRENT_DATE ORDER BY exception_date LIMIT 90')
    ]);
    res.json({
      bookingEnabled: process.env.BOOKING_ENABLED === 'true',
      services: services.rows,
      weeklySchedule: weekly.rows,
      exceptions: exceptions.rows
    });
  } catch (error) { next(error); }
});

admin.put('/weekly-schedule/:weekday', async (req, res, next) => {
  const weekday = Number(req.params.weekday);
  const { isWorking, startTime, endTime } = req.body || {};
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 ||
      typeof isWorking !== 'boolean' ||
      (isWorking && (typeof startTime !== 'string' || typeof endTime !== 'string' ||
       !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
       !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime) || startTime >= endTime)) ||
      (!isWorking && (startTime != null || endTime != null))) {
    return res.status(400).json({ error: 'Проверьте день и рабочие часы.' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO weekly_schedule (weekday, is_working, start_time, end_time)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (weekday) DO UPDATE SET
         is_working = EXCLUDED.is_working,
         start_time = EXCLUDED.start_time,
         end_time = EXCLUDED.end_time
       RETURNING weekday, is_working, start_time, end_time`,
      [weekday, isWorking, isWorking ? startTime : null, isWorking ? endTime : null]
    );
    res.json({ schedule: result.rows[0] });
  } catch (error) { next(error); }
});

admin.put('/exceptions/:date', async (req, res, next) => {
  const date = req.params.date;
  const { isWorking, startTime, endTime, note = '' } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      typeof isWorking !== 'boolean' || typeof note !== 'string' || note.length > 160 ||
      (isWorking && (typeof startTime !== 'string' || typeof endTime !== 'string' ||
       !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
       !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime) || startTime >= endTime)) ||
      (!isWorking && (startTime != null || endTime != null))) {
    return res.status(400).json({ error: 'Проверьте дату и часы исключения.' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO schedule_exceptions (exception_date, is_working, start_time, end_time, note)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (exception_date) DO UPDATE SET
         is_working = EXCLUDED.is_working,
         start_time = EXCLUDED.start_time,
         end_time = EXCLUDED.end_time,
         note = EXCLUDED.note
       RETURNING exception_date, is_working, start_time, end_time, note`,
      [date, isWorking, isWorking ? startTime : null, isWorking ? endTime : null, note.trim()]
    );
    res.json({ exception: result.rows[0] });
  } catch (error) { next(error); }
});

admin.post('/services', async (req, res, next) => {
  const { name, priceRub, durationMinutes } = req.body || {};
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100 ||
      !Number.isInteger(priceRub) || priceRub < 0 ||
      !Number.isInteger(durationMinutes) || durationMinutes < 10 || durationMinutes > 600) {
    return res.status(400).json({ error: 'Проверьте название, цену и длительность услуги.' });
  }
  try {
    const result = await pool.query(
      'INSERT INTO services (name, price_rub, duration_minutes) VALUES ($1, $2, $3) RETURNING id, name, price_rub, duration_minutes, is_active',
      [name.trim(), priceRub, durationMinutes]
    );
    res.status(201).json({ service: result.rows[0] });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Услуга с таким названием уже есть.' });
    next(error);
  }
});

admin.patch('/services/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  const { name, priceRub, durationMinutes, isActive } = req.body || {};
  if (!Number.isSafeInteger(id) || id < 1 ||
      (name !== undefined && (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100)) ||
      (priceRub !== undefined && (!Number.isInteger(priceRub) || priceRub < 0)) ||
      (durationMinutes !== undefined && (!Number.isInteger(durationMinutes) || durationMinutes < 10 || durationMinutes > 600)) ||
      (isActive !== undefined && typeof isActive !== 'boolean') ||
      !['name', 'priceRub', 'durationMinutes', 'isActive'].some(key => req.body && req.body[key] !== undefined)) {
    return res.status(400).json({ error: 'Проверьте данные услуги.' });
  }
  try {
    const result = await pool.query(
      `UPDATE services SET
         name = COALESCE($2, name),
         price_rub = COALESCE($3, price_rub),
         duration_minutes = COALESCE($4, duration_minutes),
         is_active = COALESCE($5, is_active)
       WHERE id = $1
       RETURNING id, name, price_rub, duration_minutes, is_active`,
      [id, name === undefined ? null : name.trim(), priceRub ?? null, durationMinutes ?? null, isActive ?? null]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Услуга не найдена.' });
    res.json({ service: result.rows[0] });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Услуга с таким названием уже есть.' });
    next(error);
  }
});


admin.get('/bookings', async (_req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT b.id, b.client_name, b.client_phone, b.starts_at, b.ends_at, b.status,
              s.name AS service_name, s.price_rub
       FROM bookings b
       JOIN services s ON s.id = b.service_id
       WHERE b.starts_at >= NOW() - INTERVAL '30 days'
       ORDER BY b.starts_at ASC
       LIMIT 100`
    );
    res.json({ bookings: result.rows });
  } catch (error) { next(error); }
});

admin.patch('/bookings/:id', async (req, res, next) => {
  const id = req.params.id;
  const { status } = req.body || {};
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ||
      !['confirmed', 'cancelled'].includes(status)) {
    return res.status(400).json({ error: 'Проверьте запись и её новый статус.' });
  }
  try {
    const result = await pool.query(
      `UPDATE bookings SET status = $2
       WHERE id = $1 AND status <> 'cancelled'
       RETURNING id, client_name, client_phone, starts_at, ends_at, status`,
      [id, status]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Активная запись не найдена.' });
    res.json({ booking: result.rows[0] });
  } catch (error) { next(error); }
});

app.use('/api/admin', admin);

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, service: 'alice-nails-api', database: 'connected' });
  } catch {
    res.status(503).json({ ok: false, service: 'alice-nails-api', database: 'unavailable' });
  }
});

app.get('/api/services', async (_req, res, next) => {
  try {
    const result = await pool.query(
      'SELECT id, name, price_rub, duration_minutes FROM services WHERE is_active = TRUE ORDER BY id'
    );
    res.json({ services: result.rows });
  } catch (error) { next(error); }
});

app.get('/api/calendar', async (req, res, next) => {
  const from = req.query.from;
  const to = req.query.to;
  const validDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  if (!validDate(from) || !validDate(to) || to < from ||
      (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000 > 62) {
    return res.status(400).json({ error: 'Укажите корректный период календаря не более 63 дней.' });
  }

  const timeZone = process.env.BOOKING_TIME_ZONE || 'Europe/Moscow';
  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone }).format(new Date());
    const [days, busy] = await Promise.all([
      pool.query(
        `SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
                COALESCE(e.is_working, w.is_working, FALSE) AS is_working,
                CASE WHEN e.exception_date IS NOT NULL THEN e.start_time ELSE w.start_time END AS start_time,
                CASE WHEN e.exception_date IS NOT NULL THEN e.end_time ELSE w.end_time END AS end_time,
                COALESCE(e.note, '') AS note
         FROM generate_series($1::date, $2::date, INTERVAL '1 day') AS d(day)
         LEFT JOIN weekly_schedule w ON w.weekday = EXTRACT(DOW FROM d.day)::integer
         LEFT JOIN schedule_exceptions e ON e.exception_date = d.day::date
         ORDER BY d.day`,
        [from, to]
      ),
      pool.query(
        `SELECT to_char(starts_at AT TIME ZONE $3, 'YYYY-MM-DD') AS date,
                to_char(starts_at AT TIME ZONE $3, 'HH24:MI') AS start_time,
                to_char(ends_at AT TIME ZONE $3, 'HH24:MI') AS end_time
         FROM bookings
         WHERE status IN ('pending', 'confirmed')
           AND starts_at < (($2::date + 1)::timestamp AT TIME ZONE $3)
           AND ends_at > ($1::date::timestamp AT TIME ZONE $3)
         ORDER BY starts_at`,
        [from, to, timeZone]
      )
    ]);
    const busyByDate = new Map();
    for (const item of busy.rows) {
      if (!busyByDate.has(item.date)) busyByDate.set(item.date, []);
      busyByDate.get(item.date).push({ startTime: item.start_time, endTime: item.end_time });
    }
    const localParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date()).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
    res.json({
      timeZone,
      localNow: {
        date: localParts.year + '-' + localParts.month + '-' + localParts.day,
        time: localParts.hour + ':' + localParts.minute
      },
      days: days.rows.map(day => ({
        ...day,
        start_time: day.start_time ? String(day.start_time).slice(0, 5) : null,
        end_time: day.end_time ? String(day.end_time).slice(0, 5) : null,
        busy: busyByDate.get(day.date) || []
      }))
    });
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
      'SELECT id, name, price_rub, duration_minutes FROM services WHERE id = $1 AND is_active = TRUE FOR SHARE',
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
    void notifyMasterAboutBooking({
      ...inserted.rows[0],
      client_name: name.trim(),
      client_phone: phone.trim(),
      service_name: service.rows[0].name,
      price_rub: service.rows[0].price_rub
    });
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
