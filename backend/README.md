# ALICE — booking API foundation

This folder contains the first backend implementation for the Telegram Mini App.

## Current scope
- PostgreSQL schema for services and bookings.
- API health check and service list.
- Booking creation with server-side service duration.
- PostgreSQL exclusion constraint to prevent overlapping active bookings, even when two clients submit at nearly the same time.
- Telegram Mini App `initData` signature and age validation.
- Customer booking is blocked by default: the API returns HTTP 423 unless `BOOKING_ENABLED=true` is explicitly set.
- Automated regression test verifies that an unset booking switch keeps customer booking closed.
- No bot token, database password, or other secret is stored in this repository.

## Owner panel foundation
- `../admin.html` is a prepared, non-operational owner-panel interface; it does not expose customer controls or write data until a private API is connected.
- `/api/admin/overview`, service management, weekly schedule, and date exceptions are protected by Telegram `initData` verification and `ADMIN_TELEGRAM_USER_ID`.
- The owner panel now displays saved date exceptions after loading them from the API.
- Appointment creation checks the studio's configured IANA time zone, date exception (if present), weekly schedule, service duration, and overlap constraint before saving.
- `BUSINESS_TIME_ZONE` is required before bookings can be enabled; use the studio's actual IANA time zone (for example `Europe/Moscow`) and do not guess it.
- Set `ADMIN_TELEGRAM_USER_ID` to the owner's numeric Telegram user ID in the server's private environment. Never put it in frontend code or GitHub Pages.
- All weekdays are seeded as closed; the owner must configure working hours after the database is deployed.

## Intentionally not enabled yet
- No server has been provisioned or connected.
- Automated backend checks are configured in GitHub Actions for the preparation branch.
- No database has been created or populated.
- The real working schedule and service durations have not been entered.
- The current frontend still runs in demo mode and does not send bookings to this API.
- Telegram notifications to the master are not enabled yet; they will be added after the server and private bot configuration are ready.

## Setup later
1. Create a PostgreSQL database and apply `schema.sql`.
2. Copy `.env.example` to `.env` on the server and fill in private values.
3. Set `TELEGRAM_BOT_TOKEN` only in the server's secret environment, never in GitHub.
4. Add services with their confirmed prices and durations.
5. Deploy the API over HTTPS, then connect the Mini App frontend to it.

Run the automated safety test:
```sh
npm install
npm test
```

Install and run the API later:
```sh
npm start
```

Keep `BOOKING_ENABLED=false` (or unset) during development. Do not set it to `true` until the owner explicitly decides to open customer bookings.

The API requires `DATABASE_URL`. In production, Telegram authentication is mandatory.
