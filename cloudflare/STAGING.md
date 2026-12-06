# ALICE — isolated staging environment

This is a separate test environment. It does not change `cloudflare/wrangler.toml` or the production Worker.

## Safety rules
- Worker name: `alice-nails-api-staging`.
- D1 database name: `alice-nails-staging-db`.
- Booking remains disabled: `BOOKING_ENABLED = "false"`.
- Never put production D1 ID in this file.
- Never commit Telegram tokens or other secrets.
- Never run the production deploy workflow for staging.

## Setup

1. In Cloudflare Dashboard open Workers & Pages → D1 SQL Database → Create database.
2. Create a database named exactly `alice-nails-staging-db`.
3. Copy its Database ID. Do not use the ID of production database `alice-nails-db`.
4. Replace `REPLACE_WITH_STAGING_D1_DATABASE_ID` in `cloudflare/wrangler.staging.toml` with that new ID.
5. Apply schema only to staging:
   `npx wrangler d1 execute alice-nails-staging-db --remote --file=cloudflare/schema.sql --config=cloudflare/wrangler.staging.toml`
6. Deploy only the staging Worker:
   `npx wrangler deploy --config=cloudflare/wrangler.staging.toml`
7. Check `https://alice-nails-api-staging.<your-workers-subdomain>.workers.dev/api/health`.

## Telegram admin testing
Public health, services and availability endpoints do not require Telegram secrets. Add secrets only to the staging Worker in Cloudflare Dashboard if admin-panel testing is required. Do not copy the production bot token. Use a separate test bot and test Telegram user ID.

## Never
- Do not edit `cloudflare/wrangler.toml`.
- Do not deploy `alice-nails-api`.
- Do not apply schema to `alice-nails-db`.
- Do not set `BOOKING_ENABLED=true`.
- Do not use real client data in staging.

The placeholder D1 ID intentionally prevents deployment until a separate staging database has been created.
