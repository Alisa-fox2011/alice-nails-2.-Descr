CREATE TABLE IF NOT EXISTS services (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
 price_rub INTEGER NOT NULL CHECK(price_rub>=0),
 duration_minutes INTEGER NOT NULL CHECK(duration_minutes BETWEEN 10 AND 600),
 is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN(0,1)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS bookings (
 id TEXT PRIMARY KEY, service_id INTEGER NOT NULL REFERENCES services(id),
 client_name TEXT NOT NULL CHECK(length(trim(client_name)) BETWEEN 2 AND 80),
 client_phone TEXT NOT NULL CHECK(length(trim(client_phone)) BETWEEN 7 AND 30),
 starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','confirmed','cancelled')),
 telegram_user_id TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(ends_at>starts_at)
);
CREATE INDEX IF NOT EXISTS bookings_starts_at_idx ON bookings(starts_at);
CREATE INDEX IF NOT EXISTS bookings_status_idx ON bookings(status);
CREATE TABLE IF NOT EXISTS weekly_schedule (
 weekday INTEGER PRIMARY KEY CHECK(weekday BETWEEN 0 AND 6),
 is_working INTEGER NOT NULL DEFAULT 0 CHECK(is_working IN(0,1)),
 start_time TEXT, end_time TEXT,
 CHECK((is_working=0 AND start_time IS NULL AND end_time IS NULL) OR (is_working=1 AND start_time IS NOT NULL AND end_time IS NOT NULL AND start_time<end_time))
);
INSERT OR IGNORE INTO weekly_schedule(weekday,is_working) VALUES(0,0),(1,0),(2,0),(3,0),(4,0),(5,0),(6,0);
CREATE TABLE IF NOT EXISTS schedule_exceptions (
 exception_date TEXT PRIMARY KEY, is_working INTEGER NOT NULL CHECK(is_working IN(0,1)),
 start_time TEXT, end_time TEXT, note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=160),
 CHECK((is_working=0 AND start_time IS NULL AND end_time IS NULL) OR (is_working=1 AND start_time IS NOT NULL AND end_time IS NOT NULL AND start_time<end_time))
);
CREATE TABLE IF NOT EXISTS allowed_clients (
 telegram_user_id TEXT PRIMARY KEY, client_name TEXT NOT NULL DEFAULT '' CHECK(length(client_name)<=80),
 is_allowed INTEGER NOT NULL DEFAULT 1 CHECK(is_allowed IN(0,1)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Durable Telegram notification queue. Booking creation and queue insertion
-- are committed together; the scheduled Worker retries temporary delivery failures.
CREATE TABLE IF NOT EXISTS notification_outbox (
 id TEXT PRIMARY KEY,
 booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id),
 recipient_telegram_id TEXT NOT NULL,
 message_text TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','sending','sent','dead')),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 locked_until TEXT,
 last_error TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 sent_at TEXT
);
CREATE INDEX IF NOT EXISTS notification_outbox_due_idx
 ON notification_outbox(status,next_attempt_at,locked_until);
