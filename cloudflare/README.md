ALICE Cloudflare backend — free-tier setup

1. Cloudflare Dashboard → Workers & Pages → create a Worker named alice-nails-api.
2. D1 SQL database → create alice-nails-db.
3. Open D1 Console and run cloudflare/schema.sql.
4. In Worker Settings, add D1 binding: variable name DB, database alice-nails-db.
5. Add secret TELEGRAM_BOT_TOKEN (private; never send it in chat or commit it).
6. Add secret ADMIN_TELEGRAM_USER_ID with the owner numeric Telegram user ID.
7. Optional: add variable ADMIN_TELEGRAM_USER_IDS with additional administrator Telegram IDs separated by commas. Keep the owner ID in ADMIN_TELEGRAM_USER_ID; never put bot tokens in variables.
8. Add variable ALLOWED_ORIGIN = https://alisa-fox2011.github.io.
9. Add variable BOOKING_ENABLED = false.
10. Deploy the contents of worker.js as Worker source.
11. Check https://YOUR-WORKER.workers.dev/api/health; expected JSON is {"ok":true,"service":"alice-nails-api"}.

The ALICE online-booking implementation is staged in pull request #20 and connects the page to this Worker API for services, availability, the master workspace, and booking requests. The staged Worker validates weekly hours and date exceptions, prevents overlapping bookings, and sends Telegram notifications to the master and client. The PR has passed its automated checks, but it is not merged and its Worker and Pages changes are not published to Production. Keep `BOOKING_ENABLED=false`; online booking remains intentionally unavailable. Before activation, the PR must be reviewed and merged, the separately staged D1 migration for the `rejected` booking status must be reviewed and explicitly approved before applying it to Production, and the complete flow must be verified against Production. Enable `BOOKING_ENABLED=true` only after those steps and a separate owner approval. No paid plan is needed for initial setup.


## Booking decisions — staged work only

The pending migration `migrations/0002_booking_rejected_status.sql` rebuilds the bookings status constraint to allow `rejected`, while preserving existing rows and indexes. It is included for review and local SQLite tests only. Do not apply it to the live D1 database until it has been reviewed and separately approved. Production booking remains disabled (`BOOKING_ENABLED=false`).
