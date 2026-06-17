# ApexBank Directory

Корпоративный справочник с тремя сервисами:

| Часть       | Порт | Что это                                                                 |
|-------------|-----:|--------------------------------------------------------------------------|
| Frontend    | 3000 | React UI с поиском, темами, мультиязычностью                            |
| API         | 8000 | Только чтение для фронта (`/api/employees/` и пр.)                       |
| Admin       | 8001 | Управление подключением к AD, синхронизацией, паролями                  |

Все настройки подключения к Active Directory (сервер, пользователь, пароль, OU)
хранятся **в SQLite, зашифрованы Fernet**. Мастер-ключ — в `backend/.admin_key`
(права `0600`, генерируется автоматически при первом запуске).
Внешних CDN/шрифтов нет — всё локально.

---

## Первый запуск

```bash
cd backend
python3 -m venv .venv          # если ещё нет
./.venv/bin/pip install -r requirements.txt

# Сделать скрипты исполняемыми (один раз)
chmod +x run_api.sh run_admin.sh run_all.sh

# Запустить ОБА сервиса (Ctrl+C — остановить):
./run_all.sh
```

При первом запуске admin создаёт:

* пользователя **admin / admin** — войдите и сразу смените пароль в разделе
  «Аккаунт»;
* настройки AD из текущего файла `sync_ad.py` (значения, что были захардкожены)
  — но уже **в зашифрованном виде**.

После этого `sync_ad.py` чистый: креды берёт из БД, при отсутствии настроек
просто пишет `skipped` в журнал.

### Фронтенд

```bash
cd ../frontend
npm install
npm start                      # → http://localhost:3000
```

В `package.json` уже `"proxy": "http://localhost:8000"`, так что фронт ходит
в API без CORS.

---

## Где что лежит

```
backend/
├── main.py                # public API (read-only, :8000)
├── sync_ad.py             # синхронизация AD; настройки берёт из БД
├── models.py              # Employee, Presence, Setting, AdminUser, AdminSession, SyncLog
├── requirements.txt
├── run_api.sh / run_admin.sh / run_all.sh
├── .admin_key             # СОЗДАЁТСЯ автоматически, chmod 600 — НЕ коммитить
├── employees.db           # SQLite, тут все данные
└── admin/
    ├── app.py             # FastAPI admin app (:8001)
    ├── routes.py          # JSON API: /admin/api/*
    ├── auth.py            # bcrypt + session tokens (в БД)
    ├── crypto.py          # Fernet, чтение/запись мастер-ключа
    ├── settings_store.py  # get_setting/set_setting (auto encrypt по списку sensitive)
    ├── ldap_test.py       # «Test connection» в админке
    ├── bootstrap.py       # сидинг admin/admin + AD-настроек на первом запуске
    ├── db.py              # SessionLocal, общий движок
    ├── deps.py            # FastAPI deps: текущий админ
    └── static/
        ├── admin.html
        ├── admin.css      # Apex стиль, две темы
        └── admin.js       # vanilla SPA — без сборки и CDN

frontend/
└── src/
    ├── App.js, HeaderBar.js           # переключатели темы и языка
    ├── DirectoryView.js               # дерево филиалов + департаменты
    ├── EmployeesGrid.js               # сетка + поиск + подсветка
    ├── EmployeeDrawer.js              # детальная карточка + КОЛЛЕГИ по отделу
    ├── theme.js, i18n.js              # контексты темы и языка
    ├── translit.js                    # RU/UZ-cyr/UZ-lat/EN кросс-поиск
    ├── icons.js                       # SVG-иконки (без шрифтов)
    └── index.css                      # обе темы, soft dark + light
```

---

## Админка

* `http://localhost:8001/admin/` — логин-экран.
* После входа:
  * **Дашборд** — счётчики, статус последней синхронизации, ручной запуск.
  * **Подключение AD** — сервер, пользователь, пароль (write-only), список баз
    OU, интервал, флаг «авто-синк». Кнопка «Проверить подключение» делает
    реальный LDAP bind + пробный поиск.
  * **Синхронизация** — журнал последних 80 запусков (старт, длительность,
    ошибки).
  * **Администраторы** — добавить/удалить локальных админов.
  * **Аккаунт** — сменить свой пароль (все сессии будут разлогинены).

### Безопасность

* Пароли админов — bcrypt (12 rounds).
* Сессии — серверные токены 32 байта в `admin_sessions`, HTTP-only cookie.
  TTL 12 часов, можно отозвать чисткой таблицы.
* `ldap.password` шифруется Fernet перед записью. Ключ хранится только
  локально (`backend/.admin_key`, 0600). Без ключа БД бесполезна.
* Бэкап: если копируете `employees.db`, **не забудьте** `.admin_key` —
  иначе пароль AD не расшифруется (и его придётся ввести заново).

### Сброс пароля админа

Если забыли пароль и нет других админов:

```bash
sqlite3 backend/employees.db "DELETE FROM admin_users;"
# при следующем запуске admin создаст 'admin / admin' заново
```

---

## Фронтенд: фичи

* **Темы**: тёплая мягкая тёмная + светлая. Переключение в шапке. Хранится
  в `localStorage` и применяется до маунта React, чтобы не мигало.
* **Языки**: RU, UZ (латиница), Ўзбекча (кириллица), EN.
* **Кросс-язычный поиск** (`translit.js`):
  * для каждого сотрудника сразу строится «haystack» со всеми вариантами:
    кириллица, латиница в правилах русской и узбекской транслитерации.
  * запрос пользователя нормализуется в те же варианты — `Karimov` найдёт
    «Каримов», «Karimov», «Каримов» (узб. кир.) и т.д.
* **Коллеги по отделу**: открыли карточку → видите весь список коллег из того же
  `department`, можно «прыгать» между ними.
* **Поиск с подсветкой**: `<mark>` на совпадающем фрагменте; стрелки
  стрелки/Enter/Esc.
* **Empty state, skeletons, копирование в буфер**.

---

## Production-чеклист

* `secure=True` cookie (требует HTTPS) — `backend/admin/routes.py`, флаг в `set_cookie`.
* CORS: в `backend/main.py` сужаем до домена фронта (`CORS_ORIGINS` env-var).
* Прокинуть `/admin/` через reverse-proxy под basic-auth или VPN, если паранойя.
* Регулярно бэкапить `employees.db` **вместе** с `.admin_key`.
