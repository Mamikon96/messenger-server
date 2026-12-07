#!/usr/bin/env bash
# Локальный запуск: dev-PostgreSQL → миграции → бэкенд (start:dev). `dev.sh down` — остановка.
# Повторный запуск безопасен: compose up -d --wait запускает остановленный контейнер и пересоздаёт его
# при дрейфе конфигурации (например, RestartPolicy), migrate deploy применяет только новые миграции.
set -euo pipefail
cd "$(dirname "$0")/.."

PID_FILE=.dev.pid

# PID из файла наш, если процесс жив и является лидером своей группы (бэкенд запускается через setsid).
# Так устаревший PID, переиспользованный чужим процессом, не приведёт к kill чужой группы.
is_backend() {
  local pid=$1
  [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null && [ "$(ps -o pgid= -p "$pid" | tr -d ' ')" = "$pid" ]
}

if [ "${1:-}" = "down" ]; then
  if [ -f "$PID_FILE" ]; then
    pid=$(cat "$PID_FILE")
    if is_backend "$pid"; then
      # Бэкенд запущен в своей группе процессов (setsid): гасим всю группу (npm, nest, node).
      kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
    fi
    rm -f "$PID_FILE"
  fi
  docker compose stop postgres
  exit 0
fi

if [ -f "$PID_FILE" ] && is_backend "$(cat "$PID_FILE")"; then
  echo "Бэкенд уже запущен (PID $(cat "$PID_FILE")). Остановить: npm run dev:down" >&2
  exit 1
fi

docker compose up -d --wait postgres
npm run db:migrate

# Отдельная сессия: Ctrl+C в терминале не долетает до бэкенда сам, его останавливает trap ниже.
backend=
stop_backend() {
  [ -n "$backend" ] || return 0
  kill -TERM -- "-$backend" 2>/dev/null || kill -TERM "$backend" 2>/dev/null || true
}
trap stop_backend INT TERM
trap 'rm -f "$PID_FILE"' EXIT
setsid npm run start:dev &
backend=$!
echo "$backend" > "$PID_FILE"

status=0
wait "$backend" || status=$?
# wait прерывается сигналом раньше завершения бэкенда: дожидаемся его по-настоящему.
while kill -0 "$backend" 2>/dev/null; do
  wait "$backend" 2>/dev/null || status=$?
done
exit "$status"
