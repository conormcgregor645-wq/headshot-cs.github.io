#!/usr/bin/env bash
# Подключить оплату через Robokassa. Запуск от root:
#   bash pay-set.sh          спросит логин магазина и пароли (на экране они не видны), включит тестовый режим
#   bash pay-set.sh live     боевой режим: оплату видят все игроки
#   bash pay-set.sh test     снова тестовый: оплату видит только администрация сайта
#   bash pay-set.sh off      выключить оплату (пароли удаляются)
#   bash pay-set.sh receipt on|off   передавать состав чека (Receipt), если об этом попросит Robokassa
set -euo pipefail
ENVF=${ENVF:-/etc/tasher.env}
[ "$(id -u)" = 0 ] || { echo "запусти от root"; exit 1; }
[ -f "$ENVF" ] || { echo "нет файла $ENVF"; exit 1; }
# пароль может содержать любые знаки, поэтому без sed; права и владелец файла сохраняются
setenv() { local t; t=$(mktemp); grep -v "^$1=" "$ENVF" >"$t" || true; [ -z "${2:-}" ] || printf '%s=%s\n' "$1" "$2" >>"$t"; cat "$t" >"$ENVF"; rm -f "$t"; }
val() { sed -n "s/^$1=//p" "$ENVF" | tail -1; }
restart() { systemctl restart tasher; }
case "${1:-}" in
  live) [ -n "$(val ROBOKASSA_PASS1)" ] && [ -n "$(val ROBOKASSA_PASS2)" ] || { echo "сначала впиши пароли: bash pay-set.sh"; exit 1; }
    setenv ROBOKASSA_TEST 0; restart; echo "Готово: оплата включена для всех игроков." ;;
  test) setenv ROBOKASSA_TEST 1; restart; echo "Готово: тестовый режим, оплату видит только администрация." ;;
  off) for k in LOGIN PASS1 PASS2 TEST_PASS1 TEST_PASS2 TEST RECEIPT; do setenv "ROBOKASSA_$k" ""; done; restart; echo "Готово: оплата выключена." ;;
  receipt) [[ "${2:-}" =~ ^(on|off)$ ]] || { echo "on или off"; exit 1; }
    setenv ROBOKASSA_RECEIPT "$([ "$2" = on ] && echo 1 || echo 0)"; restart; echo "Готово: состав чека — $2." ;;
  "") read -rp "Идентификатор магазина (MerchantLogin): " L
    ask() { local v; read -rsp "$1: " v; echo >&2; [[ "$v" =~ ^[^[:space:]\"\'\\]{8,64}$ ]] || { echo "пароль: 8-64 знака, без пробелов, кавычек и обратной черты" >&2; exit 1; }; printf %s "$v"; }
    [[ "$L" =~ ^[A-Za-z0-9._-]{2,64}$ ]] || { echo "идентификатор указан неверно"; exit 1; }
    P1=$(ask "Боевой пароль #1"); P2=$(ask "Боевой пароль #2"); T1=$(ask "Тестовый пароль #1"); T2=$(ask "Тестовый пароль #2")
    [ "$P1" != "$P2" ] && [ "$T1" != "$T2" ] || { echo "пароль #1 и #2 должны отличаться"; exit 1; }
    # совпади тестовый пароль с боевым, тестовым платежом можно было бы подписать настоящий
    [ "$P2" != "$T2" ] || { echo "тестовый и боевой пароль #2 должны отличаться"; exit 1; }
    setenv ROBOKASSA_LOGIN "$L"; setenv ROBOKASSA_PASS1 "$P1"; setenv ROBOKASSA_PASS2 "$P2"; setenv ROBOKASSA_TEST_PASS1 "$T1"; setenv ROBOKASSA_TEST_PASS2 "$T2"
    setenv ROBOKASSA_HASH sha256; setenv ROBOKASSA_TEST 1; restart
    S=$(val SITE_URL); S=${S%/}
    cat <<T
Готово, включён тестовый режим. В кабинете Robokassa, «Технические настройки»:
  Алгоритм расчёта хеша: SHA256 (и для тестовых платежей тоже)
  Result URL:  $S/pay/result   метод POST
  Success URL: $S/pay/ok       метод GET
  Fail URL:    $S/pay/fail     метод GET
Проверь тестовый платёж на сайте под своим аккаунтом, потом: bash pay-set.sh live
T
    ;;
  *) echo "параметр: live, test, off, receipt или ничего"; exit 1 ;;
esac
