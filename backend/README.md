# ALICE — booking API foundation

This folder contains the first backend implementation for the Telegram Mini App.

## Current scope
- PostgreSQL schema for services and bookings.
- API health check and service list.
- Public read-only calendar endpoint (`/api/calendar`) returns working hours, date exceptions, and occupied intervals without exposing client names or phone numbers.
- Booking creation with server-side service duration.
- PostgreSQL exclusion constraint to prevent overlapping active bookings, even when two clients submit at nearly the same time.
- Telegram Mini App `initData` signature and age validation.
- Customer booking is blocked by default: the API returns HTTP 423 unless `BOOKING_ENABLED=true` is explicitly set.
- Automated regression test verifies that an unset booking switch keeps customer booking closed.
- No bot token, database password, or other secret is stored in this repository.

## Owner panel foundation
- `../admin.html` is a prepared, non-operational owner-panel interface; it does not expose customer controls or write data until a private API is connected.
- `/api/admin/overview`, service management, weekly schedule, and date exceptions are protected by Telegram `initData` verification and `ADMIN_TELEGRAM_USER_ID`.
- Set `ADMIN_TELEGRAM_USER_ID` to the owner's numeric Telegram user ID in the server's private environment. Never put it in frontend code or GitHub Pages.
- All weekdays are seeded as closed; the owner must configure working hours after the database is deployed.

## Owner booking management (prepared)
- The protected owner API now lists bookings from the last 30 days and allows the owner to confirm or cancel an existing booking.
- These endpoints are available only after Telegram `initData` verification and a matching `ADMIN_TELEGRAM_USER_ID`.
- The owner panel includes a bookings section. It remains inactive until the API is deployed and `API_BASE_URL` is configured in `admin.html`.
- This does not open customer booking: `BOOKING_ENABLED=false` remains the default and the customer booking endpoint continues to return HTTP 423.

## Intentionally not enabled yet
- No server has been provisioned or connected.
- No database has been created or populated.
- The real working schedule and service durations have not been entered.
- The customer frontend is prepared to load services and the read-only calendar from the API. Set `API_BASE_URL` in `index.html` to the deployed HTTPS API origin after deployment.
- The customer interface keeps the booking form disabled; no booking request is sent.
- New booking requests trigger a Telegram message to `ADMIN_CHAT_ID` when `TELEGRAM_BOT_TOKEN` and `ADMIN_CHAT_ID` are configured privately on the server. Delivery is best-effort and does not roll back a saved booking.
- Notification time uses `BOOKING_TIME_ZONE` (default `Europe/Moscow`); change it to the studio's actual time zone before deployment.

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
