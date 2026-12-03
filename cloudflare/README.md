ALICE Cloudflare backend — free-tier setup

1. Cloudflare Dashboard → Workers & Pages → create a Worker named alice-nails-api.
2. D1 SQL database → create alice-nails-db.
3. Open D1 Console and run cloudflare/schema.sql.
4. In Worker Settings, add D1 binding: variable name DB, database alice-nails-db.
5. Add secret TELEGRAM_BOT_TOKEN (private; never send it in chat or commit it).
6. Add secret ADMIN_TELEGRAM_USER_ID with the master numeric Telegram user ID.
7. Add variable ALLOWED_ORIGIN = https://alisa-fox2011.github.io.
8. Add variable BOOKING_ENABLED = false.
9. Deploy the contents of worker.js as Worker source.
10. Check https://YOUR-WORKER.workers.dev/api/health; expected JSON is {"ok":true,"service":"alice-nails-api"}.

The GitHub Pages preview is not connected yet. Keep booking closed until frontend connection and testing are complete. No paid plan is needed for initial setup.
