#!/usr/bin/env bash
# Полная очистка установки. По умолчанию сохраняет employees.db + .admin_key
# в /root/phonebook-backup-<timestamp>/, чтобы можно было восстановить.
#
#   sudo bash deploy/uninstall.sh           # backup + remove
#   sudo bash deploy/uninstall.sh --purge   # снести вообще всё, без бэкапа
set -euo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/phonebook}"
SERVICE_USER="${SERVICE_USER:-phonebook}"
PURGE=0
[ "${1:-}" = "--purge" ] && PURGE=1

[ "$(id -u)" -eq 0 ] || { echo "Запустите как root."; exit 1; }

echo "▸ Остановка сервисов и таймеров..."
for u in \
    phonebook-backup.timer phonebook-backup.service \
    phonebook-healthcheck.timer phonebook-healthcheck.service \
    phonebook-api.service phonebook-admin.service; do
    systemctl disable --now "$u" 2>/dev/null || true
done

echo "▸ Удаление systemd unit-файлов..."
rm -f /etc/systemd/system/phonebook-api.service \
      /etc/systemd/system/phonebook-admin.service \
      /etc/systemd/system/phonebook-healthcheck.{service,timer} \
      /etc/systemd/system/phonebook-backup.{service,timer}
systemctl daemon-reload

echo "▸ nginx — снимаю наш конфиг..."
rm -f /etc/nginx/conf.d/phonebook.conf
if [ -f /etc/nginx/nginx.conf.original ]; then
    cp /etc/nginx/nginx.conf.original /etc/nginx/nginx.conf
fi
nginx -t && systemctl reload nginx || true

if [ "$PURGE" -eq 0 ] && [ -d "$INSTALL_DIR/backend" ]; then
    TS="$(date +%Y%m%d-%H%M%S)"
    BACKUP="/root/phonebook-backup-$TS"
    echo "▸ Бэкап критичных данных в $BACKUP..."
    mkdir -p "$BACKUP"
    [ -f "$INSTALL_DIR/backend/employees.db" ] && cp -a "$INSTALL_DIR/backend/employees.db" "$BACKUP/"
    [ -f "$INSTALL_DIR/backend/.admin_key"    ] && cp -a "$INSTALL_DIR/backend/.admin_key"    "$BACKUP/"
    [ -d "$INSTALL_DIR/backend/branding"      ] && cp -a "$INSTALL_DIR/backend/branding"      "$BACKUP/"
    chmod -R go-rwx "$BACKUP"
    echo "  → $BACKUP"
fi

echo "▸ Удаление $INSTALL_DIR..."
rm -rf "$INSTALL_DIR"
rm -f /usr/local/bin/phonebook

if [ "$PURGE" -eq 1 ]; then
    echo "▸ --purge: удаляю /var/backups/phonebook..."
    rm -rf /var/backups/phonebook
fi

if id -u "$SERVICE_USER" >/dev/null 2>&1; then
    echo "▸ Удаление пользователя $SERVICE_USER..."
    userdel "$SERVICE_USER" 2>/dev/null || true
fi

echo "✓ Готово."
