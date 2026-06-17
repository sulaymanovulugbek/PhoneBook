#!/usr/bin/env bash
# Минимальная проверка для systemd-timer'а. Каждый запуск проверяет:
#   1. /api/health           — public API
#   2. /admin/api/status     — admin (без авторизации)
#   3. /healthz через nginx  — fronend reachable
#   4. SQLite доступна для чтения
#   5. /opt/phonebook диск > 500 MB свободно
#   6. AD-sync был < SYNC_MAX_AGE_MIN минут назад (необязательная проверка)
#
# Лог: journalctl -t phonebook-health
# Exit code: 0 = всё ок, >0 = число падений

set -u

INSTALL_DIR="${INSTALL_DIR:-/opt/phonebook}"
SYNC_MAX_AGE_MIN="${SYNC_MAX_AGE_MIN:-30}"
DISK_MIN_MB="${DISK_MIN_MB:-500}"

errors=0
report_ok()   { logger -t phonebook-health "ok   $*"; }
report_fail() { logger -t phonebook-health -p user.warning "fail $*"; errors=$((errors+1)); }

# 1-3: HTTP-эндпоинты
probe() {
    local label="$1" url="$2"
    local body
    body=$(curl -fsS --max-time 5 -o /tmp/_phbk_probe -w "%{http_code}" "$url" 2>/dev/null) || {
        report_fail "$label unreachable ($url)"
        return 1
    }
    if [ "$body" = "200" ]; then
        report_ok "$label $body"
    else
        report_fail "$label http=$body"
    fi
}
probe api    http://127.0.0.1:8000/api/health
probe admin  http://127.0.0.1:8001/admin/api/status
probe nginx  http://127.0.0.1/healthz

# 4: SQLite
DB="$INSTALL_DIR/backend/employees.db"
if [ -f "$DB" ]; then
    if sqlite3 -readonly "$DB" "SELECT COUNT(*) FROM employees;" >/dev/null 2>&1; then
        report_ok "db readable"
    else
        report_fail "db read failed ($DB)"
    fi
else
    report_fail "db missing ($DB)"
fi

# 5: disk
free_mb=$(df -m --output=avail "$INSTALL_DIR" 2>/dev/null | tail -n1 | tr -d ' ')
if [ -n "$free_mb" ] && [ "$free_mb" -lt "$DISK_MIN_MB" ]; then
    report_fail "low disk: ${free_mb} MB free (< ${DISK_MIN_MB})"
else
    report_ok "disk ${free_mb} MB free"
fi

# 6: AD-sync age — мягкая проверка, не считаем падением если AD просто не настроен
if [ -f "$DB" ]; then
    age_sec=$(sqlite3 -readonly "$DB" "
        SELECT CAST((strftime('%s','now') - strftime('%s', MAX(finished_at))) AS INTEGER)
        FROM sync_logs WHERE status='success';
    " 2>/dev/null || echo "")
    if [ -n "$age_sec" ] && [ "$age_sec" != "" ]; then
        age_min=$((age_sec / 60))
        if [ "$age_min" -gt "$SYNC_MAX_AGE_MIN" ]; then
            logger -t phonebook-health -p user.notice "warn sync stale: ${age_min} min ago"
        else
            report_ok "sync ${age_min} min ago"
        fi
    fi
fi

exit "$errors"
