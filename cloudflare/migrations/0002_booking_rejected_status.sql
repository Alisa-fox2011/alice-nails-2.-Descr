-- Add the rejected state without discarding existing booking rows.
-- This migration is staged for review and local tests; do not apply to production yet.
CREATE TABLE bookings_new (
 id TEXT PRIMARY KEY,
 service_id INTEGER NOT NULL REFERENCES services(id),
 client_name TEXT NOT NULL CHECK(length(trim(client_name)) BETWEEN 2 AND 80),
 client_phone TEXT NOT NULL CHECK(length(trim(client_phone)) BETWEEN 7 AND 30),
 starts_at TEXT NOT NULL,
 ends_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','confirmed','cancelled','rejected')),
 telegram_user_id TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(ends_at>starts_at)
);
INSERT INTO bookings_new(id,service_id,client_name,client_phone,starts_at,ends_at,status,telegram_user_id,created_at)
 SELECT id,service_id,client_name,client_phone,starts_at,ends_at,status,telegram_user_id,created_at FROM bookings;
DROP TABLE bookings;
ALTER TABLE bookings_new RENAME TO bookings;
CREATE INDEX bookings_starts_at_idx ON bookings(starts_at);
CREATE INDEX bookings_status_idx ON bookings(status);
