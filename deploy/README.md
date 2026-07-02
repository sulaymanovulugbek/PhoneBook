# Деплой на OEL 8

Один скрипт ставит и поднимает всё.

## Архитектура

```
                ┌──────────────────────────────────────────┐
                │  nginx :80 (reverse-proxy + static SPA)  │
                └──────────────────────────────────────────┘
                          │                    │
              /api/* ─────┘            /admin/*┘
                          ▼                    ▼
              ┌────────────────────┐   ┌────────────────────┐
              │ phonebook-api      │   │ phonebook-admin    │
              │ uvicorn :8000 loop │   │ uvicorn :8001 loop │
              └────────────────────┘   └────────────────────┘
                          ▲                    ▲
                          └──── SQLite ────────┘
                                  │
                /opt/phonebook/backend/employees.db
                /opt/phonebook/backend/.admin_key  ← Fernet, шифрует AD-пароль

Автоматика (systemd timers)
    phonebook-healthcheck.timer  каждые 5 мин   → /api/health, /admin/api/status, /healthz, db, disk, sync age
    phonebook-backup.timer       каждый день 03:30   → /var/backups/phonebook/<ts>/

Под капотом
    /opt/phonebook/                  — корень установки
    ├── backend/
    │   ├── .venv/                   — Python 3.9
    │   ├── employees.db             — данные
    │   ├── .admin_key               — Fernet key (chmod 600)
    │   └── branding/                — логотип, favicon
    ├── frontend/build/              — собранный React, отдаёт nginx
    └── deploy/                      — скрипты, systemd-юниты, nginx-конфиги
```

## Установка с нуля

На своей машине:

```bash
cd ~/Downloads
tar -czf phonebook.tar.gz \
    --exclude='phonebook/backend/.venv*' \
    --exclude='phonebook/backend/__pycache__' \
    --exclude='phonebook/backend/employees.db*' \
    --exclude='phonebook/backend/.admin_key' \
    --exclude='phonebook/backend/branding' \
    --exclude='phonebook/frontend/node_modules' \
    --exclude='phonebook/frontend/build' \
    --exclude='phonebook/.git' \
    phonebook

scp phonebook.tar.gz root@<server>:/tmp/
```

На сервере:

```bash
cd /tmp && tar -xzf phonebook.tar.gz
cd phonebook
sudo bash deploy/install.sh
```

После установки:

- `http://<server-ip>/` — справочник
- `http://<server-ip>/admin/` — `admin / admin` (сразу смените!)

Подключение к AD уже зашито в `backend/admin/bootstrap.py` (`SEED_AD`). На первом запуске сидится в SQLite **зашифрованным**.

## Обновление (новая версия)

Просто залейте свежий tar.gz, распакуйте поверх, прогоните install.sh ещё раз:

```bash
# на сервере, в распакованной свежей папке проекта
sudo bash deploy/install.sh
```

Что произойдёт:
1. **Останавливает** `phonebook-api` и `phonebook-admin` (graceful)
2. **Снимает бэкап** `employees.db` + `.admin_key` + `branding/` в `/var/backups/phonebook/<timestamp>/`
3. `rsync` обновляет код в `/opt/phonebook/` (БД/ключи не трогает)
4. Перестраивает Python venv и фронт
5. Перегружает systemd-юниты и nginx
6. **Запускает** сервисы
7. **Smoke-test** (12 секунд waiter): HTTP 200 на `/api/health`, `/admin/api/status`, `/healthz`
8. Если smoke-test **провалился** — данные откатываются из бэкапа, сервис рестартует на старой БД. Новый код остаётся в `/opt/phonebook/` — чините и запускайте снова.

## Управление: команда `phonebook`

Установится в `/usr/local/bin/phonebook` автоматически.

```bash
phonebook status            # полный статус: сервисы, порты, БД, sync, диск, ошибки
phonebook status --watch    # обновляется каждые 5 сек

phonebook logs              # journalctl -fu api + admin + nginx
phonebook logs api          # только API
phonebook logs admin
phonebook logs health       # отчёты healthcheck

phonebook restart           # рестарт API + admin
phonebook stop / start

phonebook sync              # ручная синхронизация с AD сейчас
phonebook backup            # снапшот данных
phonebook restore           # восстановить последний бэкап
phonebook restore /var/backups/phonebook/2026-05-25_120000   # конкретный

phonebook health            # пробег healthcheck прямо сейчас
phonebook update            # перезапустить install.sh
phonebook info              # пути и версии
phonebook help
```

## Мониторинг

### Авто-проверка

`phonebook-healthcheck.timer` каждые 5 минут вызывает `deploy/healthcheck.sh`, который проверяет:

1. `/api/health` — public API отвечает
2. `/admin/api/status` — admin отвечает
3. `/healthz` через nginx — фронтенд reachable
4. SQLite читается
5. Свободно ≥ 500 MB на диске с `/opt/phonebook`
6. AD-sync был не более 30 минут назад (warning, не error)

Все события — в `journalctl -t phonebook-health`:

```bash
journalctl -t phonebook-health -n 50
# или:
phonebook logs health
```

Изменить интервал — `/etc/systemd/system/phonebook-healthcheck.timer`, `OnUnitActiveSec=`.

Параметры через env в `phonebook-healthcheck.service`:

```ini
Environment=SYNC_MAX_AGE_MIN=30
Environment=DISK_MIN_MB=500
```

### Авто-бэкап

`phonebook-backup.timer` каждый день в **03:30 local** запускает `deploy/backup.sh`.

```bash
systemctl list-timers phonebook-*
```

Хранит **последние 14 бэкапов** (`MAX_BACKUPS` в `backup.sh`). Старее — авто-удаляются.

Бэкап — это:
- атомарный снимок SQLite через `sqlite3 .backup` (можно делать live)
- копия `.admin_key`
- копия `branding/`

### Просмотр статуса

```
$ phonebook status
╔════════════════════════════════════════════════════════════════════╗
║  ApexBank Directory · Статус                                        ║
║  2026-05-25 17:42:11 · prod-01                                      ║
╚════════════════════════════════════════════════════════════════════╝

Сервисы
  ●  phonebook-api                  active   с Mon 12:01    RSS 64 MB
  ●  phonebook-admin                active   с Mon 12:01    RSS 52 MB
  ●  nginx                          active   с Mon 12:01
  ●  phonebook-healthcheck (timer)  active   …
  ●  phonebook-backup (timer)       active   …

HTTP проверки
  ●  api                    http://127.0.0.1:8000/api/health -> 200
  ●  admin                  http://127.0.0.1:8001/admin/api/status -> 200
  ●  nginx/spa              http://127.0.0.1/healthz -> 200

База данных  /opt/phonebook/backend/employees.db · 12 MB
  Сотрудников:        454
  Активных:           454
  Админов:            2
  Sync logs:          1872
  Последняя:          success    454 записей  (2 мин назад)

…
```

## Восстановление после катастрофы

Главное правило: **бэкап БД без `.admin_key` бесполезен** (пароль AD не расшифровать).

### Откат к предыдущему состоянию

```bash
ls /var/backups/phonebook/
# выберите нужную дату

sudo phonebook restore /var/backups/phonebook/2026-05-25_033000
```

Скрипт остановит сервисы, сохранит **текущее** состояние в `/var/backups/phonebook/_pre-restore-<ts>/` (на случай, если откат тоже неудачен), восстановит данные, запустит сервисы, прогонит smoke-test.

### Перенос на новый сервер

1. На старом: `phonebook backup` → каталог в `/var/backups/phonebook/latest/`
2. Скопируйте этот каталог + сам tar.gz проекта на новый сервер
3. На новом: `bash install.sh` (создаст пустую БД)
4. `phonebook restore /tmp/backup-from-old/` (перезапишет на ваши данные)

## Сброс пароля админа

Если забыли пароль и единственный админ:

```bash
sudo sqlite3 /opt/phonebook/backend/employees.db "DELETE FROM admin_users;"
sudo systemctl restart phonebook-admin
# дальше можно зайти под admin / admin
```

## Удаление

```bash
sudo bash /opt/phonebook/deploy/uninstall.sh           # с бэкапом БД и ключа в /root
sudo bash /opt/phonebook/deploy/uninstall.sh --purge   # снести всё, включая /var/backups
```

## Логи

| Что               | Где                                                    |
|-------------------|--------------------------------------------------------|
| API + admin       | `journalctl -fu phonebook-api -u phonebook-admin`      |
| nginx access      | `/var/log/nginx/access.log` + ротация дефолтная        |
| nginx error       | `/var/log/nginx/error.log`                             |
| healthcheck       | `journalctl -t phonebook-health`                       |
| backup            | `journalctl -u phonebook-backup`                       |
| Все systemd timers| `systemctl list-timers phonebook-*`                    |

## Troubleshooting

```bash
# Что не работает?
phonebook status

# Подробности
journalctl -u phonebook-api -n 80 --no-pager
journalctl -u phonebook-admin -n 80 --no-pager

# Проверка LDAP вручную
sudo -u phonebook /opt/phonebook/backend/.venv/bin/python <<'EOF'
from admin.db import SessionLocal
from admin.ldap_test import test_connection
from admin import settings_store as ss
s = SessionLocal()
cfg = ss.get_ad_config(s)
print(test_connection(cfg['server'], cfg['user'], cfg['password'], base=cfg['bases'][0]['dn']))
EOF

# Ручная синхронизация с подробным выводом
phonebook sync

# Состояние timer'ов
systemctl list-timers phonebook-*

# Сколько весит установка
du -sh /opt/phonebook /var/backups/phonebook
```

## Обновление у заказчика (со снапшотом и откатом)

`deploy/update.sh` оборачивает установщик: снимает **полный снапшот** (код +
venv + собранный фронт + данные + systemd-unit'ы + nginx) в
`/var/backups/phonebook/updates/<ts>/`, затем запускает `install.sh` из нового
источника. Если установщик упал **или** сервис не поднялся — выполняется
**полный откат** (код и данные) и рестарт.

**Онлайн, одной командой (репозиторий публичный — авторизация не нужна).**
Скрипт скачивается напрямую и сам тянет код с GitHub:

```bash
# последний релиз (tarball)
curl -fsSL https://raw.githubusercontent.com/sulaymanovulugbek/PhoneBook/main/deploy/update.sh \
  | sudo bash -s -- --release latest

# либо клонированием из git (тоже без авторизации)
curl -fsSL https://raw.githubusercontent.com/sulaymanovulugbek/PhoneBook/main/deploy/update.sh \
  | sudo bash -s -- --git latest

# конкретный релиз/тег
sudo bash /opt/phonebook/deploy/update.sh --release v1.1.2
sudo bash /opt/phonebook/deploy/update.sh --git v1.1.2
```

Два способа тянуть код с GitHub (оба без токена — репозиторий публичный):
- `--release <tag|latest>` — качает `archive/refs/tags/<tag>.tar.gz` (нужны `curl`+`tar`);
- `--git <ref|latest>` — `git clone --depth 1` тега/ветки (нужен `git`).

Дальше единый путь: временный каталог → полный снапшот → `install.sh` → проверка,
при сбое — полный откат. `--repo OWNER/NAME` — для форков/зеркал.

**Офлайн / вручную:**

```bash
# из распакованного tar.gz
tar xzf phonebook-1.1.1.tar.gz -C /root/phonebook-new --strip-components=1
sudo phonebook update --source /root/phonebook-new
# или из git-репозитория установки:
sudo bash /opt/phonebook/deploy/update.sh --ref v1.1.1

# откат к предыдущему состоянию (код + данные)
sudo phonebook rollback                    # последний снапшот
sudo phonebook rollback 2026-07-02_1200    # конкретный снапшот
sudo bash /opt/phonebook/deploy/update.sh --list   # список снапшотов
```

Отличие от `restore.sh`: `restore` возвращает только данные (БД/ключ/брендинг);
`update.sh --rollback` возвращает **и код, и данные, и конфиги** целиком.
Схема БД мигрирует автоматически при старте сервисов (новые колонки/таблицы),
отдельных шагов миграции не требуется.
