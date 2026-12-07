# Задачи backend
> Проверено: 2026-12-07 @ ad1ed07+dirty

Формат: `BE-NN` — название. Приоритет P1 (важно) … P3. Бэклог — одна строка ≤ 200 символов на задачу, детали — в `backlog/BE-NN.md` (при старте задачи контракт переносится сюда, файл удаляется).
Готовность — после зелёного `bash scripts/accept.sh` И APPROVE ревьюера `nestjs-reviewer`, если матрица в `acceptance.md` не освобождает от шага (см. `decisions.md` SH-D02, `CLAUDE.md`).

## В работе
- **BE-69 (P1)** Скрипт scripts/dev.sh и npm run dev / dev:down
  - Цель: одна команда поднимает БД и бэкенд в правильном порядке, одна останавливает.
  - Критерии приёмки:
    1. `npm run dev` = `bash scripts/dev.sh`: `docker compose up -d --wait postgres` → `prisma migrate deploy` (`npm run db:migrate`) → `npm run start:dev`; при ошибке любого шага выход ≠ 0, дальше не идём.
    2. Повторный запуск идемпотентен: при работающей БД ничего не ломает, при остановленном контейнере запускает, при дрейфе конфигурации compose пересоздаёт (после запуска `docker inspect` показывает RestartPolicy = unless-stopped).
    3. `dev.sh` пишет PID в `.dev.pid` (в .gitignore). Ctrl+C останавливает только бэкенд (контейнер БД продолжает работать). `npm run dev:down` гасит процессы `start:dev` по PID-файлу (если файла нет или процесс мёртв — пропускает) и выполняет `docker compose stop postgres`; данные тома сохраняются.
    4. Тест `scripts/dev.spec.mjs` (подмена docker/npm заглушками в PATH): порядок вызовов, остановка при ошибке шага, dev:down с живым и мёртвым PID.
    5. README: раздел «Локальный запуск» описывает dev/dev:down и причину (дрейф RestartPolicy); `.env` и порт 5434 согласованы.
  - Вне рамок: app-сервис в compose (BE-70), `postgres-test` (ведёт accept.sh), CI.
  - Затрагивает: scripts/dev.sh (новый), scripts/dev.spec.mjs (новый), `package.json`, `.gitignore`, `README.md`; контракт API: нет; схема БД: нет.
  - Проверка: `bash scripts/check-fast.sh`; финал `bash scripts/accept.sh`.
  - Осталось: контракт подтверждён; реализовано (dev.spec.mjs, dev.sh, package.json, .gitignore, README), ручной прогон с docker пройден; ревью `nestjs-reviewer`: APPROVE WITH FIXES, MINOR исправлены (проверка владельца PID через pgid, отказ от второго запуска, trap до старта бэкенда, тесты SIGINT/двойного запуска/чужого PID); флак теста двойного запуска исправлен (ожидание лога start:dev до снимка вызовов); дальше повторный `bash scripts/accept.sh` → push и PR в develop (`git-flow.md`).

## Бэклог
- **BE-75 (P3)** Таймаут получения соединения пула PrismaPg (connectionTimeoutMillis): ожидание сейчас бесконечное; выделено из анализа BE-68
- **BE-74 (P3)** Хвост BE-67 (MINOR ревью): ограничить таймаутом $disconnect перед финальной ошибкой старта, чтобы падение не превращалось в зависание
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
