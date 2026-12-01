#!/usr/bin/env bash
# Отправить свежие логи в закрытый репозиторий. Ставит logs-setup.sh; команда tasher-logs вызывает этот файл,
# поэтому правки приходят с tasher-update.
set -uo pipefail
REPO=$(cat /etc/tasher-logs.repo)
W=/var/lib/tasher-logs; rm -rf "$W"; mkdir -p "$W"; cd "$W"
CS=/home/cs2/server/game/csgo
since="${1:--3h}"

journalctl -u cs2 --since "$since" --no-pager -o short-iso 2>&1 | grep -v "<BOT>" | tail -n 4000 > cs2.log   # строки ботов выкидываем — иначе 4000 строк хватает на полчаса
journalctl -u tasher --since "$since" --no-pager -o short-iso 2>&1 | tail -n 2000 > site.log
L=$(ls -t "$CS"/addons/counterstrikesharp/logs/*.txt 2>/dev/null | head -1)
[ -n "$L" ] && tail -n 3000 "$L" > css.log || echo "логов CounterStrikeSharp не нашёл" > css.log
{
  echo "время: $(date -Is)"; echo "uptime: $(uptime)"
  echo "сайт (git): $(git -C /opt/tasher log -1 --format='%h %s' 2>/dev/null)"
  for s in cs2 tasher; do echo "$s: $(systemctl is-active $s 2>/dev/null)"; done
  echo; df -h / | tail -1; free -m | sed -n 2p
  echo; echo "плагины:"; ls "$CS"/addons/counterstrikesharp/plugins 2>/dev/null
  echo; echo "аддоны Мастерской (дата файла = версия на сервере):"
  for d in /home/cs2/server/game/bin/linuxsteamrt64/steamapps/workshop/content/730/*/; do f=$(ls "$d"*.vpk 2>/dev/null | head -1); [ -n "$f" ] && echo "  $(basename "$d"): $(date -r "$f" '+%Y-%m-%d %H:%M') $(du -h "$f" | cut -f1)"; done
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
