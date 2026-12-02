# Развёртывание ALICE — Nails with Love на VPS

Это инструкция для будущего запуска на Linux VPS. Сейчас ничего покупать, запускать или подключать не нужно.

## Что подготовлено
- Docker Compose запускает PostgreSQL и Node.js API.
- База хранит данные в постоянном Docker volume.
- API доступен локально на сервере на порту 3000; наружу его следует публиковать через HTTPS reverse proxy.
- Клиентская запись принудительно закрыта: `BOOKING_ENABLED=false`.
- Health check проверяет API и соединение с PostgreSQL.

## Что понадобится
1. Linux VPS с Docker Engine и Docker Compose plugin.
2. Доменное имя и HTTPS для API.
3. Числовой Telegram user ID мастера.
4. Токен Telegram-бота. Не отправляйте его в чат и не коммитьте в GitHub.

## Подготовка на сервере
Склонируйте ветку `feature/admin-bookings-management`:

```sh
git clone --branch feature/admin-bookings-management https://github.com/Alisa-fox2011/alice-nails-2.-Descr.git
cd alice-nails-2.-Descr
```

Создайте приватные файлы окружения:

```sh
cp backend/.env.example backend/.env
cp backend/.env.db.example backend/.env.db
chmod 600 backend/.env backend/.env.db
```

В `backend/.env.db` задайте уникальный длинный пароль PostgreSQL.

В `backend/.env` задайте:
- `NODE_ENV=production`
- `DATABASE_URL=postgresql://alice_nails:ВАШ_ПАРОЛЬ@db:5432/alice_nails` (пароль должен совпадать с `POSTGRES_PASSWORD`; специальные символы URL-кодируйте).
- `TELEGRAM_BOT_TOKEN` — токен бота.
- `ADMIN_TELEGRAM_USER_ID` — числовой Telegram ID мастера.
- `ADMIN_CHAT_ID` — ID чата для уведомлений.
- `ALLOWED_ORIGIN` — точный origin клиентского сайта.
- `BOOKING_TIME_ZONE` — часовой пояс студии в формате IANA.

Не публикуйте эти файлы и не добавляйте их в Git.

## Первый запуск

```sh
docker compose config
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 api
```

Проверка API на сервере:

```sh
curl -i http://127.0.0.1:3000/api/health
```

Ожидаемый ответ содержит `"database":"connected"`.

## HTTPS и подключение Mini App
Настройте reverse proxy с действующим TLS-сертификатом и проксированием на `127.0.0.1:3000`. Не открывайте порт PostgreSQL в интернет.

После проверки HTTPS API его адрес можно будет указать в `API_BASE_URL` клиентской страницы. До этого фронтенд остаётся демо-версией и не подключён к базе.

## Важные ограничения
- Не устанавливайте `BOOKING_ENABLED=true`: онлайн-запись остаётся закрытой, пока владелец явно не разрешит её открыть.
- Все дни недели в новой базе создаются закрытыми. Рабочие часы и услуги нужно внести после запуска.
- Не переинициализируйте базу поверх существующих данных без резервной копии.
- Перед обновлением делайте резервную копию PostgreSQL.
- Эта инструкция не означает, что сервер уже куплен, настроен или подключён к Telegram.
