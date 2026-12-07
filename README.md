# messenger-server

Бэкенд мессенджера для малой закрытой группы (до ~1 000 пользователей): NestJS, PostgreSQL, WebSocket. Вход и регистрация по логину и паролю (`POST /api/auth/login`, `POST /api/auth/register`, BE-44); passkeys и инвайты удалены в BE-33. Клиент — отдельный репозиторий `messenger-client-react`. Контракт API — `docs/client-integration.md`.

## Локальный запуск

```bash
cp .env.example .env # проверить PUBLIC_URL и ALLOWED_ORIGINS (origin клиента); ключей провайдеров нет
npm install          # генерирует клиент Prisma
npm run dev          # PostgreSQL (порт 5434) → миграции → start:dev
npm run dev:down     # остановить бэкенд и контейнер БД (данные в томе сохраняются)
```

`npm run dev` = `scripts/dev.sh`: `docker compose up -d --wait postgres`, `npm run db:migrate`, `npm run start:dev`. Команда идемпотентна: при работающей БД ничего не ломает, остановленный контейнер запускает, а при расхождении конфигурации с `docker-compose.yml` (например, `restart: unless-stopped` добавили после создания контейнера) compose пересоздаёт контейнер, и RestartPolicy становится `unless-stopped`. Ctrl+C останавливает только бэкенд, БД продолжает работать. PID бэкенда пишется в `.dev.pid` (в `.gitignore`), по нему `dev:down` гасит процессы. `DATABASE_URL` в `.env.example` смотрит на тот же порт 5434, что и compose.

`PUBLIC_URL` — внешний адрес приложения: от него зависит флаг `Secure` у cookie сессии (только при `https`).

## Первый администратор

Назначение администратора — CLI `npm run admin:promote <login>` (после `npm run build`; логин без учёта регистра; отключённому пользователю отказывает, код выхода 1). Пользователей создаёт регистрация (BE-44).

## За reverse proxy

В проде SPA и API обслуживаются с одного origin за reverse proxy (`/api/*` и `/ws` с Upgrade). Укажите `TRUST_PROXY=1`, иначе лимит запросов к публичным эндпоинтам входа будет общим для всех клиентов (при `https` в `PUBLIC_URL` и `TRUST_PROXY=0` сервер пишет предупреждение при старте).

## Команды

```bash
npm run dev            # БД + миграции + запуск с перезагрузкой
npm run dev:down       # остановка бэкенда и БД
npm run start:dev      # только бэкенд с перезагрузкой (БД уже поднята)
npm run build          # сборка
npm run lint           # oxlint
npm test               # unit (Vitest)
npm run test:e2e       # e2e (нужна тестовая БД)
bash scripts/accept.sh # приёмка: память + lint + build + unit + e2e
```

Приёмка (нужен Docker) поднимает отдельную одноразовую БД `postgres-test` на порту 5433 и не трогает dev-данные.
