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

cat > /usr/local/bin/tasher-logs <<'SCRIPT'
#!/usr/bin/env bash
# Отправить свежие логи в закрытый репозиторий (см. /opt/tasher/server/deploy/logs-setup.sh)
set -uo pipefail
REPO=$(cat /etc/tasher-logs.repo)
W=/var/lib/tasher-logs; rm -rf "$W"; mkdir -p "$W"; cd "$W"
CS=/home/cs2/server/game/csgo
since="${1:--3h}"

journalctl -u cs2 --since "$since" --no-pager -o short-iso 2>&1 | tail -n 4000 > cs2.log
journalctl -u tasher --since "$since" --no-pager -o short-iso 2>&1 | tail -n 2000 > site.log
L=$(ls -t "$CS"/addons/counterstrikesharp/logs/*.txt 2>/dev/null | head -1)
[ -n "$L" ] && tail -n 3000 "$L" > css.log || echo "логов CounterStrikeSharp не нашёл" > css.log
{
  echo "время: $(date -Is)"; echo "uptime: $(uptime)"
  echo "сайт (git): $(git -C /opt/tasher log -1 --format='%h %s' 2>/dev/null)"
  for s in cs2 tasher; do echo "$s: $(systemctl is-active $s 2>/dev/null)"; done
  echo; df -h / | tail -1; free -m | sed -n 2p
  echo; echo "плагины:"; ls "$CS"/addons/counterstrikesharp/plugins 2>/dev/null
  echo; echo "модули VIP:"; ls "$CS"/addons/counterstrikesharp/plugins/VIPCore/modules 2>/dev/null || ls "$CS"/addons/counterstrikesharp/shared 2>/dev/null
} > status.txt

# вырезаем секреты: все значения из /etc/tasher.env, пароли из server.cfg, IP-адреса (кроме 127.0.0.1)
S=$(mktemp)
grep -hE '^[A-Za-z_]+=' /etc/tasher.env 2>/dev/null | cut -d= -f2- | tr -d '"'"'" | awk 'length($0)>=6' > "$S"
grep -hiE '^\s*(rcon_password|sv_password|sv_setsteamaccount)\s' "$CS"/cfg/*.cfg 2>/dev/null | awk '{print $2}' | tr -d '"' | awk 'length($0)>=4' >> "$S"
grep -hoE '"(key|password|token|Password|ApiKey)"\s*:\s*"[^"]{4,}"' -r "$CS"/addons/counterstrikesharp/configs 2>/dev/null | sed -E 's/.*:\s*"([^"]*)"/\1/' >> "$S"
perl -i -pe 'BEGIN{open F,"<","'"$S"'";@s=grep{length}map{chomp;$_}<F>;close F}
  for my $x(@s){s/\Q$x\E/***/g}
  s/\b(?!127\.0\.0\.1\b)(\d{1,3}\.){3}\d{1,3}\b/x.x.x.x/g;
  s/((?:key|token|password|secret)[=:]\s*)\S+/$1***/gi' cs2.log site.log css.log status.txt
rm -f "$S"

git init -q -b main . && git add -A
git -c user.name=tasher-server -c user.email=server@tashercs.ru commit -qm "логи $(date '+%Y-%m-%d %H:%M')"
GIT_SSH_COMMAND="ssh -i /root/.ssh/tasher_logs -o IdentitiesOnly=yes" git push -qf "$REPO" main 2>&1 | grep -v "^$" || true
echo "логи отправлены ($(date '+%H:%M'))"
SCRIPT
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
