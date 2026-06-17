#!/usr/bin/env bash
# Восстановление БД, мастер-ключа и брендинга из бэкапа.
#
#   sudo bash deploy/restore.sh                  # последний бэкап (latest)
#   sudo bash deploy/restore.sh /var/backups/phonebook/2026-05-25_120000
#
# Сценарии:
#   • после неудачного обновления;
#   • перенос на новый сервер (вместе с .admin_key!);
#   • откат к состоянию до случайных правок.

set -euo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/phonebook}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/phonebook}"

[ "$(id -u)" -eq 0 ] || { echo "Запустите как root."; exit 1; }

SRC="${1:-$BACKUP_ROOT/latest}"
if [ ! -d "$SRC" ] && [ -L "$SRC" ]; then SRC="$(readlink -f "$SRC")"; fi
[ -d "$SRC" ] || { echo "Бэкап не найден: $SRC"; exit 1; }

[ -f "$SRC/employees.db" ] || { echo "Нет $SRC/employees.db"; exit 1; }

echo "▸ Восстановление из: $SRC"
echo "▸ Цель:              $INSTALL_DIR/backend"
echo

if [ -t 0 ] && [ -z "${ASSUME_YES:-}" ]; then
    read -r -p "Перезапишет текущую БД и брендинг. Продолжить? [y/N] " ans
    [ "$ans" = "y" ] || [ "$ans" = "Y" ] || { echo "Отменено."; exit 0; }
fi

echo "▸ Останавливаю сервисы..."
systemctl stop phonebook-api.service phonebook-admin.service 2>/dev/null || true

# Защитная копия текущего состояния перед перезаписью
SAFETY="$BACKUP_ROOT/_pre-restore-$(date +%Y-%m-%d_%H%M%S)"
mkdir -p "$SAFETY"
chmod 700 "$SAFETY"
[ -f "$INSTALL_DIR/backend/employees.db" ] && cp -p "$INSTALL_DIR/backend/employees.db" "$SAFETY/"
[ -f "$INSTALL_DIR/backend/.admin_key"    ] && cp -p "$INSTALL_DIR/backend/.admin_key"    "$SAFETY/"
[ -d "$INSTALL_DIR/backend/branding"      ] && cp -a "$INSTALL_DIR/backend/branding"      "$SAFETY/"
echo "▸ Текущее состояние сохранено: $SAFETY"

echo "▸ Восстанавливаю..."
cp -p "$SRC/employees.db" "$INSTALL_DIR/backend/employees.db"
[ -f "$SRC/.admin_key"    ] && cp -p "$SRC/.admin_key"    "$INSTALL_DIR/backend/.admin_key"
[ -d "$SRC/branding"      ] && { rm -rf "$INSTALL_DIR/backend/branding"; cp -a "$SRC/branding" "$INSTALL_DIR/backend/branding"; }

chown -R phonebook:phonebook "$INSTALL_DIR/backend/employees.db" "$INSTALL_DIR/backend/.admin_key" "$INSTALL_DIR/backend/branding" 2>/dev/null || true
chmod 600 "$INSTALL_DIR/backend/.admin_key" 2>/dev/null || true

echo "▸ Запускаю сервисы..."
systemctl start phonebook-api.service phonebook-admin.service

sleep 3
if curl -fsS --max-time 5 http://127.0.0.1:8000/api/health >/dev/null \
   && curl -fsS --max-time 5 http://127.0.0.1:8001/admin/api/status >/dev/null; then
    echo "✓ Восстановлено и работает."
else
    echo "! Сервисы стартовали, но health-check не отвечает. journalctl -fu phonebook-api -u phonebook-admin"
    exit 2
fi
