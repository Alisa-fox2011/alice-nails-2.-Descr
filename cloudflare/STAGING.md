# ALICE — изолированное тестовое окружение

Эта конфигурация предназначена только для staging. Она не используется production workflow и не меняет `cloudflare/wrangler.toml`.

## Защитные условия
- Worker: `alice-nails-api-staging` (отдельное имя).
- D1: `alice-nails-staging-db` (отдельная база).
- `BOOKING_ENABLED = "false"` — онлайн-запись закрыта.
- Не копировать production D1 ID в этот файл.
- Не добавлять токены и другие секреты в GitHub.
- Не запускать production workflow из этой ветки.

## Порядок подготовки

1. В Cloudflare Dashboard открыть Workers & Pages → D1 SQL Database → Create database.
2. Создать базу с точным именем `alice-nails-staging-db`.
3. Скопировать её Database ID. Не использовать ID production-базы `alice-nails-db`.
4. В `cloudflare/wrangler.staging.toml` заменить только `REPLACE_WITH_STAGING_D1_DATABASE_ID` на ID новой staging-базы.
5. Сначала применить схему к staging-базе:
   `npx wrangler d1 execute alice-nails-staging-db --remote --file=cloudflare/schema.sql --config=cloudflare/wrangler.staging.toml`
6. Затем развернуть staging Worker:
   `npx wrangler deploy --config=cloudflare/wrangler.staging.toml`
7. Проверить `https://alice-nails-api-staging.<your-workers-subdomain>.workers.dev/api/health`.

## Секреты и Telegram
Публичные проверки health/services/availability не требуют секретов. Для тестирования панели администратора добавлять секреты можно только отдельно в staging Worker через Cloudflare Dashboard. Не копировать production-токен бота. Для полноценной проверки Telegram использовать отдельного тестового бота и тестовый Telegram ID.

## Что не делать
- Не менять `cloudflare/wrangler.toml`.
- Не менять production Worker `alice-nails-api`.
- Не применять миграции к `alice-nails-db`.
- Не включать `BOOKING_ENABLED=true`.
- Не использовать реальные данные клиентов в staging.

До появления отдельного D1 ID конфигурация намеренно не готова к деплою: placeholder предотвращает случайное подключение production-базы.
