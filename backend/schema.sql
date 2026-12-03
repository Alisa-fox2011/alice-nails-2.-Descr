-- ALICE — Nails with Love
-- Apply this schema to PostgreSQL before starting the API.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS services (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  price_rub INTEGER NOT NULL CHECK (price_rub >= 0),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id BIGINT NOT NULL REFERENCES services(id),
  client_name TEXT NOT NULL CHECK (length(trim(client_name)) BETWEEN 2 AND 80),
  client_phone TEXT NOT NULL CHECK (length(trim(client_phone)) BETWEEN 7 AND 30),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'cancelled')),
  telegram_user_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at)
);

-- Prevent overlapping active appointments, including simultaneous requests.
ALTER TABLE bookings
  DROP CONSTRAINT IF EXISTS bookings_no_overlap;
ALTER TABLE bookings
  ADD CONSTRAINT bookings_no_overlap
  EXCLUDE USING gist (
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status IN ('pending', 'confirmed'));

CREATE INDEX IF NOT EXISTS bookings_starts_at_idx ON bookings (starts_at);
CREATE INDEX IF NOT EXISTS bookings_status_idx ON bookings (status);


-- Owner-managed weekly schedule. New weekdays start closed until configured.
CREATE TABLE IF NOT EXISTS weekly_schedule (
  weekday SMALLINT PRIMARY KEY CHECK (weekday BETWEEN 0 AND 6),
  is_working BOOLEAN NOT NULL DEFAULT FALSE,
  start_time TIME,
  end_time TIME,
  CHECK (
    (is_working = FALSE AND start_time IS NULL AND end_time IS NULL)
    OR
    (is_working = TRUE AND start_time IS NOT NULL AND end_time IS NOT NULL AND start_time < end_time)
  )
);

INSERT INTO weekly_schedule (weekday, is_working)
SELECT day_number, FALSE FROM generate_series(0, 6) AS day_number
ON CONFLICT (weekday) DO NOTHING;

-- One-off date overrides: closed day or special working hours.
CREATE TABLE IF NOT EXISTS schedule_exceptions (
  exception_date DATE PRIMARY KEY,
  is_working BOOLEAN NOT NULL,
  start_time TIME,
  end_time TIME,
  note TEXT NOT NULL DEFAULT '',
  CHECK (
    (is_working = FALSE AND start_time IS NULL AND end_time IS NULL)
    OR
    (is_working = TRUE AND start_time IS NOT NULL AND end_time IS NOT NULL AND start_time < end_time)
  ),
  CHECK (length(note) <= 160)
);


-- Only customers explicitly approved by the studio owner may book.
CREATE TABLE IF NOT EXISTS allowed_clients (
  telegram_user_id BIGINT PRIMARY KEY CHECK (telegram_user_id > 0),
  client_name TEXT NOT NULL DEFAULT '' CHECK (length(client_name) <= 80),
  is_allowed BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
