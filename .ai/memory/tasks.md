# Задачи backend
> Проверено: 2026-12-07 @ 2172ca9+dirty

Формат: `BE-NN` — название. Приоритет P1 (важно) … P3. Бэклог — одна строка ≤ 200 символов на задачу, детали — в `backlog/BE-NN.md` (при старте задачи контракт переносится сюда, файл удаляется).
Готовность — после зелёного `bash scripts/accept.sh` И APPROVE ревьюера `nestjs-reviewer`, если матрица в `acceptance.md` не освобождает от шага (см. `decisions.md` SH-D02, `CLAUDE.md`).

## В работе
- **BE-68 (P1)** Эндпоинты GET /api/health/live и /api/health/ready
  - Цель: оркестратор и мониторинг отличают «процесс жив» от «готов принимать трафик (БД доступна)».
  - Критерии приёмки:
    1. `GET /api/health/live` → 200 `{"status":"ok"}` без сессии, CSRF и Origin, без обращения к БД.
    2. `GET /api/health/ready` → 200 `{"status":"ok"}` при доступной БД (`SELECT 1` через метод `PrismaService`, переиспользующий `checkDatabase`).
    3. `/ready` при ошибке БД или таймауте (~2 с, поле переопределяется в тестах) → 503 `{"status":"unavailable"}` без деталей и строки подключения; тело вне формата ошибок §1.3, это оговорено в документации.
    4. Одновременные проверки схлопываются (single-flight): параллельные `/ready` дают один вызов БД; результат кэшируется ~1 с.
    5. Запросы к `/api/health/*` не логируются, в том числе на 503 (без `logger.error` фильтра); одна строка warn только при смене состояния БД ok↔fail, через `sanitize`.
    6. Заголовок `Cache-Control: no-store` на обоих ответах; эндпоинты не попадают под лимиты auth.
    7. Документация: `docs/client-integration.md` (новый раздел служебных эндпоинтов, убрать «health-эндпоинт» из §8б п.6), `docs/contract.md`, `.ai/memory/architecture.md` (модуль, маршруты, правило «health не логируется»); решение — в `decisions/`.
  - Вне рамок: метрики, проверка WS, Dockerfile/compose healthcheck (BE-70), `connectionTimeoutMillis` пула (BE-75), graceful drain (BE-71), клиентская задача (клиент эндпоинты не вызывает).
  - Затрагивает: новый модуль health, `src/prisma/prisma.service.ts`, `src/app.module.ts`, `docs/`, `.ai/memory/architecture.md`; контракт API: да; схема БД: нет.
  - Проверка: `bash scripts/check-fast.sh`; финал `bash scripts/accept.sh`.
  - Осталось: реализация, тесты, документация и решение BE-D42 закоммичены; дальше `bash scripts/accept.sh` → `nestjs-reviewer` (исправить BLOCKER/MAJOR) → push и PR в develop (`git-flow.md`).

## Бэклог
- **BE-75 (P3)** Таймаут получения соединения пула PrismaPg (connectionTimeoutMillis): ожидание сейчас бесконечное; выделено из анализа BE-68
- **BE-74 (P3)** Хвост BE-67 (MINOR ревью): ограничить таймаутом $disconnect перед финальной ошибкой старта, чтобы падение не превращалось в зависание
- **BE-69 (P1)** Скрипт scripts/dev.sh и npm run dev / dev:down: compose up -d --wait postgres → prisma migrate deploy → start:dev; идемпотентно, обновить README
- **BE-71 (P2)** Проверить порядок graceful shutdown: стоп приёма, закрытие WS, дождаться текущих запросов, затем $disconnect; правки и тест при необходимости
- **BE-70 (P3)** Dockerfile и сервис app в compose: service_healthy, сервис migrate, healthcheck /ready, restart, stop_grace_period. Прод — только Docker
- **BE-72 (P3)** CI на GitHub Actions: service container postgres с health-cmd, lint/типы/unit/migrate/e2e, required check для develop. Нужен tech-approval
- **BE-73 (P3)** CD: сборка образа → миграции → новая версия → ждать /ready → остановить старую; откат при провале /ready; миграции expand→contract. Прод — только Docker (compose); зависит от BE-70
- **BE-65 (P3, харнес)** Хвосты BE-43 (MINOR ревью): дождаться tee в accept.sh, устойчивый тест замка, fd замка для детей
- **BE-47 (P3)** Лимит на смену пароля POST /api/me/password (два argon2 на запрос)
- **BE-27 (P3, харнес)** Харнес: мутационные тесты check-sync.spec зависят от состояния tasks.md
- **BE-23 (P3, хвосты BE-21, MINOR ревью)** Хвосты BE-21 (MINOR ревью): последний админ, пробелы покрытия, npm audit
- **BE-22 (P1, клиент `messenger-client-react`)** Клиент: вход/регистрация по логину и паролю (messenger-client-react)
- **BE-15 (P1, клиент `messenger-client-react`)** Клиент: подключить WebSocket (/ws, коды 1006/4401/4008, догонка since)
- **BE-16 (P3, хвосты BE-09, MINOR)** Хвосты BE-09 (MINOR): maxPayload в логе, O(N) в ConnectionRegistry.remove и др.
- **BE-14 (P3, хвосты BE-08, MINOR ревью)** Хвосты BE-08 (MINOR ревью): MessagesService, MessageRateLimiter, таймаут транзакции
- **BE-11 (P3, техдолг, MINOR ревью фазы 1)** Техдолг (MINOR ревью фазы 1): trap в accept.sh, чистка сессий, README, z.url()
- **BE-06 (P3, техдолг)** isAdmin в теле GET /api/auth/session для админ-UI клиента
- **BE-59 (P3)** Хвосты BE-07 (minor из ревью, не блокируют)
- **BE-60 (P3)** Харнес: разобрать рост «System tools» 6,0 → 7,7 тыс. после выключения плагинов (BE-58)
- **BE-61 (P3)** check-sync: description агентов ≤ 250 символов, skills из frontmatter существуют, нет ссылок на несуществующие пути
