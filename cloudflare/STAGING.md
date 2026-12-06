# ALICE — изолированное тестовое окружение

Это окружение намеренно отделено от production:

- Worker: `alice-nails-api-staging`
- D1: `alice-nails-staging-db`
- Worker config: `cloudflare/wrangler.staging.toml`
- `BOOKING_ENABLED=false` закреплён в staging-конфигурации.
- Production Worker `alice-nails-api` и D1 `alice-nails-db` workflow не использует.

## Автоматическое создание

Workflow `.github/workflows/deploy-alice-staging.yml` запускается только при push в ветку `work/prepare-alice-staging` или вручную. Он:

1. Проверяет GitHub secret `CLOUDFLARE_API_TOKEN`.
2. Ищет D1 с точным именем `alice-nails-staging-db`; если нет — создаёт новую базу.
3. Подставляет ID только этой staging-базы во временную копию staging-конфига на runner.
4. Применяет `schema.sql` только к `alice-nails-staging-db`.
5. Публикует только Worker `alice-nails-api-staging`.
6. Проверяет health, публичные услуги, московский месяц/расписание и закрытое бронирование.

Workflow не читает и не передаёт Telegram bot token или ID мастера. Поэтому защищённые admin-функции в staging до отдельной настройки секретов ожидаемо недоступны. Production secrets не копируются.

## Безопасность

- Не меняйте `cloudflare/wrangler.toml`: это production-конфигурация.
- Не запускайте production workflow `Deploy ALICE API` из этой ветки.
- Не включайте онлайн-запись в staging или production без отдельного согласования.
- Все данные staging — тестовые. Не добавляйте реальные телефоны клиентов.
- Если workflow завершится ошибкой, production Worker и D1 не должны измениться: имена ресурсов и конфигурация staging отличаются.

После успешного запуска адрес тестового Worker будет вида:
`https://alice-nails-api-staging.<account-subdomain>.workers.dev`.
