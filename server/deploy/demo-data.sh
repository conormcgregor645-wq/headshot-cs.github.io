#!/usr/bin/env bash
# Тестовые кланы и игроки на сайте (посмотреть, как выглядят вкладки). Запуск от root:
#   bash demo-data.sh on    — добавить 10 кланов и 15 игроков в рейтинг и топ Хэша
#   bash demo-data.sh off   — убрать всё тестовое (до конца месяца — обязательно, иначе они займут призовые места)
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "запусти от root"; exit 1; }
MODE=${1:-}; [[ "$MODE" =~ ^(on|off)$ ]] || { echo "используй: bash demo-data.sh on | off"; exit 1; }
set -a; [ -f /etc/tasher.env ] && . /etc/tasher.env; set +a
DIR=$(cd "$(dirname "$0")" && pwd)
DB=${DB_PATH:-$DIR/../var/tasher.db}
OWN=$(stat -c %U "$DB")
DB_PATH=$DB SITE_URL=${SITE_URL:-https://tashercs.ru} runuser -u "$OWN" -- env DB_PATH="$DB" SITE_URL="${SITE_URL:-https://tashercs.ru}" node "$DIR/demo-data.js" "$MODE"
