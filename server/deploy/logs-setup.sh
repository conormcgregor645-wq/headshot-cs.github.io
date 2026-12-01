#!/usr/bin/env bash
# Логи сервера → закрытый репозиторий GitHub, чтобы Claude читал их сам.
# Раз в 10 минут (и по команде tasher-logs) берёт свежие логи CS2, сайта и CounterStrikeSharp,
# вырезает ключи, пароли и IP игроков и отправляет ОДНИМ коммитом (история не копится — force push).
#
# Запуск (root):  bash /opt/tasher/server/deploy/logs-setup.sh git@github.com:<владелец>/tasher-logs.git
# Репозиторий должен быть ЗАКРЫТЫМ (Private). Скрипт выведет ключ — его надо добавить в
# репозиторий: Settings → Deploy keys → Add deploy key → галочка «Allow write access».
set -euo pipefail
REPO="${1:-}"
[ -n "$REPO" ] || { echo "укажи адрес: bash logs-setup.sh git@github.com:<владелец>/tasher-logs.git"; exit 1; }
case "$REPO" in git@github.com:*) ;; *) echo "нужен SSH-адрес вида git@github.com:<владелец>/tasher-logs.git"; exit 1;; esac

KEY=/root/.ssh/tasher_logs
mkdir -p /root/.ssh && chmod 700 /root/.ssh
[ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N "" -C "tasher-logs@$(hostname)" -f "$KEY"
grep -q "^github.com " /root/.ssh/known_hosts 2>/dev/null || ssh-keyscan -t ed25519 github.com >> /root/.ssh/known_hosts 2>/dev/null
echo "$REPO" > /etc/tasher-logs.repo

# сама команда — в репозитории (server/deploy/tasher-logs.sh), чтобы правки приходили с tasher-update
printf '#!/usr/bin/env bash\nexec bash /opt/tasher/server/deploy/tasher-logs.sh "$@"\n' > /usr/local/bin/tasher-logs
chmod 755 /usr/local/bin/tasher-logs

cat > /etc/systemd/system/tasher-logs.service <<'UNIT'
[Unit]
Description=TASHER: логи в закрытый репозиторий
[Service]
Type=oneshot
Nice=15
ExecStart=/usr/local/bin/tasher-logs
UNIT
cat > /etc/systemd/system/tasher-logs.timer <<'UNIT'
[Unit]
Description=TASHER: логи раз в 10 минут
[Timer]
OnBootSec=3min
OnUnitActiveSec=10min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now tasher-logs.timer >/dev/null

echo
echo "=== Ключ для GitHub (Settings → Deploy keys → Add deploy key, включи «Allow write access») ==="
cat "$KEY.pub"
echo
if GIT_SSH_COMMAND="ssh -i $KEY -o IdentitiesOnly=yes" git ls-remote "$REPO" >/dev/null 2>&1; then
  /usr/local/bin/tasher-logs
else
  echo "Ключ ещё не добавлен. Добавь его и запусти: tasher-logs"
fi
