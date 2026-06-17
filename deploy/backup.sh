#!/usr/bin/env bash
# Бэкап данных справочника. Может вызываться вручную, из cron, или из install.sh.
#
#   sudo bash deploy/backup.sh                # обычный бэкап + ротация
#   sudo bash deploy/backup.sh --quiet        # без вывода
#
# Что бэкапим:
#   • employees.db        — синхронизация AD, админы, сессии, журнал
#   • .admin_key          — Fernet master key (без него БД бесполезна)
#   • branding/           — загруженные логотипы и favicon
#
# Куда:
#   /var/backups/phonebook/<YYYY-MM-DD_HHMMSS>/
#   symlink:  /var/backups/phonebook/latest -> <последний>
#
# Ротация: оставляем последние MAX_BACKUPS (по умолчанию 14).

set -euo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/phonebook}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/phonebook}"
MAX_BACKUPS="${MAX_BACKUPS:-14}"
QUIET=0
[ "${1:-}" = "--quiet" ] && QUIET=1

say() { [ "$QUIET" -eq 1 ] || printf "▸ %s\n" "$*"; }

[ "$(id -u)" -eq 0 ] || { echo "Запустите как root."; exit 1; }
[ -d "$INSTALL_DIR/backend" ] || { echo "Не вижу $INSTALL_DIR/backend"; exit 1; }

TS="$(date +%Y-%m-%d_%H%M%S)"
DIR="$BACKUP_ROOT/$TS"
mkdir -p "$DIR"
chmod 700 "$BACKUP_ROOT"

say "Бэкап → $DIR"

# 1) Атомарный снимок SQLite через .backup — выдерживает запись параллельно с сервисом
if [ -f "$INSTALL_DIR/backend/employees.db" ]; then
    sqlite3 "$INSTALL_DIR/backend/employees.db" ".backup '$DIR/employees.db'"
    SIZE=$(stat -c%s "$DIR/employees.db" 2>/dev/null || stat -f%z "$DIR/employees.db")
    say "  employees.db    $((SIZE / 1024)) KB"
fi

# 2) Мастер-ключ (без него прод-БД нечитаема)
if [ -f "$INSTALL_DIR/backend/.admin_key" ]; then
    cp -p "$INSTALL_DIR/backend/.admin_key" "$DIR/.admin_key"
    say "  .admin_key      $(stat -c%s "$DIR/.admin_key" 2>/dev/null || stat -f%z "$DIR/.admin_key") bytes"
fi

# 3) Брендинг (логотип, favicon)
if [ -d "$INSTALL_DIR/backend/branding" ]; then
    cp -a "$INSTALL_DIR/backend/branding" "$DIR/branding"
    say "  branding/       $(du -sh "$DIR/branding" | cut -f1)"
fi

# 4) Метаданные (для status.sh и понимания, что внутри)
PYBIN="$INSTALL_DIR/backend/.venv/bin/python"
GIT_REV="(не git)"
if [ -d "$INSTALL_DIR/.git" ]; then
    GIT_REV=$(cd "$INSTALL_DIR" && git rev-parse --short HEAD 2>/dev/null || echo "(не git)")
fi
cat > "$DIR/meta.txt" <<EOF
timestamp:   $TS
hostname:    $(hostname)
install_dir: $INSTALL_DIR
git_rev:     $GIT_REV
python:      $($PYBIN -V 2>&1 || echo "—")
trigger:     ${BACKUP_TRIGGER:-manual}
EOF

# 5) Защищаем ключ от чужих глаз
chmod -R go-rwx "$DIR"

# 6) Обновляем symlink "latest"
ln -snf "$DIR" "$BACKUP_ROOT/latest"

# 7) Ротация — удаляем самые старые сверх лимита
count=$(find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d | wc -l)
if [ "$count" -gt "$MAX_BACKUPS" ]; then
    remove=$((count - MAX_BACKUPS))
    say "Ротация: удаляю $remove старых бэкапов (лимит $MAX_BACKUPS)"
    find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' \
        | sort -n | head -n "$remove" | awk '{$1=""; sub(/^ /, ""); print}' \
        | while read -r d; do rm -rf -- "$d"; say "  - $d"; done
fi

echo "$DIR"
