#!/usr/bin/env bash
# =============================================================================
# ApexBank Directory — robust installer for OEL 8 / 9 (also RHEL/Rocky/Alma).
#
#   sudo bash deploy/install.sh
#
# Override via env:
#   INSTALL_DIR=/opt/phonebook   SERVICE_USER=phonebook
#   PORT_API=8000                PORT_ADMIN=8001
#   NODE_MAJOR=20                BACKUP_ROOT=/var/backups/phonebook
#
# What this does (in order):
#   0)  Pre-flight: root, OS, resources, dnf locks
#   1)  System packages (python, gcc, nginx, sqlite, firewalld, …)
#   2)  Node.js (resolves AppStream-vs-NodeSource conflicts)
#   3)  Service user `phonebook`
#   4)  Stop old phonebook-* services (graceful)
#   5)  Free ports 8000/8001 forcefully (kill foreign processes)
#   6)  Backup existing data (employees.db + .admin_key + branding)
#   7)  Copy source to /opt/phonebook (excluding venv / db / secrets)
#   8)  Python venv + pip install -r requirements.txt
#   9)  npm ci + npm run build (production static)
#  10)  Permissions + writable dirs
#  11)  Install /usr/local/bin/phonebook CLI shim
#  12)  systemd units (api, admin, healthcheck.timer, backup.timer)
#  13)  nginx config (reverse-proxy + static SPA)
#  14)  SELinux contexts (with verification)
#  15)  firewalld http/https
#  16)  Start everything
#  17)  Smoke-test via direct ports + via nginx (12 retries × 1 s)
#  18)  On failure: restore data from backup, leave new code in place
# =============================================================================
set -euo pipefail

# === Config ====================================================================
INSTALL_DIR="${INSTALL_DIR:-/opt/phonebook}"
SERVICE_USER="${SERVICE_USER:-phonebook}"
NODE_MAJOR="${NODE_MAJOR:-20}"
PORT_API="${PORT_API:-8000}"
PORT_ADMIN="${PORT_ADMIN:-8001}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/phonebook}"
PY="${PY:-}"                          # auto-detected
MIN_DISK_MB="${MIN_DISK_MB:-1500}"
MIN_RAM_MB="${MIN_RAM_MB:-300}"
DNF_TIMEOUT="${DNF_TIMEOUT:-180}"     # seconds to wait for dnf lock

# Where this script lives → project source
SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
REPO_DIR="$(dirname "$SCRIPT_DIR")"

# === Output ====================================================================
c_g=$'\e[1;32m'; c_y=$'\e[1;33m'; c_r=$'\e[1;31m'; c_c=$'\e[1;36m'; c_d=$'\e[0;90m'; c_n=$'\e[0m'
log()   { printf "%s▸%s %s\n"  "$c_c" "$c_n" "$*"; }
ok()    { printf "%s✓%s %s\n"  "$c_g" "$c_n" "$*"; }
warn()  { printf "%s!%s %s\n"  "$c_y" "$c_n" "$*"; }
fail()  { printf "%s✗%s %s\n"  "$c_r" "$c_n" "$*"; exit 1; }
step()  { echo; printf "%s━━━ %s ━━━%s\n" "$c_c" "$*" "$c_n"; }

# === 0. Pre-flight =============================================================
step "Pre-flight"

[ "$(id -u)" -eq 0 ] || fail "Нужны root-права:   sudo bash $0"

# OS detection
EL_MAJOR=""
ID=""; VERSION_ID=""; PRETTY_NAME=""
if [ -r /etc/os-release ]; then
    . /etc/os-release
    EL_MAJOR="${VERSION_ID%%.*}"
    log "OS: ${PRETTY_NAME:-unknown}"
fi
case "$ID:$EL_MAJOR" in
    ol:8*|rhel:8*|centos:8*|rocky:8*|almalinux:8*)
        PY_PKGS=(python39 python39-pip python39-devel)
        PY_DEFAULT=python3.9 ;;
    ol:9*|rhel:9*|centos:9*|rocky:9*|almalinux:9*|*:10*)
        PY_PKGS=(python3 python3-pip python3-devel)
        PY_DEFAULT=python3 ;;
    *)
        warn "Неизвестная версия — пробую стандартные пакеты."
        PY_PKGS=(python3 python3-pip python3-devel)
        PY_DEFAULT=python3 ;;
esac
[ -z "$PY" ] && PY="$PY_DEFAULT"
ok "Python toolchain: ${PY_PKGS[*]} ($PY)"

# Resources
free_disk_mb=$(df -m --output=avail /opt 2>/dev/null | tail -n1 | tr -d ' ')
[ -n "$free_disk_mb" ] || free_disk_mb=$(df -m /opt | tail -n1 | awk '{print $4}')
if [ -n "$free_disk_mb" ] && [ "$free_disk_mb" -lt "$MIN_DISK_MB" ]; then
    fail "Маловато места на /opt: ${free_disk_mb} MB (нужно хотя бы ${MIN_DISK_MB})"
fi
ok "Диск /opt: ${free_disk_mb} MB свободно"

free_ram_mb=$(free -m | awk '/^Mem:/ {print $7}')
if [ -n "$free_ram_mb" ] && [ "$free_ram_mb" -lt "$MIN_RAM_MB" ]; then
    warn "Маловато RAM: ${free_ram_mb} MB доступно (рекомендую ${MIN_RAM_MB})"
fi

# dnf lock
wait_for_dnf() {
    local waited=0
    while pgrep -f 'dnf|yum|packagekitd' >/dev/null 2>&1; do
        if [ "$waited" -ge "$DNF_TIMEOUT" ]; then
            fail "dnf занят другим процессом дольше ${DNF_TIMEOUT}s — попробуйте позже."
        fi
        sleep 2
        waited=$((waited + 2))
    done
}
wait_for_dnf
ok "dnf свободен"

EXISTING=0
[ -f "$INSTALL_DIR/backend/employees.db" ] && EXISTING=1
[ "$EXISTING" -eq 1 ] && log "Обнаружена существующая установка → будет обновлена с бэкапом"

# === Helpers ===================================================================
port_busy()  { ss -Hltn "( sport = :$1 )" 2>/dev/null | grep -q .; }
port_owner() { ss -Hltnp "( sport = :$1 )" 2>/dev/null | head -1; }

free_port() {
    local p="$1" label="$2"
    if ! port_busy "$p"; then return 0; fi
    warn "Порт $p ($label) занят:"
    port_owner "$p" | sed 's/^/    /'
    log "Освобождаю $p..."
    fuser -k -n tcp "$p" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
        sleep 1; port_busy "$p" || { ok "Порт $p свободен."; return 0; }
    done
    warn "Не помог SIGTERM, добиваю SIGKILL..."
    fuser -k -KILL -n tcp "$p" 2>/dev/null || true
    sleep 1
    port_busy "$p" && fail "Порт $p не освободить руками: ss -tlnp '( sport = :$p )'"
    ok "Порт $p свободен."
}

# === 1. System packages ========================================================
step "Системные пакеты"
log "dnf install ..."
dnf install -y --setopt=install_weak_deps=False --allowerasing \
    "${PY_PKGS[@]}" \
    gcc make \
    git curl rsync tar \
    sqlite \
    nginx \
    libffi-devel openssl-devel \
    policycoreutils-python-utils libselinux-utils \
    firewalld \
    iproute psmisc \
    2>&1 | tail -8
ok "Пакеты установлены"

# === 2. Node.js ===============================================================
step "Node.js"
need_node=1
if command -v node >/dev/null 2>&1; then
    cur=$(node -v | sed -E 's/^v([0-9]+).*/\1/')
    if [ "$cur" -ge 18 ]; then
        need_node=0
        ok "Node.js уже стоит: $(node -v)"
    else
        log "Найден старый Node.js $(node -v) — удаляю перед установкой v${NODE_MAJOR}"
    fi
fi
if [ "$need_node" -eq 1 ]; then
    # Disable AppStream nodejs module so NodeSource RPM не конфликтует.
    dnf module reset  nodejs -y 2>/dev/null || true
    dnf module disable nodejs -y 2>/dev/null || true
    dnf remove -y nodejs nodejs-full-i18n nodejs-libs nodejs-docs npm 2>/dev/null || true

    log "Устанавливаю Node.js ${NODE_MAJOR} из NodeSource..."
    curl -fsSL "https://rpm.nodesource.com/setup_${NODE_MAJOR}.x" | bash - 2>&1 | tail -3
    dnf install -y --allowerasing nodejs 2>&1 | tail -3
    ok "Node.js: $(node -v) / npm: $(npm -v)"
fi

# === 3. Service user ===========================================================
step "Системный пользователь"
if id -u "$SERVICE_USER" >/dev/null 2>&1; then
    ok "$SERVICE_USER уже существует"
else
    useradd --system --home-dir "$INSTALL_DIR" --shell /sbin/nologin "$SERVICE_USER"
    ok "Создан $SERVICE_USER"
fi

# === 4. Stop existing services =================================================
step "Остановка старых сервисов"
for svc in \
    phonebook-api.service phonebook-admin.service \
    phonebook-healthcheck.timer phonebook-backup.timer; do
    if systemctl is-active --quiet "$svc"; then
        log "stop $svc"
        systemctl stop "$svc" || warn "не остановился чисто: $svc"
    fi
done
ok "Сервисы остановлены"

# === 5. Free ports =============================================================
step "Освобождение портов"
free_port "$PORT_API"   api
free_port "$PORT_ADMIN" admin

# === 6. Backup =================================================================
PREV_BACKUP=""
if [ "$EXISTING" -eq 1 ]; then
    step "Бэкап существующих данных"
    if [ -x "$SCRIPT_DIR/backup.sh" ]; then
        PREV_BACKUP=$(BACKUP_TRIGGER=install bash "$SCRIPT_DIR/backup.sh" --quiet || true)
    fi
    if [ -n "$PREV_BACKUP" ] && [ -d "$PREV_BACKUP" ]; then
        ok "Бэкап: $PREV_BACKUP"
    else
        warn "Бэкап не создан"
    fi
fi

# === 7. Copy sources ===========================================================
step "Копирование исходников"
mkdir -p "$INSTALL_DIR"
rsync -a --delete \
    --exclude='backend/.venv*/' \
    --exclude='backend/__pycache__/' \
    --exclude='backend/admin/__pycache__/' \
    --exclude='backend/.admin_key' \
    --exclude='backend/.admin_bootstrap.txt' \
    --exclude='backend/employees.db*' \
    --exclude='backend/branding/' \
    --exclude='frontend/node_modules/' \
    --exclude='frontend/build/' \
    --exclude='frontend/.cache/' \
    --exclude='frontend/src_backup_*/' \
    --exclude='.git/' --exclude='.idea/' --exclude='.vscode/' --exclude='venv/' \
    "$REPO_DIR/" "$INSTALL_DIR/"
ok "Код в $INSTALL_DIR"

# === 8. Python venv ============================================================
step "Python зависимости"
if [ ! -x "$INSTALL_DIR/backend/.venv/bin/python" ]; then
    "$PY" -m venv "$INSTALL_DIR/backend/.venv"
fi
"$INSTALL_DIR/backend/.venv/bin/pip" install --upgrade pip wheel setuptools >/dev/null
"$INSTALL_DIR/backend/.venv/bin/pip" install -r "$INSTALL_DIR/backend/requirements.txt" 2>&1 | tail -3
ok "venv готов: $($INSTALL_DIR/backend/.venv/bin/python -V)"

# Sanity-check: импорт всех ключевых модулей
"$INSTALL_DIR/backend/.venv/bin/python" -c "
import sys; sys.path.insert(0, '$INSTALL_DIR/backend')
import main, sync_ad
from admin import app, routes, auth, crypto, settings_store, branding
print('imports OK')
" >/dev/null 2>&1 \
    || fail "Python-импорт сломан. Запустите: $INSTALL_DIR/backend/.venv/bin/python -c 'import main'"
ok "Импорты Python проходят"

# === 9. Frontend build =========================================================
step "Сборка фронтенда"
cd "$INSTALL_DIR/frontend"
if [ -f package-lock.json ]; then
    npm ci --no-audit --no-fund --prefer-offline 2>&1 | tail -3 \
        || npm install --no-audit --no-fund 2>&1 | tail -3
else
    npm install --no-audit --no-fund 2>&1 | tail -3
fi
NODE_OPTIONS=--openssl-legacy-provider \
GENERATE_SOURCEMAP=false \
INLINE_RUNTIME_CHUNK=false \
DISABLE_ESLINT_PLUGIN=true \
    npm run build 2>&1 | tail -10
cd - >/dev/null

[ -f "$INSTALL_DIR/frontend/build/index.html" ] || fail "build/index.html не создан"
ok "Фронтенд собран ($(du -sh "$INSTALL_DIR/frontend/build" | cut -f1))"

# === 10. Permissions ===========================================================
step "Права доступа"
mkdir -p "$INSTALL_DIR/backend/branding/logo" \
         "$INSTALL_DIR/backend/branding/favicon" \
         "$BACKUP_ROOT"
chown -R "$SERVICE_USER:$SERVICE_USER" "$INSTALL_DIR"
chmod 755 "$INSTALL_DIR"                       # nginx нужен traverse
chmod 755 "$INSTALL_DIR/frontend"              # nginx traverses
chmod -R u+rwX,go+rX "$INSTALL_DIR/frontend/build"   # nginx читает SPA
chmod 750 "$INSTALL_DIR/backend"               # код Python — поджать
chmod -R u+rX,go+rX "$INSTALL_DIR/backend/.venv"
chmod 700 "$BACKUP_ROOT"
ok "Владелец: $SERVICE_USER, build/ читается всеми"

# === 11. CLI shim ==============================================================
step "CLI /usr/local/bin/phonebook"
chmod +x "$INSTALL_DIR/deploy/"*.sh "$INSTALL_DIR/deploy/phonebook-cli"
install -m 0755 "$INSTALL_DIR/deploy/phonebook-cli" /usr/local/bin/phonebook
ok "phonebook --help → доступна"

# === 12. systemd units =========================================================
step "systemd units (порты: $PORT_API/$PORT_ADMIN)"
# Template port substitution
sed "s|--port 8000|--port $PORT_API|g" \
    "$INSTALL_DIR/deploy/systemd/phonebook-api.service" \
    > /etc/systemd/system/phonebook-api.service
chmod 0644 /etc/systemd/system/phonebook-api.service

sed "s|--port 8001|--port $PORT_ADMIN|g" \
    "$INSTALL_DIR/deploy/systemd/phonebook-admin.service" \
    > /etc/systemd/system/phonebook-admin.service
chmod 0644 /etc/systemd/system/phonebook-admin.service

install -m 0644 "$INSTALL_DIR/deploy/systemd/phonebook-healthcheck.service"  /etc/systemd/system/
install -m 0644 "$INSTALL_DIR/deploy/systemd/phonebook-healthcheck.timer"    /etc/systemd/system/
install -m 0644 "$INSTALL_DIR/deploy/systemd/phonebook-backup.service"       /etc/systemd/system/
install -m 0644 "$INSTALL_DIR/deploy/systemd/phonebook-backup.timer"         /etc/systemd/system/

# Шаблонизация хардкода в healthcheck/status
sed -i \
    -e "s|127\.0\.0\.1:8000|127.0.0.1:$PORT_API|g" \
    -e "s|127\.0\.0\.1:8001|127.0.0.1:$PORT_ADMIN|g" \
    "$INSTALL_DIR/deploy/healthcheck.sh" \
    "$INSTALL_DIR/deploy/status.sh" 2>/dev/null || true

# Подкручиваем nginx open-files limit, чтобы worker_connections не выдавал warning
mkdir -p /etc/systemd/system/nginx.service.d
cat > /etc/systemd/system/nginx.service.d/limits.conf <<'EOF'
[Service]
LimitNOFILE=65536
EOF

systemctl daemon-reload
ok "Units установлены и подхвачены"

# === 13. nginx =================================================================
step "nginx"
if [ ! -f /etc/nginx/nginx.conf.original ]; then
    cp /etc/nginx/nginx.conf /etc/nginx/nginx.conf.original
fi
install -m 0644 "$INSTALL_DIR/deploy/nginx/nginx.conf" /etc/nginx/nginx.conf

# Подставляем порты в server-блок
sed -e "s|server 127\.0\.0\.1:8000|server 127.0.0.1:$PORT_API|" \
    -e "s|server 127\.0\.0\.1:8001|server 127.0.0.1:$PORT_ADMIN|" \
    "$INSTALL_DIR/deploy/nginx/phonebook.conf" \
    > /etc/nginx/conf.d/phonebook.conf
chmod 0644 /etc/nginx/conf.d/phonebook.conf
rm -f /etc/nginx/conf.d/default.conf

if ! nginx -t 2>&1; then
    fail "nginx config invalid — см. nginx -t выше"
fi
ok "nginx config валиден"

# === 14. SELinux ===============================================================
step "SELinux"
SELINUX_STATE="$(getenforce 2>/dev/null || echo Unknown)"
log "SELinux: $SELINUX_STATE"
if [ "$SELINUX_STATE" != "Disabled" ] && [ "$SELINUX_STATE" != "Unknown" ]; then
    # 1) разрешаем nginx коннектиться к loopback :8000/:8001
    setsebool -P httpd_can_network_connect 1 || warn "setsebool не сработал"

    # 2) метим весь /opt/phonebook как readable for httpd_t
    semanage fcontext -a -t httpd_sys_content_t "$INSTALL_DIR(/.*)?" 2>/dev/null \
        || semanage fcontext -m -t httpd_sys_content_t "$INSTALL_DIR(/.*)?" 2>/dev/null \
        || warn "semanage fcontext: возможно нет policycoreutils-python-utils"

    # 3) применяем метки
    restorecon -R "$INSTALL_DIR" >/dev/null 2>&1 || true

    # 4) проверяем что метка реально применилась
    ctx=$(ls -Zd "$INSTALL_DIR/frontend/build" 2>/dev/null | awk '{print $1}')
    if echo "$ctx" | grep -q "httpd_sys_content_t"; then
        ok "Контекст применён: $ctx"
    else
        warn "Метка не применилась: $ctx (нгникс может не читать)"
    fi
else
    ok "SELinux выключен — настройка не нужна"
fi

# === 15. Firewall ==============================================================
step "Firewalld"
if rpm -q firewalld >/dev/null 2>&1; then
    systemctl enable --now firewalld >/dev/null
    firewall-cmd --permanent --add-service=http  >/dev/null 2>&1 || true
    firewall-cmd --permanent --add-service=https >/dev/null 2>&1 || true
    firewall-cmd --reload >/dev/null
    ok "Порты http/https открыты"
else
    warn "firewalld не установлен — пропускаю"
fi

# === 16. Start services ========================================================
step "Запуск сервисов"
systemctl enable --now phonebook-api.service       >/dev/null
systemctl enable --now phonebook-admin.service     >/dev/null
systemctl enable --now phonebook-healthcheck.timer >/dev/null
systemctl enable --now phonebook-backup.timer      >/dev/null
systemctl reload nginx 2>/dev/null || systemctl restart nginx
systemctl enable nginx >/dev/null 2>&1 || true
ok "Все unit'ы стартовали"

# === 17. Smoke-test ============================================================
step "Smoke-test"

check_url() {
    local url="$1" want="$2"
    local code body
    body=$(curl -fsS --max-time 5 "$url" 2>/dev/null) || return 1
    [ -z "$want" ] && return 0
    echo "$body" | grep -q "$want"
}

smoke_ok() {
    check_url "http://127.0.0.1:$PORT_API/api/health"           '"ok"'         \
      && check_url "http://127.0.0.1:$PORT_ADMIN/admin/api/status"  '"configured"' \
      && check_url "http://127.0.0.1/healthz"                       'ok'          \
      && check_url "http://127.0.0.1/api/health"                    '"ok"'        \
      && check_url "http://127.0.0.1/"                              '<html\|<!doctype\|<!DOCTYPE' \
      && check_url "http://127.0.0.1/admin/"                        '<html\|<!doctype\|<!DOCTYPE' \
      && check_url "http://127.0.0.1/admin/static/admin.css"        '' \
      && check_url "http://127.0.0.1/admin/static/admin.js"         ''
}

attempt=0; healthy=0
while [ "$attempt" -lt 20 ]; do
    if smoke_ok 2>/dev/null; then healthy=1; break; fi
    attempt=$((attempt + 1))
    sleep 1
done

if [ "$healthy" -eq 1 ]; then
    ok "Smoke-test пройден (5/5 проверок)"
else
    warn "Smoke-test провалился через 20 секунд."

    # Подробная диагностика
    echo
    log "=== Что слушает порты ==="
    ss -tlnp '( sport = :80 or sport = :'"$PORT_API"' or sport = :'"$PORT_ADMIN"' )' || true
    echo
    log "=== nginx error.log (10 строк) ==="
    tail -10 /var/log/nginx/error.log 2>/dev/null || true
    echo
    log "=== journalctl phonebook-api (20 строк) ==="
    journalctl -u phonebook-api -n 20 --no-pager 2>/dev/null || true
    echo
    log "=== journalctl phonebook-admin (20 строк) ==="
    journalctl -u phonebook-admin -n 20 --no-pager 2>/dev/null || true
    echo

    # Авто-rollback данных
    if [ "$EXISTING" -eq 1 ] && [ -n "$PREV_BACKUP" ] && [ -d "$PREV_BACKUP" ]; then
        warn "Восстанавливаю данные из $PREV_BACKUP..."
        systemctl stop phonebook-api phonebook-admin 2>/dev/null || true
        [ -f "$PREV_BACKUP/employees.db" ] && cp -p "$PREV_BACKUP/employees.db" "$INSTALL_DIR/backend/"
        [ -f "$PREV_BACKUP/.admin_key" ]    && cp -p "$PREV_BACKUP/.admin_key"    "$INSTALL_DIR/backend/"
        [ -d "$PREV_BACKUP/branding" ] && { rm -rf "$INSTALL_DIR/backend/branding"; cp -a "$PREV_BACKUP/branding" "$INSTALL_DIR/backend/branding"; }
        chown -R "$SERVICE_USER:$SERVICE_USER" "$INSTALL_DIR/backend"
        chmod 600 "$INSTALL_DIR/backend/.admin_key" 2>/dev/null || true
        systemctl start phonebook-api phonebook-admin
        sleep 3
        if smoke_ok 2>/dev/null; then
            warn "Данные восстановлены, сервис снова отвечает."
            warn "Новый код установлен в $INSTALL_DIR, но НЕ работает на нём."
            fail "Разберитесь в чём проблема нового кода и перезапустите install.sh."
        else
            fail "Не помогло даже восстановление. journalctl -fu phonebook-api -u phonebook-admin"
        fi
    else
        fail "Установка провалилась. Логи выше."
    fi
fi

# === 18. Summary ===============================================================
IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
[ -n "${IP:-}" ] || IP="$(ip route get 1 2>/dev/null | awk '{print $7; exit}')"
[ -n "${IP:-}" ] || IP="<server-ip>"

VER="$(cat "$INSTALL_DIR/VERSION" 2>/dev/null || echo '')"
echo
echo "════════════════════════════════════════════════════════════════════"
printf "  %sApexBank Directory установлен и работает%s%s\n" "$c_g" "${VER:+ (v$VER)}" "$c_n"
echo "════════════════════════════════════════════════════════════════════"
echo
echo "  Frontend:   http://${IP}/"
echo "  Admin:      http://${IP}/admin/   (первый вход → экран настройки: задайте логин/пароль)"
echo "  API:        http://${IP}/api/employees/"
echo
echo "  Порты:      api → :$PORT_API, admin → :$PORT_ADMIN, nginx → :80"
echo
echo "  Управление: phonebook status / --watch"
echo "              phonebook logs [api|admin|nginx|health|all]"
echo "              phonebook restart / sync / backup / restore / health"
echo "              phonebook update --source <dir>   # обновление со снапшотом"
echo "              phonebook rollback                # полный откат обновления"
echo
echo "  Авто:       healthcheck каждые 5 мин, backup ежедневно в 03:30"
echo "  Логи:       journalctl -fu phonebook-api -u phonebook-admin"
echo "  Бэкапы:     $BACKUP_ROOT/"
echo
echo "  ${c_y}!${c_n}  Бэкапьте $INSTALL_DIR/backend/.admin_key вместе с employees.db —"
echo "     без него зашифрованный пароль AD из SQLite не достать."
echo
