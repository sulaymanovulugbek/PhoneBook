#!/usr/bin/env bash
# =============================================================================
# ApexBank Directory — безопасное обновление с ПОЛНЫМ снапшотом и откатом.
#
# Онлайн (репозиторий публичный — БЕЗ авторизации; скрипт сам тянет код):
#   curl -fsSL https://raw.githubusercontent.com/sulaymanovulugbek/PhoneBook/main/deploy/update.sh \
#     | sudo bash -s -- --release latest
#   sudo bash deploy/update.sh --release v1.1.0  # tarball релиза/тега/ветки
#   sudo bash deploy/update.sh --git latest      # git clone (public) и обновить
#
# Офлайн / локально:
#   sudo bash deploy/update.sh                  # обновить из ЭТОГО каталога
#   sudo bash deploy/update.sh --source /path   # обновить из распакованного tar.gz
#   sudo bash deploy/update.sh --ref v1.1.0     # git fetch+checkout в репозитории, затем обновить
#   sudo bash deploy/update.sh --rollback       # откат к последнему снапшоту (код + данные)
#   sudo bash deploy/update.sh --rollback <dir> # откат к конкретному снапшоту
#   sudo bash deploy/update.sh --list           # список снапшотов
#
# Отличие от install.sh:
#   install.sh при сбое откатывает ТОЛЬКО данные (новый код остаётся).
#   update.sh снимает ПОЛНЫЙ снапшот (код + venv + build + данные + unit'ы +
#   nginx) ДО обновления и при любом сбое возвращает систему целиком.
#
# Процесс обновления:
#   1) Полный снапшот текущей установки → $BACKUP_ROOT/updates/<ts>/
#   2) Запуск install.sh из НОВОГО источника (bootstrap установщика)
#   3) Проверка здоровья; при сбое — полный откат и рестарт
# =============================================================================
set -euo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/phonebook}"
SERVICE_USER="${SERVICE_USER:-phonebook}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/phonebook}"
PORT_API="${PORT_API:-8000}"
PORT_ADMIN="${PORT_ADMIN:-8001}"
SNAP_ROOT="$BACKUP_ROOT/updates"
MAX_SNAPSHOTS="${MAX_SNAPSHOTS:-5}"
REPO="${PHONEBOOK_REPO:-sulaymanovulugbek/PhoneBook}"

# Resolve our own location — but tolerate being piped in (curl | bash), where
# there is no script file on disk. In that case --release must be used.
SCRIPT_SELF="${BASH_SOURCE[0]:-$0}"
if [ -f "$SCRIPT_SELF" ]; then
    SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "$SCRIPT_SELF")")" && pwd)"
    REPO_DIR="$(dirname "$SCRIPT_DIR")"
else
    SCRIPT_DIR=""; REPO_DIR=""
fi

# Temp dirs cleaned on exit (downloaded release archives).
TMP_DIRS=()
cleanup() { local d; for d in "${TMP_DIRS[@]:-}"; do [ -n "$d" ] && rm -rf -- "$d" 2>/dev/null || true; done; }
trap cleanup EXIT

c_g=$'\e[1;32m'; c_y=$'\e[1;33m'; c_r=$'\e[1;31m'; c_c=$'\e[1;36m'; c_n=$'\e[0m'
log()  { printf "%s▸%s %s\n" "$c_c" "$c_n" "$*"; }
ok()   { printf "%s✓%s %s\n" "$c_g" "$c_n" "$*"; }
warn() { printf "%s!%s %s\n" "$c_y" "$c_n" "$*"; }
fail() { printf "%s✗%s %s\n" "$c_r" "$c_n" "$*"; exit 1; }
step() { echo; printf "%s━━━ %s ━━━%s\n" "$c_c" "$*" "$c_n"; }

print_help() {
    cat <<'EOF'
ApexBank Directory — безопасное обновление с полным снапшотом и откатом.

Онлайн (публично, без авторизации — скрипт сам тянет код с GitHub):
  curl -fsSL https://raw.githubusercontent.com/sulaymanovulugbek/PhoneBook/main/deploy/update.sh \
    | sudo bash -s -- --release latest
  sudo bash update.sh --release v1.1.0     # tarball релиза/тега/ветки
  sudo bash update.sh --git latest         # git clone (public) и обновить
  sudo bash update.sh --git v1.1.0         # git clone конкретного тега/ветки

Локально:
  sudo bash deploy/update.sh               # обновить из этого каталога
  sudo bash deploy/update.sh --source DIR  # из распакованного tar.gz
  sudo bash deploy/update.sh --ref REF     # git checkout REF в репозитории установки

Откат / служебное:
  sudo bash deploy/update.sh --rollback [snap]   # полный откат (код + данные)
  sudo bash deploy/update.sh --list              # список снапшотов

Опции: --repo OWNER/NAME  (по умолчанию sulaymanovulugbek/PhoneBook)
EOF
}

# --- arg parsing --------------------------------------------------------------
MODE="update"
SOURCE=""
REF=""
RELEASE=""
GIT_REF=""
SNAP_ARG=""
while [ $# -gt 0 ]; do
    case "$1" in
        --source)  SOURCE="${2:-}"; shift 2 ;;
        --ref)     REF="${2:-}"; shift 2 ;;
        --release) RELEASE="${2:-latest}"; shift 2 ;;
        --git)     if [ $# -gt 1 ] && [ "${2:0:2}" != "--" ]; then GIT_REF="$2"; shift 2; else GIT_REF="latest"; shift; fi ;;
        --repo)    REPO="${2:-}"; shift 2 ;;
        --rollback) MODE="rollback"; shift; if [ $# -gt 0 ] && [ "${1:0:2}" != "--" ]; then SNAP_ARG="$1"; shift; fi ;;
        --list)    MODE="list"; shift ;;
        -h|--help) print_help; exit 0 ;;
        *) fail "Неизвестный аргумент: $1 (см. --help)" ;;
    esac
done

# root needed for everything that touches the install (list is read-only-ish)
if [ "$MODE" != "list" ] && [ "$(id -u)" -ne 0 ]; then
    fail "Нужны root-права:   sudo bash $0"
fi

# --- health check -------------------------------------------------------------
verify_health() {
    local ok_api=0 ok_admin=0 ok_nginx=0
    curl -fsS --max-time 5 "http://127.0.0.1:$PORT_API/api/health"        >/dev/null 2>&1 && ok_api=1
    curl -fsS --max-time 5 "http://127.0.0.1:$PORT_ADMIN/admin/api/status" >/dev/null 2>&1 && ok_admin=1
    curl -fsS --max-time 5 "http://127.0.0.1/healthz"                     >/dev/null 2>&1 && ok_nginx=1
    [ "$ok_api" -eq 1 ] && [ "$ok_admin" -eq 1 ] && [ "$ok_nginx" -eq 1 ]
}

# --- resolve the latest published release tag (public API, no auth) -----------
resolve_latest_tag() {
    local t
    t="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null \
         | grep -m1 '"tag_name"' | sed -E 's/.*"tag_name" *: *"([^"]+)".*/\1/')"
    [ -n "$t" ] || fail "не удалось определить latest release (API rate-limit? укажите тег явно)"
    echo "$t"
}

# --- download a release/tag/branch TARBALL from GitHub (public, no auth) -------
# Echoes the extracted source dir. Uses only curl + tar.
download_release() {
    local ref="$1" tmp url d
    command -v curl >/dev/null 2>&1 || fail "нужен curl для --release"
    command -v tar  >/dev/null 2>&1 || fail "нужен tar для --release"
    [ "$ref" = "latest" ] && { log "Определяю последний релиз $REPO…" >&2; ref="$(resolve_latest_tag)"; log "Последний релиз: $ref" >&2; }
    tmp="$(mktemp -d)"; TMP_DIRS+=("$tmp")
    for url in \
        "https://github.com/$REPO/archive/refs/tags/$ref.tar.gz" \
        "https://github.com/$REPO/archive/refs/heads/$ref.tar.gz"; do
        log "Скачиваю $url" >&2
        if curl -fsSL "$url" -o "$tmp/src.tgz" 2>/dev/null; then
            tar xzf "$tmp/src.tgz" -C "$tmp" 2>/dev/null || fail "не удалось распаковать архив"
            d="$(find "$tmp" -mindepth 1 -maxdepth 1 -type d | head -1)"
            if [ -n "$d" ] && [ -f "$d/deploy/install.sh" ]; then
                echo "$d"; return 0
            fi
        fi
    done
    fail "не удалось скачать релиз '$ref' из $REPO (проверьте тег/ветку и доступ в интернет)"
}

# --- CLONE the repo from GitHub via git (public, no auth) ---------------------
# Shallow-clones the given tag/branch (default: latest release) into a temp dir.
download_via_git() {
    local ref="$1" tmp url
    command -v git >/dev/null 2>&1 || fail "нужен git для --git"
    [ "$ref" = "latest" ] && { log "Определяю последний релиз $REPO…" >&2; ref="$(resolve_latest_tag)"; log "Последний релиз: $ref" >&2; }
    tmp="$(mktemp -d)"; TMP_DIRS+=("$tmp")
    url="https://github.com/$REPO.git"
    log "git clone --depth 1 --branch $ref $url" >&2
    if ! git clone --depth 1 --branch "$ref" "$url" "$tmp/src" >/dev/null 2>&1; then
        log "Тег/ветку '$ref' не нашёл — клонирую ветку по умолчанию" >&2
        git clone --depth 1 "$url" "$tmp/src" >/dev/null 2>&1 || fail "git clone не удался: $url"
    fi
    [ -f "$tmp/src/deploy/install.sh" ] || fail "в клоне нет deploy/install.sh"
    echo "$tmp/src"
}

# --- full snapshot ------------------------------------------------------------
# Snapshot layout:
#   <snap>/tree/        — весь $INSTALL_DIR (код+venv+build), без БД/ключа/node_modules
#   <snap>/data/        — employees.db (атомарно), .admin_key, branding/
#   <snap>/system/      — phonebook-*.service|timer, nginx phonebook.conf, nginx.conf
#   <snap>/manifest.txt — версия, git rev, ports, метка времени
take_snapshot() {
    local ts snap
    ts="$(date +%Y-%m-%d_%H%M%S)"
    snap="$SNAP_ROOT/$ts"
    mkdir -p "$snap/tree" "$snap/data" "$snap/system"
    chmod 700 "$BACKUP_ROOT" "$SNAP_ROOT" "$snap" 2>/dev/null || true

    # 1) code tree (runnable: keeps .venv and frontend/build; drops heavy/regenerable & live data)
    rsync -a --delete \
        --exclude 'backend/employees.db*' \
        --exclude 'backend/.admin_key' \
        --exclude 'frontend/node_modules/' \
        "$INSTALL_DIR/" "$snap/tree/" 2>/dev/null

    # 2) data — atomic sqlite copy + key + branding
    if [ -f "$INSTALL_DIR/backend/employees.db" ]; then
        sqlite3 "$INSTALL_DIR/backend/employees.db" ".backup '$snap/data/employees.db'" 2>/dev/null \
            || cp -p "$INSTALL_DIR/backend/employees.db" "$snap/data/employees.db"
    fi
    [ -f "$INSTALL_DIR/backend/.admin_key" ] && cp -p "$INSTALL_DIR/backend/.admin_key" "$snap/data/.admin_key"
    [ -d "$INSTALL_DIR/backend/branding" ]   && cp -a "$INSTALL_DIR/backend/branding" "$snap/data/branding"

    # 3) system units + nginx (install.sh templates ports into these)
    for u in phonebook-api.service phonebook-admin.service \
             phonebook-healthcheck.service phonebook-healthcheck.timer \
             phonebook-backup.service phonebook-backup.timer; do
        [ -f "/etc/systemd/system/$u" ] && cp -p "/etc/systemd/system/$u" "$snap/system/"
    done
    [ -f /etc/nginx/conf.d/phonebook.conf ] && cp -p /etc/nginx/conf.d/phonebook.conf "$snap/system/"
    [ -f /etc/nginx/nginx.conf ]            && cp -p /etc/nginx/nginx.conf "$snap/system/nginx.conf"

    # 4) manifest
    local git_rev="(no git)" ver="(unknown)"
    [ -f "$INSTALL_DIR/VERSION" ] && ver="$(cat "$INSTALL_DIR/VERSION")"
    [ -d "$INSTALL_DIR/.git" ] && git_rev="$(cd "$INSTALL_DIR" && git rev-parse --short HEAD 2>/dev/null || echo '(no git)')"
    cat > "$snap/manifest.txt" <<EOF
timestamp:   $ts
version:     $ver
git_rev:     $git_rev
install_dir: $INSTALL_DIR
ports:       api=$PORT_API admin=$PORT_ADMIN
hostname:    $(hostname)
EOF
    chmod -R go-rwx "$snap" 2>/dev/null || true

    # 5) rotate
    local count remove
    count=$(find "$SNAP_ROOT" -mindepth 1 -maxdepth 1 -type d | wc -l)
    if [ "$count" -gt "$MAX_SNAPSHOTS" ]; then
        remove=$((count - MAX_SNAPSHOTS))
        find "$SNAP_ROOT" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' \
            | sort -n | head -n "$remove" | awk '{$1=""; sub(/^ /,""); print}' \
            | while read -r d; do rm -rf -- "$d"; done
    fi
    echo "$snap"
}

# --- restore from snapshot (full: code + data + system) -----------------------
restore_snapshot() {
    local snap="$1"
    [ -d "$snap/tree" ] || fail "Снапшот повреждён (нет tree/): $snap"

    log "Останавливаю сервисы…"
    systemctl stop phonebook-api.service phonebook-admin.service 2>/dev/null || true

    log "Восстанавливаю код из $snap/tree …"
    # --delete, но НЕ трогаем живые БД/ключ (их вернём из data/ следующим шагом)
    rsync -a --delete \
        --exclude 'backend/employees.db*' \
        --exclude 'backend/.admin_key' \
        --exclude 'frontend/node_modules/' \
        "$snap/tree/" "$INSTALL_DIR/" 2>/dev/null

    log "Восстанавливаю данные…"
    [ -f "$snap/data/employees.db" ] && cp -p "$snap/data/employees.db" "$INSTALL_DIR/backend/employees.db"
    [ -f "$snap/data/.admin_key" ]   && cp -p "$snap/data/.admin_key"   "$INSTALL_DIR/backend/.admin_key"
    if [ -d "$snap/data/branding" ]; then
        rm -rf "$INSTALL_DIR/backend/branding"; cp -a "$snap/data/branding" "$INSTALL_DIR/backend/branding"
    fi

    log "Восстанавливаю systemd unit'ы и nginx…"
    for f in "$snap"/system/phonebook-*.service "$snap"/system/phonebook-*.timer; do
        [ -f "$f" ] && install -m 0644 "$f" /etc/systemd/system/
    done
    [ -f "$snap/system/phonebook.conf" ] && install -m 0644 "$snap/system/phonebook.conf" /etc/nginx/conf.d/phonebook.conf
    [ -f "$snap/system/nginx.conf" ]     && install -m 0644 "$snap/system/nginx.conf" /etc/nginx/nginx.conf
    systemctl daemon-reload

    chown -R "$SERVICE_USER:$SERVICE_USER" "$INSTALL_DIR" 2>/dev/null || true
    chmod 600 "$INSTALL_DIR/backend/.admin_key" 2>/dev/null || true

    log "Запускаю сервисы…"
    systemctl start phonebook-api.service phonebook-admin.service
    nginx -t >/dev/null 2>&1 && (systemctl reload nginx || systemctl restart nginx) || warn "nginx -t не прошёл — проверьте конфиг"

    for _ in $(seq 1 15); do verify_health && break; sleep 1; done
    if verify_health; then
        ok "Откат выполнен, сервис отвечает."
        return 0
    fi
    fail "Откат выполнен, но health не отвечает. journalctl -fu phonebook-api -u phonebook-admin"
}

latest_snapshot() {
    find "$SNAP_ROOT" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort | tail -1
}

# =============================================================================
# Modes
# =============================================================================
case "$MODE" in
  list)
    [ -d "$SNAP_ROOT" ] || { echo "Снапшотов нет ($SNAP_ROOT)"; exit 0; }
    printf "%-22s %-10s %-12s %s\n" "SNAPSHOT" "VERSION" "GIT" "WHEN"
    for d in $(find "$SNAP_ROOT" -mindepth 1 -maxdepth 1 -type d | sort); do
        v=$(grep -m1 '^version:'  "$d/manifest.txt" 2>/dev/null | awk '{print $2}')
        g=$(grep -m1 '^git_rev:'  "$d/manifest.txt" 2>/dev/null | awk '{print $2}')
        printf "%-22s %-10s %-12s %s\n" "$(basename "$d")" "${v:-?}" "${g:-?}" "$(basename "$d")"
    done
    exit 0
    ;;

  rollback)
    step "Откат"
    SNAP="${SNAP_ARG:-$(latest_snapshot)}"
    [ -n "$SNAP" ] || fail "Нет снапшотов для отката ($SNAP_ROOT). Сначала обновитесь через update.sh."
    [ -d "$SNAP" ] || SNAP="$SNAP_ROOT/$SNAP"
    [ -d "$SNAP" ] || fail "Снапшот не найден: $SNAP"
    log "Снапшот: $SNAP"
    cat "$SNAP/manifest.txt" 2>/dev/null | sed 's/^/    /' || true
    if [ -t 0 ] && [ -z "${ASSUME_YES:-}" ]; then
        read -r -p "Откатить установку к этому снапшоту? [y/N] " a
        [ "$a" = "y" ] || [ "$a" = "Y" ] || { echo "Отменено."; exit 0; }
    fi
    restore_snapshot "$SNAP"
    exit 0
    ;;

  update)
    [ -d "$INSTALL_DIR/backend" ] || fail "Установка не найдена в $INSTALL_DIR — сначала install.sh."

    # Determine the new source (priority: --release > --git > --ref > --source > this checkout)
    NEW_SRC=""
    if [ -n "$RELEASE" ]; then
        step "Загрузка релиза $RELEASE из $REPO"
        NEW_SRC="$(download_release "$RELEASE")"
        ok "Скачано и распаковано: $NEW_SRC"
    elif [ -n "$GIT_REF" ]; then
        step "git clone $REPO @ $GIT_REF"
        NEW_SRC="$(download_via_git "$GIT_REF")"
        ok "Склонировано: $NEW_SRC"
    elif [ -n "$REF" ]; then
        [ -n "$REPO_DIR" ] && [ -d "$REPO_DIR/.git" ] || fail "--ref требует git-репозиторий (или используйте --release)"
        step "git fetch + checkout $REF"
        git -C "$REPO_DIR" fetch --all --tags --prune 2>&1 | tail -3
        git -C "$REPO_DIR" checkout "$REF" 2>&1 | tail -3 || fail "Не удалось checkout $REF"
        git -C "$REPO_DIR" pull --ff-only 2>/dev/null || true
        NEW_SRC="$REPO_DIR"
    elif [ -n "$SOURCE" ]; then
        NEW_SRC="$SOURCE"
    elif [ -n "$REPO_DIR" ] && [ -f "$REPO_DIR/deploy/install.sh" ]; then
        NEW_SRC="$REPO_DIR"
    else
        fail "Не указан источник обновления. Используйте: --release latest | --release <tag> | --source <dir> | --ref <ref>"
    fi
    [ -f "$NEW_SRC/deploy/install.sh" ] || fail "В источнике нет deploy/install.sh: $NEW_SRC"

    NEW_VER="(unknown)"; [ -f "$NEW_SRC/VERSION" ] && NEW_VER="$(cat "$NEW_SRC/VERSION")"
    CUR_VER="(unknown)"; [ -f "$INSTALL_DIR/VERSION" ] && CUR_VER="$(cat "$INSTALL_DIR/VERSION")"

    step "Полный снапшот перед обновлением"
    log "Текущая версия: $CUR_VER → новая: $NEW_VER"
    SNAP="$(take_snapshot)"
    ok "Снапшот: $SNAP"

    step "Обновление через установщик ($NEW_SRC/deploy/install.sh)"
    if INSTALL_DIR="$INSTALL_DIR" SERVICE_USER="$SERVICE_USER" BACKUP_ROOT="$BACKUP_ROOT" \
       PORT_API="$PORT_API" PORT_ADMIN="$PORT_ADMIN" \
       bash "$NEW_SRC/deploy/install.sh"; then
        ok "Установщик отработал"
    else
        warn "Установщик завершился с ошибкой — выполняю ПОЛНЫЙ откат."
        restore_snapshot "$SNAP"
        fail "Обновление отменено, восстановлена версия $CUR_VER (снапшот $SNAP)."
    fi

    step "Проверка здоровья после обновления"
    healthy=0
    for _ in $(seq 1 20); do verify_health && { healthy=1; break; }; sleep 1; done
    if [ "$healthy" -eq 1 ]; then
        ok "Здоровье в норме."
    else
        warn "После обновления сервис не отвечает — выполняю ПОЛНЫЙ откат."
        restore_snapshot "$SNAP"
        fail "Откат к версии $CUR_VER завершён (снапшот $SNAP)."
    fi

    echo
    echo "════════════════════════════════════════════════════════════"
    printf "  %sОбновление успешно: %s → %s%s\n" "$c_g" "$CUR_VER" "$NEW_VER" "$c_n"
    echo "════════════════════════════════════════════════════════════"
    echo "  Снапшот для отката:  $SNAP"
    echo "  Откат при проблеме:  sudo phonebook rollback"
    echo "                       sudo bash $INSTALL_DIR/deploy/update.sh --rollback"
    echo
    ;;
esac
