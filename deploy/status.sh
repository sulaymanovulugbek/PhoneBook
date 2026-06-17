#!/usr/bin/env bash
# Полный статус справочника: сервисы, порты, БД, синхронизация, бэкапы, ошибки.
#
#   sudo bash deploy/status.sh
#
# Без аргументов — раз показывает и выходит.
# С --watch — обновляется каждые 5 секунд (Ctrl+C для выхода).
set -u

INSTALL_DIR="${INSTALL_DIR:-/opt/phonebook}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/phonebook}"
DB="$INSTALL_DIR/backend/employees.db"

WATCH=0
[ "${1:-}" = "--watch" ] && WATCH=1

c_g=$'\e[1;32m'; c_y=$'\e[1;33m'; c_r=$'\e[1;31m'; c_d=$'\e[0;90m'; c_b=$'\e[1m'; c_c=$'\e[1;36m'; c_n=$'\e[0m'

icon_ok=" ${c_g}●${c_n}"
icon_bad=" ${c_r}●${c_n}"
icon_warn=" ${c_y}●${c_n}"

svc_line() {
    local unit="$1" label="$2"
    if systemctl is-active --quiet "$unit"; then
        local since rss
        since=$(systemctl show "$unit" -p ActiveEnterTimestamp --value 2>/dev/null | cut -d' ' -f2-3)
        rss=$(systemctl show "$unit" -p MemoryCurrent --value 2>/dev/null)
        if [ -n "$rss" ] && [ "$rss" != "[not set]" ] && [ "$rss" != "0" ]; then
            rss=$((rss / 1024 / 1024))
            printf "%s %-32s %sactive%s    с %s    ${c_d}RSS ${rss} MB${c_n}\n" "$icon_ok" "$label" "$c_g" "$c_n" "$since"
        else
            printf "%s %-32s %sactive%s    с %s\n" "$icon_ok" "$label" "$c_g" "$c_n" "$since"
        fi
    elif systemctl is-enabled --quiet "$unit" 2>/dev/null; then
        printf "%s %-32s %sinactive%s\n" "$icon_bad" "$label" "$c_r" "$c_n"
    else
        printf "%s %-32s %sне установлен%s\n" "$icon_warn" "$label" "$c_d" "$c_n"
    fi
}

port_line() {
    local port="$1" label="$2"
    if ss -tln 2>/dev/null | awk '{print $4}' | grep -qE "(^|:)${port}\$"; then
        printf "%s :%-5s  %s\n" "$icon_ok" "$port" "$label"
    else
        printf "%s :%-5s  %s%s%s\n" "$icon_bad" "$port" "$c_r" "$label · нет listener" "$c_n"
    fi
}

http_line() {
    local label="$1" url="$2"
    local code
    code=$(curl -fsS --max-time 4 -o /dev/null -w "%{http_code}" "$url" 2>/dev/null || echo "000")
    if [ "$code" = "200" ]; then
        printf "%s %-22s %s%s%s\n" "$icon_ok" "$label" "$c_d" "$url -> 200" "$c_n"
    else
        printf "%s %-22s %s%s -> %s%s\n" "$icon_bad" "$label" "$c_r" "$url" "$code" "$c_n"
    fi
}

human_age() {
    local sec="$1"
    [ -z "$sec" ] && { echo "—"; return; }
    if   [ "$sec" -lt 60 ]; then printf "%d сек назад" "$sec"
    elif [ "$sec" -lt 3600 ]; then printf "%d мин назад" "$((sec / 60))"
    elif [ "$sec" -lt 86400 ]; then printf "%d ч назад" "$((sec / 3600))"
    else printf "%d дн назад" "$((sec / 86400))"
    fi
}

print_status() {
    local now
    now=$(date "+%Y-%m-%d %H:%M:%S")

    printf "%s╔════════════════════════════════════════════════════════════════════╗%s\n" "$c_c" "$c_n"
    printf "%s║%s  ${c_b}ApexBank Directory · Статус${c_n}%s%-44s║%s\n" "$c_c" "$c_n" "$c_c" "" "$c_n"
    printf "%s║%s  ${c_d}%s · %s${c_n}%s%*s║%s\n" "$c_c" "$c_n" "$now" "$(hostname)" "$c_c" $((68 - ${#now} - $(hostname | wc -c))) "" "$c_n"
    printf "%s╚════════════════════════════════════════════════════════════════════╝%s\n" "$c_c" "$c_n"
    echo

    # === Сервисы ===
    printf "${c_b}Сервисы${c_n}\n"
    svc_line phonebook-api.service              "phonebook-api"
    svc_line phonebook-admin.service            "phonebook-admin"
    svc_line nginx.service                      "nginx"
    svc_line phonebook-healthcheck.timer        "phonebook-healthcheck (timer)"
    svc_line phonebook-backup.timer             "phonebook-backup (timer)"
    echo

    # === Порты ===
    printf "${c_b}Порты${c_n}\n"
    port_line 80   "nginx"
    port_line 8000 "phonebook-api (loopback)"
    port_line 8001 "phonebook-admin (loopback)"
    echo

    # === HTTP healthcheck ===
    printf "${c_b}HTTP проверки${c_n}\n"
    http_line "api"        "http://127.0.0.1:8000/api/health"
    http_line "admin"      "http://127.0.0.1:8001/admin/api/status"
    http_line "nginx/spa"  "http://127.0.0.1/healthz"
    echo

    # === База данных ===
    if [ -f "$DB" ]; then
        local size_mb total active admins dupes sync_logs last_sync_at last_sync_status last_sync_count age_sec
        size_mb=$(du -m "$DB" 2>/dev/null | cut -f1)
        total=$(sqlite3 -readonly "$DB" "SELECT COUNT(*) FROM employees;" 2>/dev/null || echo "?")
        active=$(sqlite3 -readonly "$DB" "SELECT COUNT(*) FROM employee_presence WHERE is_present=1;" 2>/dev/null || echo "?")
        admins=$(sqlite3 -readonly "$DB" "SELECT COUNT(*) FROM admin_users WHERE is_active=1;" 2>/dev/null || echo "?")
        sync_logs=$(sqlite3 -readonly "$DB" "SELECT COUNT(*) FROM sync_logs;" 2>/dev/null || echo "?")
        last_sync_at=$(sqlite3 -readonly "$DB" "SELECT started_at FROM sync_logs ORDER BY started_at DESC LIMIT 1;" 2>/dev/null || echo "")
        last_sync_status=$(sqlite3 -readonly "$DB" "SELECT status FROM sync_logs ORDER BY started_at DESC LIMIT 1;" 2>/dev/null || echo "")
        last_sync_count=$(sqlite3 -readonly "$DB" "SELECT employees_synced FROM sync_logs ORDER BY started_at DESC LIMIT 1;" 2>/dev/null || echo "0")
        age_sec=$(sqlite3 -readonly "$DB" "SELECT CAST((strftime('%s','now') - strftime('%s', MAX(started_at))) AS INTEGER) FROM sync_logs;" 2>/dev/null || echo "")
        printf "${c_b}База данных${c_n}  ${c_d}%s · %s MB${c_n}\n" "$DB" "${size_mb:-?}"
        printf "  Сотрудников:        %s\n" "$total"
        printf "  Активных:           %s\n" "$active"
        printf "  Админов:            %s\n" "$admins"
        printf "  Sync logs:          %s\n" "$sync_logs"
        if [ -n "$last_sync_at" ]; then
            local color="$c_g"
            case "$last_sync_status" in
                success) color="$c_g" ;;
                error)   color="$c_r" ;;
                skipped) color="$c_y" ;;
                *)       color="$c_d" ;;
            esac
            printf "  Последняя:          ${color}%-10s${c_n}  %s записей  (%s)\n" \
                   "$last_sync_status" "$last_sync_count" "$(human_age "$age_sec")"
        else
            printf "  Последняя:          %s—%s\n" "$c_d" "$c_n"
        fi
    else
        printf "%sБаза данных:%s ${c_r}не найдена ($DB)${c_n}\n" "$c_b" "$c_n"
    fi
    echo

    # === Диск ===
    printf "${c_b}Диск${c_n}\n"
    if [ -d "$INSTALL_DIR" ]; then
        printf "  %-26s %s\n" "$INSTALL_DIR" "$(du -sh "$INSTALL_DIR" 2>/dev/null | cut -f1)"
    fi
    if [ -d "$BACKUP_ROOT" ]; then
        local count
        count=$(find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l)
        printf "  %-26s %s   (%s бэкапов)\n" "$BACKUP_ROOT" "$(du -sh "$BACKUP_ROOT" 2>/dev/null | cut -f1)" "$count"
    fi
    df -h "$INSTALL_DIR" 2>/dev/null | tail -1 | awk -v c1="$c_d" -v c0="$c_n" '
        { printf "  %s%-26s%s %s свободно из %s\n", c1, $6, c0, $4, $2 }'
    echo

    # === Бэкапы ===
    if [ -d "$BACKUP_ROOT" ]; then
        printf "${c_b}Бэкапы (последние 5)${c_n}\n"
        find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' 2>/dev/null \
            | sort -rn | head -5 | while read -r ts path; do
                name=$(basename "$path")
                sz=$(du -sh "$path" 2>/dev/null | cut -f1)
                printf "  %-22s %s\n" "$name" "$sz"
            done
        echo
    fi

    # === Auto-checks (timer) ===
    printf "${c_b}Авто-проверка (timer)${c_n}\n"
    if systemctl is-enabled --quiet phonebook-healthcheck.timer 2>/dev/null; then
        local next last
        next=$(systemctl show phonebook-healthcheck.timer -p NextElapseUSecRealtime --value 2>/dev/null)
        last=$(systemctl show phonebook-healthcheck.timer -p LastTriggerUSec --value 2>/dev/null)
        printf "  Последняя проверка:  %s\n" "${last:-—}"
        printf "  Следующая:           %s\n" "${next:-—}"
    else
        printf "  %sНе включена%s\n" "$c_y" "$c_n"
    fi
    echo

    # === Последние ошибки ===
    printf "${c_b}Последние ошибки в логах (5 мин)${c_n}\n"
    local errs
    errs=$(journalctl -u phonebook-api -u phonebook-admin --since "5 min ago" --no-pager 2>/dev/null \
           | grep -iE 'error|exception|traceback|critical' | tail -5)
    if [ -z "$errs" ]; then
        printf "  ${c_g}пусто${c_n}\n"
    else
        echo "$errs" | sed 's/^/  /'
    fi
    echo
}

if [ "$WATCH" -eq 1 ]; then
    while true; do
        clear
        print_status
        sleep 5
    done
else
    print_status
fi
