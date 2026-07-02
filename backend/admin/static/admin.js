/* =========================================================
   ApexBank Admin SPA — pure vanilla JS, no CDN/dependencies.
   ========================================================= */
(() => {
  "use strict";

  /* ---------- helpers ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const el = (tag, attrs = {}, ...children) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") e.className = v;
      else if (k === "style" && typeof v === "object") Object.assign(e.style, v);
      else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
      else if (k === "html") e.innerHTML = v;
      else if (v === true) e.setAttribute(k, "");
      else if (v === false || v === null || v === undefined) {}
      else e.setAttribute(k, v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      e.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
    }
    return e;
  };

  const fmtDate = (s) => {
    if (!s) return "—";
    try {
      const d = new Date(s);
      if (Number.isNaN(d.getTime())) return s;
      return d.toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
    } catch { return s; }
  };

  const fmtNumber = (n) => Number(n || 0).toLocaleString("ru-RU");

  /* ---------- SVG icons (inline, no font) ---------- */
  const icon = (name, size = 16) => {
    const SVG = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", size);
    svg.setAttribute("height", size);
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const paths = ICONS[name] || [];
    for (const p of paths) {
      const node = document.createElementNS(SVG, p[0]);
      for (const [k, v] of Object.entries(p[1])) node.setAttribute(k, v);
      svg.appendChild(node);
    }
    return svg;
  };

  const ICONS = {
    dashboard: [["path", { d: "M3 12l9-9 9 9" }], ["path", { d: "M5 10v10h14V10" }]],
    ldap:      [["rect", { x: 3, y: 4, width: 18, height: 6, rx: 2 }], ["rect", { x: 3, y: 14, width: 18, height: 6, rx: 2 }], ["circle", { cx: 7, cy: 7, r: 1 }], ["circle", { cx: 7, cy: 17, r: 1 }]],
    sync:      [["path", { d: "M21 12a9 9 0 1 1-2.64-6.36L21 8" }], ["polyline", { points: "21 3 21 8 16 8" }]],
    users:     [["path", { d: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" }], ["circle", { cx: 9, cy: 7, r: 4 }], ["path", { d: "M23 21v-2a4 4 0 0 0-3-3.87" }], ["path", { d: "M16 3.13a4 4 0 0 1 0 7.75" }]],
    log:       [["path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" }], ["polyline", { points: "14 2 14 8 20 8" }], ["line", { x1: 8, y1: 13, x2: 16, y2: 13 }], ["line", { x1: 8, y1: 17, x2: 16, y2: 17 }]],
    settings:  [["circle", { cx: 12, cy: 12, r: 3 }], ["path", { d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" }]],
    sun:       [["circle", { cx: 12, cy: 12, r: 4 }], ["line", { x1: 12, y1: 2, x2: 12, y2: 4 }], ["line", { x1: 12, y1: 20, x2: 12, y2: 22 }], ["line", { x1: 4.93, y1: 4.93, x2: 6.34, y2: 6.34 }], ["line", { x1: 17.66, y1: 17.66, x2: 19.07, y2: 19.07 }], ["line", { x1: 2, y1: 12, x2: 4, y2: 12 }], ["line", { x1: 20, y1: 12, x2: 22, y2: 12 }], ["line", { x1: 4.93, y1: 19.07, x2: 6.34, y2: 17.66 }], ["line", { x1: 17.66, y1: 6.34, x2: 19.07, y2: 4.93 }]],
    moon:      [["path", { d: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" }]],
    logout:    [["path", { d: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" }], ["polyline", { points: "16 17 21 12 16 7" }], ["line", { x1: 21, y1: 12, x2: 9, y2: 12 }]],
    plus:      [["line", { x1: 12, y1: 5, x2: 12, y2: 19 }], ["line", { x1: 5, y1: 12, x2: 19, y2: 12 }]],
    trash:     [["polyline", { points: "3 6 5 6 21 6" }], ["path", { d: "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" }], ["path", { d: "M10 11v6M14 11v6" }], ["path", { d: "M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" }]],
    eye:       [["path", { d: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z" }], ["circle", { cx: 12, cy: 12, r: 3 }]],
    eyeOff:    [["path", { d: "M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a18.94 18.94 0 0 1 4.36-5.36" }], ["line", { x1: 1, y1: 1, x2: 23, y2: 23 }]],
    check:     [["polyline", { points: "20 6 9 17 4 12" }]],
    x:         [["line", { x1: 18, y1: 6, x2: 6, y2: 18 }], ["line", { x1: 6, y1: 6, x2: 18, y2: 18 }]],
    save:      [["path", { d: "M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" }], ["polyline", { points: "17 21 17 13 7 13 7 21" }], ["polyline", { points: "7 3 7 8 15 8" }]],
    play:      [["polygon", { points: "5 3 19 12 5 21 5 3" }]],
    flask:     [["path", { d: "M9 2v6L4 18a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3l-5-10V2" }], ["line", { x1: 9, y1: 2, x2: 15, y2: 2 }]],
    apex:      [["path", { d: "M12 3l9 18H3z" }]],
    refresh:   [["polyline", { points: "23 4 23 10 17 10" }], ["polyline", { points: "1 20 1 14 7 14" }], ["path", { d: "M3.51 9a9 9 0 0 1 14.85-3.36L23 10" }], ["path", { d: "M20.49 15a9 9 0 0 1-14.85 3.36L1 14" }]],
    server:    [["rect", { x: 2, y: 4, width: 20, height: 6, rx: 2 }], ["rect", { x: 2, y: 14, width: 20, height: 6, rx: 2 }], ["line", { x1: 6, y1: 7, x2: 6, y2: 7 }], ["line", { x1: 6, y1: 17, x2: 6, y2: 17 }]],
    key:       [["path", { d: "M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" }]],
    alert:     [["path", { d: "M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" }], ["line", { x1: 12, y1: 9,  x2: 12, y2: 13 }], ["line", { x1: 12, y1: 17, x2: 12, y2: 17 }]],
    image:     [["rect", { x: 3, y: 3, width: 18, height: 18, rx: 2 }], ["circle", { cx: 8.5, cy: 8.5, r: 1.5 }], ["polyline", { points: "21 15 16 10 5 21" }]],
    upload:    [["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }], ["polyline", { points: "17 8 12 3 7 8" }], ["line", { x1: 12, y1: 3, x2: 12, y2: 15 }]],
    phone:     [["path", { d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" }]],
    grid:      [["rect", { x: 3, y: 3, width: 7, height: 7, rx: 1 }], ["rect", { x: 14, y: 3, width: 7, height: 7, rx: 1 }], ["rect", { x: 3, y: 14, width: 7, height: 7, rx: 1 }], ["rect", { x: 14, y: 14, width: 7, height: 7, rx: 1 }]],
  };

  /* ---------- API ---------- */
  const api = {
    async req(method, path, body) {
      const opts = {
        method,
        credentials: "include",
        headers: { "content-type": "application/json" },
      };
      if (body !== undefined) opts.body = JSON.stringify(body);
      const r = await fetch("/admin/api" + path, opts);
      const text = await r.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      if (!r.ok) {
        const err = new Error((data && data.detail) || r.statusText || "Request failed");
        err.status = r.status;
        err.data = data;
        throw err;
      }
      return data;
    },
    get:  (p)    => api.req("GET", p),
    post: (p, b) => api.req("POST", p, b),
    put:  (p, b) => api.req("PUT", p, b),
    del:  (p)    => api.req("DELETE", p),
  };

  /* ---------- Toasts ---------- */
  function getToastRoot() {
    let r = $(".toasts");
    if (!r) { r = el("div", { class: "toasts" }); document.body.appendChild(r); }
    return r;
  }
  function toast(text, kind = "ok", ms = 3500) {
    const root = getToastRoot();
    const node = el("div", { class: "toast " + kind },
      icon(kind === "bad" ? "x" : "check", 14),
      el("span", {}, text)
    );
    root.appendChild(node);
    setTimeout(() => {
      node.style.opacity = 0;
      node.style.transform = "translateY(6px)";
      setTimeout(() => node.remove(), 200);
    }, ms);
  }

  /* ---------- State ---------- */
  const state = {
    user: null,
    page: "dashboard",
    needsSetup: false,
    dupCount: 0,
    cache: {},
  };

  function setTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    document.documentElement.style.colorScheme = t;
    try { localStorage.setItem("ab_admin_theme", t); } catch {}
  }

  /* ---------- Auth screens ---------- */
  function renderLogin(root) {
    const usernameInput = el("input", { class: "input", placeholder: "Логин", autocomplete: "username", required: true });
    const passwordInput = el("input", { class: "input", type: "password", placeholder: "Пароль", autocomplete: "current-password", required: true });
    const errBox = el("div", { class: "alert bad hide" });
    const submit = el("button", { type: "submit", class: "btn primary", style: { width: "100%", justifyContent: "center" } }, "Войти");

    const form = el("form", {
      onsubmit: async (e) => {
        e.preventDefault();
        errBox.classList.add("hide");
        submit.disabled = true;
        submit.textContent = "Входим…";
        try {
          await api.post("/login", { username: usernameInput.value.trim(), password: passwordInput.value });
          await boot();
        } catch (err) {
          errBox.classList.remove("hide");
          errBox.textContent = err.message || "Ошибка входа";
        } finally {
          submit.disabled = false;
          submit.textContent = "Войти";
        }
      },
      style: { display: "flex", flexDirection: "column", gap: "12px" },
    },
      el("div", { class: "field" }, el("label", {}, "Логин"), usernameInput),
      el("div", { class: "field" }, el("label", {}, "Пароль"), passwordInput),
      errBox,
      submit,
    );

    root.replaceChildren(
      el("div", { class: "shell is-auth" },
        el("div", { class: "auth-wrap" },
          el("div", { class: "auth-card" },
            el("div", { class: "auth-logo" }, icon("apex", 26)),
            el("h2", {}, "Admin · ApexBank"),
            el("p", { class: "lead" }, "Управление подключением AD и синхронизацией справочника."),
            form,
            el("p", { class: "muted", style: { marginTop: "16px", fontSize: "12px" } },
              "Первый запуск? Войдите как ", el("kbd", {}, "admin"), " / ", el("kbd", {}, "admin"),
              " — сразу же смените пароль в разделе «Аккаунт»."),
          )
        )
      )
    );
    usernameInput.focus();
  }

  function renderSetup(root) {
    const u = el("input", { class: "input", placeholder: "Имя администратора", required: true, autocomplete: "username" });
    const p1 = el("input", { class: "input", type: "password", placeholder: "Пароль (минимум 8 символов)", required: true, autocomplete: "new-password" });
    const p2 = el("input", { class: "input", type: "password", placeholder: "Повторите пароль", required: true, autocomplete: "new-password" });
    const errBox = el("div", { class: "alert bad hide" });
    const submit = el("button", { type: "submit", class: "btn primary", style: { width: "100%", justifyContent: "center" } }, "Создать");

    const form = el("form", {
      onsubmit: async (e) => {
        e.preventDefault();
        errBox.classList.add("hide");
        if (p1.value !== p2.value) {
          errBox.classList.remove("hide");
          errBox.textContent = "Пароли не совпадают";
          return;
        }
        submit.disabled = true;
        try {
          await api.post("/setup", { username: u.value.trim(), password: p1.value });
          await api.post("/login", { username: u.value.trim(), password: p1.value });
          await boot();
        } catch (err) {
          errBox.classList.remove("hide");
          errBox.textContent = err.message || "Ошибка";
        } finally {
          submit.disabled = false;
        }
      },
      style: { display: "flex", flexDirection: "column", gap: "12px" },
    },
      el("div", { class: "field" }, el("label", {}, "Имя"), u),
      el("div", { class: "field" }, el("label", {}, "Пароль"), p1),
      el("div", { class: "field" }, el("label", {}, "Подтверждение"), p2),
      errBox,
      submit,
    );

    root.replaceChildren(
      el("div", { class: "shell is-auth" },
        el("div", { class: "auth-wrap" },
          el("div", { class: "auth-card" },
            el("div", { class: "auth-logo" }, icon("apex", 26)),
            el("h2", {}, "Первый запуск"),
            el("p", { class: "lead" }, "Создайте локального администратора, чтобы войти в панель."),
            form,
          )
        )
      )
    );
    u.focus();
  }

  /* ---------- Shell ---------- */
  function buildSidebar(onNav) {
    const initials = (state.user?.username || "?").slice(0, 2).toUpperCase();

    const navItems = [
      ["dashboard",  "Дашборд",          "dashboard"],
      ["ad",         "Подключение AD",  "ldap"],
      ["fortivoice", "FortiVoice",      "phone"],
      ["sync",       "Синхронизация",   "sync"],
      ["duplicates", "Дубликаты",       "alert"],
      ["ringgroups", "Группы дозвона",  "grid"],
      ["branding",   "Брендинг",        "image"],
      ["users",      "Администраторы",  "users"],
      ["account",    "Аккаунт",         "settings"],
    ];

    const nav = el("nav", { class: "nav" },
      navItems.map(([key, label, ic]) => {
        const btn = el("button", {
          class: "nav-btn" + (state.page === key ? " is-active" : ""),
          "data-key": key,
          onclick: () => onNav(key),
        }, icon(ic, 16), el("span", {}, label));
        if (key === "duplicates" && state.dupCount > 0) {
          btn.appendChild(el("span", { class: "nav-badge" }, String(state.dupCount)));
        }
        return btn;
      })
    );

    const themeBtn = el("button", {
      class: "icon-btn",
      title: "Сменить тему",
      onclick: () => setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark"),
    });
    const refreshTheme = () => {
      themeBtn.replaceChildren(icon(document.documentElement.getAttribute("data-theme") === "dark" ? "sun" : "moon", 16));
    };
    refreshTheme();
    new MutationObserver(refreshTheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    return el("aside", { class: "side" },
      el("div", { class: "side-brand" },
        el("div", { class: "side-logo" }, icon("apex", 18)),
        el("div", {},
          el("h1", {}, "ApexBank"),
          el("small", {}, "Admin Panel"),
        ),
      ),
      nav,
      el("div", { class: "side-foot" },
        el("div", { class: "user-card" },
          el("div", { class: "uavatar" }, initials),
          el("div", { style: { minWidth: 0, flex: 1 } },
            el("div", { class: "uname" }, state.user?.username || "—"),
            el("div", { class: "urole" }, "Администратор"),
          ),
        ),
        el("div", { class: "row" },
          themeBtn,
          el("button", {
            class: "btn ghost",
            style: { flex: 1, justifyContent: "center" },
            onclick: async () => {
              try { await api.post("/logout"); } catch {}
              state.user = null;
              boot();
            },
          }, icon("logout", 14), "Выйти"),
        ),
      ),
    );
  }

  function renderShell(root, mainNode, titleNode) {
    const side = buildSidebar((key) => {
      state.page = key;
      renderPage(root);
    });
    root.replaceChildren(
      el("div", { class: "shell" },
        side,
        el("main", { class: "main" },
          titleNode,
          mainNode,
        )
      )
    );
  }

  function pageTitle(title, sub) {
    return el("div", { class: "topbar" },
      el("div", { class: "title-block" },
        el("h2", {}, el("span", { class: "dot" }), title),
        sub ? el("p", {}, sub) : null,
      )
    );
  }

  /* ---------- Page: Dashboard ---------- */
  async function pageDashboard(root) {
    const cont = el("div", { class: "grid", style: { gridTemplateColumns: "1fr" } });
    renderShell(root, cont, pageTitle("Дашборд", "Состояние справочника и синхронизации."));

    const skeleton = el("div", { class: "grid cols-4" },
      ...Array.from({ length: 4 }, () => el("div", { class: "kpi" }, el("div", { class: "label" }, "…"), el("div", { class: "value" }, "—")))
    );
    cont.appendChild(skeleton);

    try {
      const s = await api.get("/stats");
      state.dupCount = s.duplicates_count || 0;
      const lastStatus = s.last_sync?.status || "—";
      const statusBadge = lastStatus === "success" ? "ok" :
                          lastStatus === "error"   ? "bad" :
                          lastStatus === "skipped" ? "warn" : "warn";

      const kpis = el("div", { class: "grid cols-4" },
        el("div", { class: "kpi" },
          el("div", { class: "label" }, "Всего сотрудников"),
          el("div", { class: "value" }, fmtNumber(s.employees_total)),
          el("div", { class: "sub" }, "в базе"),
        ),
        el("div", { class: "kpi" },
          el("div", { class: "label" }, "Активны сейчас"),
          el("div", { class: "value" }, fmtNumber(s.employees_present)),
          el("div", { class: "sub" }, "присутствуют"),
        ),
        el("div", { class: "kpi" },
          el("div", { class: "label" }, "Последняя синхронизация"),
          el("div", { class: "value", style: { fontSize: "18px" } },
            el("span", { class: "badge " + statusBadge }, lastStatus)
          ),
          el("div", { class: "sub" }, fmtDate(s.last_sync?.finished_at || s.last_sync?.started_at)),
        ),
        el("div", {
          class: "kpi",
          style: state.dupCount > 0 ? { cursor: "pointer", borderColor: "var(--bad-bd)" } : { cursor: "pointer" },
          onclick: () => { state.page = "duplicates"; renderPage(root); },
        },
          el("div", { class: "label" }, "Дубликаты"),
          el("div", { class: "value", style: { color: state.dupCount > 0 ? "var(--bad)" : "var(--good)" } },
            fmtNumber(state.dupCount)),
          el("div", { class: "sub" },
            state.dupCount > 0
              ? "Активные в разных департаментах"
              : "Конфликтов нет"),
        ),
      );

      const runBtn = el("button", { class: "btn primary" }, icon("play", 14), "Запустить синхронизацию");
      runBtn.addEventListener("click", async () => {
        runBtn.disabled = true;
        runBtn.replaceChildren(icon("refresh", 14), document.createTextNode(" Синхронизирую…"));
        try {
          await api.post("/sync/run");
          toast("Синхронизация завершена");
          pageDashboard(root);
          return;
        } catch (err) {
          toast(err.message || "Ошибка синхронизации", "bad", 6000);
        } finally {
          runBtn.disabled = false;
          runBtn.replaceChildren(icon("play", 14), document.createTextNode(" Запустить синхронизацию"));
        }
      });

      const lastSyncDetails = s.last_sync
        ? el("div", { class: "card", style: { marginTop: "14px" } },
            el("h3", {}, icon("log", 14), "Детали последней синхронизации"),
            el("div", { class: "grid cols-3" },
              el("div", { class: "field" }, el("label", {}, "Начало"), el("div", {}, fmtDate(s.last_sync.started_at))),
              el("div", { class: "field" }, el("label", {}, "Окончание"), el("div", {}, fmtDate(s.last_sync.finished_at))),
              el("div", { class: "field" }, el("label", {}, "Записей"), el("div", {}, fmtNumber(s.last_sync.employees_synced))),
            ),
            s.last_sync.error_text
              ? el("div", { class: "alert bad", style: { marginTop: "12px" } },
                  icon("x", 14),
                  el("div", { style: { whiteSpace: "pre-wrap" } }, s.last_sync.error_text))
              : null,
          )
        : el("div", { class: "alert warn" }, icon("flask", 14), "Синхронизация ещё не выполнялась.");

      const actions = el("div", { class: "card" },
        el("h3", {}, icon("sync", 14), "Действия"),
        el("div", { class: "row" }, runBtn,
          el("a", { class: "btn", href: "/admin/", onclick: (e) => { e.preventDefault(); state.page = "sync"; renderPage(root); } },
            icon("log", 14), "Журнал синхронизаций"),
        ),
      );

      skeleton.replaceWith(kpis);
      cont.appendChild(actions);
      cont.appendChild(lastSyncDetails);
    } catch (err) {
      skeleton.replaceWith(el("div", { class: "alert bad" }, err.message || "Не удалось получить статистику"));
    }
  }

  /* ---------- Page: AD ---------- */
  async function pageAD(root) {
    const formCard = el("div", { class: "card" });
    const testCard = el("div", { class: "card" });
    const cont = el("div", { class: "grid", style: { gridTemplateColumns: "1fr" } }, formCard, testCard);
    renderShell(root, cont, pageTitle("Подключение Active Directory",
      "Сервер, учётная запись и список баз поиска. Пароль хранится в SQLite, зашифрован Fernet."));

    formCard.replaceChildren(el("div", { class: "muted" }, "Загрузка…"));
    let cfg;
    try { cfg = await api.get("/ad"); }
    catch (err) {
      formCard.replaceChildren(el("div", { class: "alert bad" }, err.message || "Не удалось загрузить настройки"));
      return;
    }

    const serverIn   = el("input", { class: "input", value: cfg.server || "", placeholder: "ldap://dc-01.apexbank.corp" });
    const userIn     = el("input", { class: "input", value: cfg.user || "", placeholder: "APEXBANK\\svc_tel_usr" });
    const passwordIn = el("input", { class: "input", type: "password", placeholder: cfg.password_set ? "•••••••• (не менять — оставьте пустым)" : "Новый пароль" });
    const showPass   = el("button", { type: "button", class: "icon-btn", title: "Показать/скрыть" }, icon("eye", 14));
    showPass.addEventListener("click", () => {
      const t = passwordIn.getAttribute("type") === "password" ? "text" : "password";
      passwordIn.setAttribute("type", t);
      showPass.replaceChildren(icon(t === "password" ? "eye" : "eyeOff", 14));
    });
    const enabledIn  = el("input", { type: "checkbox" }); enabledIn.checked = !!cfg.enabled;
    const startTlsIn = el("input", { type: "checkbox" }); startTlsIn.checked = !!cfg.start_tls;
    const intervalIn = el("input", { class: "input", type: "number", min: 1, max: 1440, value: cfg.interval_minutes || 10, style: { maxWidth: "120px" } });

    const basesWrap = el("div", { class: "bases-list" });
    const addBaseRow = (b = { dn: "", label: "" }) => {
      const dn = el("input", { class: "input mono", value: b.dn, placeholder: "OU=…,DC=…" });
      const lb = el("input", { class: "input", value: b.label, placeholder: "Название группы" });
      const rm = el("button", { class: "btn danger", title: "Удалить" }, icon("trash", 14));
      const row = el("div", { class: "base-row" }, dn, lb, rm);
      rm.addEventListener("click", () => row.remove());
      row.__inputs = { dn, lb };
      basesWrap.appendChild(row);
    };
    (cfg.bases || []).forEach(addBaseRow);
    if (!cfg.bases?.length) addBaseRow();

    const addBaseBtn = el("button", { class: "btn", onclick: () => addBaseRow() }, icon("plus", 14), "Добавить базу");

    const collectBases = () =>
      Array.from(basesWrap.children)
        .map((r) => ({ dn: r.__inputs.dn.value.trim(), label: r.__inputs.lb.value.trim() }))
        .filter((b) => b.dn);

    const saveBtn = el("button", { class: "btn primary" }, icon("save", 14), "Сохранить");
    const testAllBtn = el("button", { class: "btn" }, icon("flask", 14), "Проверить подключение");
    const resultBox = el("div");

    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true;
      try {
        await api.put("/ad", {
          server: serverIn.value.trim(),
          user:   userIn.value.trim(),
          password: passwordIn.value ? passwordIn.value : null,
          bases:  collectBases(),
          start_tls: startTlsIn.checked,
          enabled: enabledIn.checked,
          interval_minutes: parseInt(intervalIn.value, 10) || 10,
        });
        passwordIn.value = "";
        toast("Сохранено");
      } catch (err) {
        toast(err.message || "Ошибка сохранения", "bad");
      } finally {
        saveBtn.disabled = false;
      }
    });

    testAllBtn.addEventListener("click", async () => {
      resultBox.replaceChildren(el("div", { class: "alert warn" }, icon("refresh", 14), "Проверяем…"));
      try {
        const res = await api.post("/ad/test", {
          server: serverIn.value.trim(),
          user:   userIn.value.trim(),
          password: passwordIn.value || null,
          base: collectBases()[0]?.dn || null,
          start_tls: startTlsIn.checked,
        });
        if (res.ok) {
          resultBox.replaceChildren(
            el("div", { class: "alert ok" }, icon("check", 14),
              el("div", {},
                el("div", {}, "Подключение успешно: ", el("span", { class: "mono" }, res.bound_as)),
                res.base ? el("div", { class: "muted", style: { marginTop: 4 } },
                  "База ", el("span", { class: "mono" }, res.base), ": ",
                  res.base_search_ok ? `найдено ${res.sample_count} записей` : ("ошибка — " + (res.base_error || "n/a"))) : null,
              )
            )
          );
        } else {
          resultBox.replaceChildren(el("div", { class: "alert bad" }, icon("x", 14), res.error || "Неизвестная ошибка"));
        }
      } catch (err) {
        resultBox.replaceChildren(el("div", { class: "alert bad" }, icon("x", 14), err.message || "Ошибка"));
      }
    });

    formCard.replaceChildren(
      el("h3", {}, icon("server", 14), "Сервер и учётная запись"),
      el("div", { class: "grid cols-2" },
        el("div", { class: "field" }, el("label", {}, "LDAP-сервер"), serverIn),
        el("div", { class: "field" }, el("label", {}, "Учётная запись"), userIn),
        el("div", { class: "field" },
          el("label", {}, "Пароль"),
          el("div", { class: "row", style: { gap: "8px" } }, passwordIn, showPass),
        ),
        el("div", { class: "field" },
          el("label", {}, "Интервал синхронизации (мин)"),
          intervalIn,
        ),
      ),
      el("div", { class: "row", style: { marginTop: "10px", gap: "20px", flexWrap: "wrap" } },
        el("label", { class: "checkbox" }, enabledIn, el("span", {}, "Автоматическая синхронизация включена")),
        el("label", { class: "checkbox" }, startTlsIn, el("span", {}, "StartTLS (шифровать соединение для ldap://)")),
      ),
      el("hr", { style: { margin: "20px 0", border: 0, borderTop: "1px solid var(--border)" } }),
      el("h3", {}, icon("ldap", 14), "Базы поиска (OU)"),
      basesWrap,
      el("div", { class: "row", style: { marginTop: "10px" } }, addBaseBtn),
      el("hr", { style: { margin: "20px 0", border: 0, borderTop: "1px solid var(--border)" } }),
      el("div", { class: "row between" },
        el("div", { class: "muted", style: { fontSize: "12px" } },
          icon("key", 12), " Пароль шифруется Fernet и хранится в ", el("span", { class: "mono" }, "settings"), "."
        ),
        el("div", { class: "row" }, testAllBtn, saveBtn),
      ),
    );

    testCard.replaceChildren(
      el("h3", {}, icon("flask", 14), "Результат проверки"),
      resultBox.children.length ? resultBox : el("div", { class: "muted", style: { fontSize: "13px" } },
        "Нажмите «Проверить подключение», чтобы протестировать текущие или введённые параметры. Пароль не передаётся в форме — если он не введён, используется сохранённый в БД."),
    );
  }

  /* ---------- Page: Sync ---------- */
  async function pageSync(root) {
    const card = el("div", { class: "card" });
    const cont = el("div", { class: "grid", style: { gridTemplateColumns: "1fr" } }, card);
    renderShell(root, cont, pageTitle("Журнал синхронизаций", "История запусков sync_ad — старт, длительность, результат."));

    card.replaceChildren(el("div", { class: "muted" }, "Загрузка…"));
    try {
      const rows = await api.get("/sync/log?limit=80");
      const runBtn = el("button", { class: "btn primary" }, icon("play", 14), "Запустить сейчас");
      runBtn.addEventListener("click", async () => {
        runBtn.disabled = true;
        try {
          await api.post("/sync/run");
          toast("Готово");
          pageSync(root);
        } catch (err) {
          toast(err.message || "Ошибка", "bad");
        } finally {
          runBtn.disabled = false;
        }
      });

      if (!rows.length) {
        card.replaceChildren(
          el("div", { class: "row between" },
            el("h3", { style: { margin: 0 } }, icon("log", 14), "История пуста"),
            runBtn),
        );
        return;
      }

      const table = el("table", { class: "table" },
        el("thead", {}, el("tr", {},
          el("th", {}, "#"),
          el("th", {}, "Начало"),
          el("th", {}, "Окончание"),
          el("th", {}, "Длительность"),
          el("th", {}, "Статус"),
          el("th", {}, "Записей"),
          el("th", {}, "Ошибка"),
        )),
        el("tbody", {},
          rows.map((r) => {
            const dur = r.started_at && r.finished_at
              ? ((new Date(r.finished_at) - new Date(r.started_at)) / 1000).toFixed(1) + " с"
              : "—";
            return el("tr", {},
              el("td", { class: "mono" }, "#" + r.id),
              el("td", {}, fmtDate(r.started_at)),
              el("td", {}, fmtDate(r.finished_at)),
              el("td", { class: "mono" }, dur),
              el("td", {},
                el("span", {
                  class: "badge " + (r.status === "success" ? "ok" :
                                     r.status === "error"   ? "bad" :
                                     "warn"),
                }, r.status),
              ),
              el("td", { class: "mono" }, fmtNumber(r.employees_synced)),
              el("td", { class: "muted", style: { maxWidth: "320px", whiteSpace: "pre-wrap" } }, r.error_text || "—"),
            );
          })
        ),
      );

      card.replaceChildren(
        el("div", { class: "row between" },
          el("h3", { style: { margin: 0 } }, icon("log", 14), "Последние 80 запусков"),
          runBtn),
        el("div", { style: { marginTop: "12px", overflow: "auto" } }, table),
      );
    } catch (err) {
      card.replaceChildren(el("div", { class: "alert bad" }, err.message || "Ошибка"));
    }
  }

  /* ---------- Page: Branding ---------- */
  async function pageBranding(root) {
    const card = el("div", { class: "card" });
    const cont = el("div", { class: "grid", style: { gridTemplateColumns: "1fr" } }, card);
    renderShell(root, cont, pageTitle("Брендинг",
      "Название сайта, логотип в шапке и favicon. PNG / SVG / JPG / WEBP, до 5 MB."));

    card.replaceChildren(el("div", { class: "muted" }, "Загрузка…"));

    let cfg;
    try { cfg = await api.get("/branding"); }
    catch (err) {
      card.replaceChildren(el("div", { class: "alert bad" }, err.message || "Ошибка"));
      return;
    }

    // ---- title ----
    const titleIn = el("input", { class: "input", value: cfg.title || "" });
    const titleSave = el("button", { class: "btn primary" }, icon("save", 13), "Сохранить название");
    titleSave.addEventListener("click", async () => {
      titleSave.disabled = true;
      try {
        await api.put("/branding/title", { title: titleIn.value });
        toast("Название обновлено");
      } catch (err) {
        toast(err.message || "Ошибка", "bad");
      } finally { titleSave.disabled = false; }
    });

    // ---- slot helper ----
    function slotBlock(slot, label, hint) {
      const info = cfg[slot] || { present: false };
      const allowed = (cfg.allowed[slot] || []).join(", ");

      const preview = el("div", { class: "branding-preview" });
      if (info.present) {
        const img = new Image();
        img.src = info.url + "?t=" + Date.now();
        img.alt = slot;
        preview.appendChild(img);
      } else {
        preview.appendChild(el("div", { class: "muted", style: { padding: "20px" } }, "Не задан"));
      }

      const fileIn = el("input", {
        type: "file",
        accept: (cfg.allowed[slot] || []).map(e => "." + e).join(","),
        style: { display: "none" },
      });
      const pickBtn = el("button", { class: "btn" }, icon("upload", 13), "Выбрать файл");
      pickBtn.addEventListener("click", () => fileIn.click());

      const fileLabel = el("div", { class: "muted", style: { fontSize: "11.5px", marginTop: 6 } },
        info.filename ? "Текущий: " + info.filename : "Файл не выбран");

      fileIn.addEventListener("change", async () => {
        const f = fileIn.files?.[0];
        if (!f) return;
        if (f.size > (cfg.max_size_mb * 1024 * 1024)) {
          toast(`Файл больше ${cfg.max_size_mb} MB`, "bad"); return;
        }
        const fd = new FormData();
        fd.append("slot", slot);
        fd.append("file", f);
        pickBtn.disabled = true;
        try {
          const r = await fetch("/admin/api/branding/upload", {
            method: "POST", body: fd, credentials: "include",
          });
          const data = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(data.detail || "Ошибка загрузки");
          toast("Загружено");
          pageBranding(root);
        } catch (err) {
          toast(err.message || "Ошибка", "bad");
        } finally { pickBtn.disabled = false; }
      });

      const delBtn = info.present
        ? el("button", { class: "btn danger", onclick: async () => {
            if (!confirm("Удалить файл?")) return;
            try { await api.del("/branding/" + slot); toast("Удалено"); pageBranding(root); }
            catch (err) { toast(err.message || "Ошибка", "bad"); }
          }}, icon("trash", 13), "Удалить")
        : null;

      return el("div", { class: "card", style: { padding: "16px" } },
        el("h3", {}, icon("image", 13), label),
        el("div", { class: "muted", style: { fontSize: "11.5px", marginBottom: "10px" } }, hint),
        preview,
        el("div", { class: "row", style: { marginTop: "12px", gap: "8px" } },
          fileIn, pickBtn, delBtn,
        ),
        fileLabel,
        el("div", { class: "muted", style: { fontSize: "10.5px", marginTop: "8px" } },
          "Допустимо: ", allowed, " · до ", String(cfg.max_size_mb), " MB"),
      );
    }

    const titleCard = el("div", { class: "card", style: { padding: "16px" } },
      el("h3", {}, icon("settings", 13), "Название сайта"),
      el("div", { class: "muted", style: { fontSize: "11.5px", marginBottom: "10px" } },
        "Показывается в шапке справочника и в заголовке вкладки."),
      el("div", { class: "row", style: { gap: "8px" } }, titleIn, titleSave),
    );

    card.replaceChildren(
      titleCard,
      el("div", { class: "grid cols-2", style: { marginTop: "12px" } },
        slotBlock("logo",    "Логотип",  "Показывается слева вверху справочника."),
        slotBlock("favicon", "Favicon",  "Иконка вкладки браузера."),
      ),
    );
  }

  /* ---------- Page: Duplicates ---------- */
  async function pageDuplicates(root) {
    const card = el("div", { class: "card" });
    const cont = el("div", { class: "grid", style: { gridTemplateColumns: "1fr" } }, card);
    renderShell(root, cont, pageTitle("Дубликаты",
      "Активные сотрудники с одинаковым ФИО или email, но в разных департаментах."));

    card.replaceChildren(el("div", { class: "muted" }, "Загрузка…"));
    try {
      const res = await api.get("/duplicates");
      state.dupCount = res.count;

      if (!res.items?.length) {
        card.replaceChildren(
          el("h3", {}, icon("check", 14), "Дубликатов не найдено"),
          el("div", { class: "muted", style: { fontSize: "13px" } },
            "Все активные сотрудники уникальны в рамках своих департаментов."),
        );
        return;
      }

      const groups = res.items.map((dup) => {
        const head = el("div", { class: "row between", style: { marginBottom: "10px", flexWrap: "wrap", gap: "8px" } },
          el("div", {},
            el("div", { style: { fontWeight: 800, fontSize: "14px", color: "var(--text)" } },
              dup.match_on === "name" ? "ФИО: " : "Email: ", el("span", { class: "mono" }, dup.key)),
            el("div", { class: "muted", style: { fontSize: "12px", marginTop: "4px" } },
              "Найдено в ",
              el("span", { class: "badge warn" }, String(dup.departments.length) + " деп."),
              " · всего записей: ", String(dup.count)),
          ),
          el("div", { class: "row" },
            dup.departments.map((d) => el("span", { class: "badge warn" }, d))
          ),
        );

        const table = el("table", { class: "table" },
          el("thead", {}, el("tr", {},
            el("th", {}, "ID"),
            el("th", {}, "samAccountName"),
            el("th", {}, "Департамент"),
            el("th", {}, "Email"),
            el("th", {}, "Телефон"),
            el("th", {}, "OU"),
          )),
          el("tbody", {},
            dup.entries.map((e) => el("tr", {},
              el("td", { class: "mono" }, "#" + e.id),
              el("td", { class: "mono" }, e.samaccountname || "—"),
              el("td", {}, e.department || "—"),
              el("td", { class: "mono" }, e.email || "—"),
              el("td", { class: "mono" }, e.phone || "—"),
              el("td", { class: "muted", style: { fontSize: "11px" } }, e.ou_path || "—"),
            )),
          ),
        );

        return el("div", { class: "card", style: { marginBottom: "10px", padding: "14px", borderColor: "var(--warn-bd)" } },
          head,
          el("div", { style: { overflow: "auto" } }, table),
        );
      });

      card.replaceChildren(
        el("div", { class: "row between" },
          el("h3", { style: { margin: 0 } }, icon("alert", 14), "Найдено: ", String(res.count)),
          el("button", { class: "btn", onclick: () => pageDuplicates(root) }, icon("refresh", 14), "Обновить"),
        ),
        el("div", { style: { marginTop: "10px" } }, ...groups),
      );
    } catch (err) {
      card.replaceChildren(el("div", { class: "alert bad" }, err.message || "Ошибка"));
    }
  }

  /* ---------- Page: Users ---------- */
  async function pageUsers(root) {
    const card = el("div", { class: "card" });
    const cont = el("div", { class: "grid", style: { gridTemplateColumns: "1fr" } }, card);
    renderShell(root, cont, pageTitle("Администраторы", "Локальные учётные записи для входа в эту панель."));

    const load = async () => {
      card.replaceChildren(el("div", { class: "muted" }, "Загрузка…"));
      try {
        const rows = await api.get("/users");
        const newU = el("input", { class: "input", placeholder: "новый_логин", autocomplete: "username" });
        const newP = el("input", { class: "input", type: "password", placeholder: "Пароль (≥ 8 симв.)", autocomplete: "new-password" });
        const addBtn = el("button", { class: "btn primary" }, icon("plus", 14), "Добавить");
        addBtn.addEventListener("click", async () => {
          if (!newU.value.trim() || !newP.value) { toast("Заполните логин и пароль", "bad"); return; }
          if (newP.value.length < 8) { toast("Пароль минимум 8 символов", "bad"); return; }
          addBtn.disabled = true;
          try {
            await api.post("/users", { username: newU.value.trim(), password: newP.value });
            toast("Создан"); newU.value = ""; newP.value = ""; load();
          } catch (err) {
            toast(err.message || "Ошибка", "bad");
          } finally { addBtn.disabled = false; }
        });

        const table = el("table", { class: "table" },
          el("thead", {}, el("tr", {},
            el("th", {}, "ID"),
            el("th", {}, "Логин"),
            el("th", {}, "Создан"),
            el("th", {}, "Последний вход"),
            el("th", {}, "Статус"),
            el("th", {}, "Действия"),
          )),
          el("tbody", {},
            rows.map((u) => el("tr", {},
              el("td", { class: "mono" }, "#" + u.id),
              el("td", {}, u.username),
              el("td", {}, fmtDate(u.created_at)),
              el("td", {}, fmtDate(u.last_login_at)),
              el("td", {}, el("span", { class: "badge " + (u.is_active ? "ok" : "warn") }, u.is_active ? "активен" : "выключен")),
              el("td", {},
                u.id === state.user?.id
                  ? el("span", { class: "muted", style: { fontSize: "12px" } }, "вы")
                  : el("button", {
                      class: "btn danger",
                      onclick: async () => {
                        if (!confirm(`Удалить пользователя ${u.username}?`)) return;
                        try { await api.del("/users/" + u.id); toast("Удалён"); load(); }
                        catch (err) { toast(err.message || "Ошибка", "bad"); }
                      }
                    }, icon("trash", 12), "Удалить")
              ),
            ))
          ),
        );

        card.replaceChildren(
          el("h3", {}, icon("users", 14), "Список администраторов"),
          el("div", { style: { overflow: "auto" } }, table),
          el("hr", { style: { margin: "16px 0", border: 0, borderTop: "1px solid var(--border)" } }),
          el("h3", {}, icon("plus", 14), "Добавить администратора"),
          el("div", { class: "grid cols-3" },
            el("div", { class: "field" }, el("label", {}, "Логин"), newU),
            el("div", { class: "field" }, el("label", {}, "Пароль"), newP),
            el("div", { class: "field" }, el("label", { style: { visibility: "hidden" } }, "—"), addBtn),
          ),
        );
      } catch (err) {
        card.replaceChildren(el("div", { class: "alert bad" }, err.message || "Ошибка"));
      }
    };
    load();
  }

  /* ---------- Page: Account ---------- */
  function pageAccount(root) {
    const card = el("div", { class: "card" });
    const cont = el("div", { class: "grid", style: { gridTemplateColumns: "1fr" } }, card);
    renderShell(root, cont, pageTitle("Аккаунт", "Смена пароля. После смены текущая сессия завершается."));

    const cur = el("input", { class: "input", type: "password", autocomplete: "current-password" });
    const p1  = el("input", { class: "input", type: "password", autocomplete: "new-password", placeholder: "Минимум 8 символов" });
    const p2  = el("input", { class: "input", type: "password", autocomplete: "new-password" });
    const err = el("div", { class: "alert bad hide" });
    const submit = el("button", { class: "btn primary" }, icon("save", 14), "Сохранить пароль");

    submit.addEventListener("click", async () => {
      err.classList.add("hide");
      if (p1.value !== p2.value) { err.textContent = "Пароли не совпадают"; err.classList.remove("hide"); return; }
      if (p1.value.length < 8)   { err.textContent = "Минимум 8 символов";  err.classList.remove("hide"); return; }
      submit.disabled = true;
      try {
        await api.post("/me/password", { current_password: cur.value, new_password: p1.value });
        toast("Пароль обновлён, войдите снова");
        setTimeout(() => boot(), 600);
      } catch (e) {
        err.textContent = e.message || "Ошибка"; err.classList.remove("hide");
      } finally {
        submit.disabled = false;
      }
    });

    card.replaceChildren(
      el("h3", {}, icon("key", 14), "Смена пароля"),
      el("div", { class: "grid cols-3" },
        el("div", { class: "field" }, el("label", {}, "Текущий пароль"), cur),
        el("div", { class: "field" }, el("label", {}, "Новый пароль"), p1),
        el("div", { class: "field" }, el("label", {}, "Повтор"), p2),
      ),
      err,
      el("div", { class: "row", style: { marginTop: "10px" } }, submit),
    );
  }

  /* ---------- Page: FortiVoice ---------- */
  async function pageFortivoice(root) {
    const formCard = el("div", { class: "card" });
    const opCard = el("div", { class: "card" });
    const cont = el("div", { class: "grid", style: { gridTemplateColumns: "1fr" } }, formCard, opCard);
    renderShell(root, cont, pageTitle("FortiVoice",
      "Сверка добавочных номеров с АТС FortiVoice. Только чтение: номера подтягиваются в справочник, дубликаты и конфликты выявляются."));

    formCard.replaceChildren(el("div", { class: "muted" }, "Загрузка…"));
    let cfg;
    try { cfg = await api.get("/fortivoice"); }
    catch (err) {
      formCard.replaceChildren(el("div", { class: "alert bad" }, err.message || "Не удалось загрузить настройки"));
      return;
    }

    const hostIn = el("input", { class: "input", value: cfg.host || "", placeholder: "https://fortivoice.apexbank.corp" });
    const userIn = el("input", { class: "input", value: cfg.user || "", placeholder: "tech_user" });
    const passIn = el("input", { class: "input", type: "password", placeholder: cfg.password_set ? "•••••••• (не менять — оставьте пустым)" : "Пароль" });
    const showPass = el("button", { type: "button", class: "icon-btn", title: "Показать/скрыть" }, icon("eye", 14));
    showPass.addEventListener("click", () => {
      const t = passIn.getAttribute("type") === "password" ? "text" : "password";
      passIn.setAttribute("type", t);
      showPass.replaceChildren(icon(t === "password" ? "eye" : "eyeOff", 14));
    });
    const verifyIn = el("input", { type: "checkbox" }); verifyIn.checked = !!cfg.verify_ssl;
    const enabledIn = el("input", { type: "checkbox" }); enabledIn.checked = !!cfg.enabled;
    const matchNameIn = el("input", { type: "checkbox" }); matchNameIn.checked = cfg.match_by_name !== false;
    const overwriteIn = el("input", { type: "checkbox" }); overwriteIn.checked = cfg.overwrite_ad_phone !== false;

    const saveBtn = el("button", { class: "btn primary" }, icon("save", 14), "Сохранить");
    const testBtn = el("button", { class: "btn" }, icon("flask", 14), "Проверить подключение");
    const syncBtn = el("button", { class: "btn" }, icon("refresh", 14), "Запустить сверку");
    const resultBox = el("div");

    const payload = (withPass) => ({
      host: hostIn.value.trim(),
      user: userIn.value.trim(),
      password: withPass ? (passIn.value || null) : undefined,
      verify_ssl: verifyIn.checked,
      enabled: enabledIn.checked,
      match_by_name: matchNameIn.checked,
      overwrite_ad_phone: overwriteIn.checked,
    });

    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true;
      try {
        const p = payload(true);
        await api.put("/fortivoice", { ...p, password: passIn.value ? passIn.value : null });
        passIn.value = "";
        toast("Сохранено");
      } catch (err) { toast(err.message || "Ошибка сохранения", "bad"); }
      finally { saveBtn.disabled = false; }
    });

    testBtn.addEventListener("click", async () => {
      resultBox.replaceChildren(el("div", { class: "alert warn" }, icon("refresh", 14), "Проверяем…"));
      try {
        const res = await api.post("/fortivoice/test", {
          host: hostIn.value.trim(), user: userIn.value.trim(),
          password: passIn.value || null, verify_ssl: verifyIn.checked,
        });
        if (res.ok) {
          resultBox.replaceChildren(
            el("div", { class: "alert ok" }, icon("check", 14),
              el("div", {},
                el("div", {}, `Подключение успешно. Устройств: ${res.devices_total}, с добавочным: ${res.with_extension}.`),
                (res.sample && res.sample.length)
                  ? el("div", { class: "muted", style: { marginTop: 4 } },
                      "Примеры: " + res.sample.map((s) => `${s.extension} (${s.name || "—"})`).join(", "))
                  : null,
              )
            )
          );
        } else {
          resultBox.replaceChildren(el("div", { class: "alert bad" }, icon("x", 14), res.error || "Ошибка"));
        }
      } catch (err) { resultBox.replaceChildren(el("div", { class: "alert bad" }, icon("x", 14), err.message || "Ошибка")); }
    });

    syncBtn.addEventListener("click", async () => {
      syncBtn.disabled = true;
      resultBox.replaceChildren(el("div", { class: "alert warn" }, icon("refresh", 14), "Сверяем с FortiVoice…"));
      try {
        const res = await api.post("/fortivoice/reconcile");
        const r = res.result || {};
        if (r.status === "success") {
          toast("Сверка выполнена");
          renderResult(r);
        } else {
          resultBox.replaceChildren(el("div", { class: "alert bad" }, icon("x", 14),
            r.error || `Сверка не выполнена (${r.status || "?"})`));
        }
      } catch (err) {
        resultBox.replaceChildren(el("div", { class: "alert bad" }, icon("x", 14), err.message || "Ошибка"));
      } finally { syncBtn.disabled = false; }
    });

    function renderResult(r) {
      resultBox.replaceChildren(
        el("div", { class: "grid cols-4" },
          el("div", { class: "kpi" }, el("div", { class: "label" }, "Устройств"), el("div", { class: "value" }, fmtNumber(r.pulled_devices))),
          el("div", { class: "kpi" }, el("div", { class: "label" }, "Сопоставлено"), el("div", { class: "value" }, fmtNumber(r.matched))),
          el("div", { class: "kpi" }, el("div", { class: "label" }, "Неоднозначных"), el("div", { class: "value" }, fmtNumber(r.ambiguous))),
          el("div", { class: "kpi", style: (r.conflicts > 0 ? { borderColor: "var(--bad-bd)" } : {}) },
            el("div", { class: "label" }, "Конфликтов"), el("div", { class: "value" }, fmtNumber(r.conflicts))),
        ),
        (r.details ? renderConflictDetails(r.details) : null),
      );
    }

    function renderConflictDetails(d) {
      const sections = [];
      const block = (title, rows) => {
        if (!rows || !rows.length) return;
        sections.push(el("h3", { style: { marginTop: "16px" } }, icon("alert", 14), `${title} (${rows.length})`));
        sections.push(el("div", { style: { overflow: "auto", marginTop: "8px" } }, el("table", { class: "table" },
          el("tbody", {}, rows.map((x) => el("tr", {}, el("td", {}, x))))
        )));
      };
      block("Неоднозначные (не назначены)", (d.ambiguous || []).map((a) => `${a.extension} — ${a.name || "?"}: ${a.reason}`));
      block("Сотрудник с несколькими добавочными", (d.duplicate_employee || []).map((c) => `${c.employee}: ${c.extensions.join(", ")} → оставлен ${c.kept}`));
      block("Расхождение AD и FortiVoice", (d.ad_mismatch || []).map((m) => `${m.employee}: AD ${m.ad_phone} ≠ ${m.extension}`));
      block("Добавочные без сотрудника", (d.unmatched_extensions || []).map((u) => `${u.extension} — ${u.name || "—"}`));
      return sections.length ? el("div", {}, ...sections) : null;
    }

    formCard.replaceChildren(
      el("h3", {}, icon("phone", 14), "Подключение к АТС"),
      el("div", { class: "grid cols-2" },
        el("div", { class: "field" }, el("label", {}, "Адрес FortiVoice"), hostIn),
        el("div", { class: "field" }, el("label", {}, "Пользователь (режим REST API)"), userIn),
        el("div", { class: "field" }, el("label", {}, "Пароль"),
          el("div", { class: "row", style: { gap: "8px" } }, passIn, showPass)),
      ),
      el("div", { class: "row", style: { marginTop: "10px", gap: "20px", flexWrap: "wrap" } },
        el("label", { class: "checkbox" }, enabledIn, el("span", {}, "Сверять автоматически после синхронизации AD")),
        el("label", { class: "checkbox" }, matchNameIn, el("span", {}, "Сопоставлять по имени, если номер не совпал")),
        el("label", { class: "checkbox" }, overwriteIn, el("span", {}, "Номер FortiVoice важнее номера AD")),
        el("label", { class: "checkbox" }, verifyIn, el("span", {}, "Проверять TLS-сертификат")),
      ),
      el("div", { class: "alert warn", style: { marginTop: "14px", fontSize: "12px" } }, icon("alert", 12),
        el("div", {}, "На FortiVoice включите REST API: ",
          el("span", { class: "mono" }, "config system global / set rest-api enable"),
          " и у администратора Access mode → REST API.")),
      el("hr", { style: { margin: "18px 0", border: 0, borderTop: "1px solid var(--border)" } }),
      el("div", { class: "row between" },
        el("div", { class: "muted", style: { fontSize: "12px" } }, icon("key", 12), " Пароль шифруется Fernet."),
        el("div", { class: "row" }, testBtn, syncBtn, saveBtn),
      ),
    );

    const last = cfg.last_sync;
    opCard.replaceChildren(
      el("h3", {}, icon("refresh", 14), "Результат сверки"),
      last
        ? el("div", { class: "muted", style: { fontSize: "13px", marginBottom: "6px" } },
            `Последняя сверка: ${fmtDate(last.finished_at || last.started_at)} — `,
            el("span", { class: "badge " + (last.status === "success" ? "ok" : last.status === "error" ? "bad" : "warn") }, last.status),
            last.error_text ? el("div", { class: "muted", style: { marginTop: 4 } }, last.error_text) : null)
        : el("div", { class: "muted", style: { fontSize: "13px" } }, "Сверка ещё не запускалась."),
      resultBox,
    );
    if (last && last.report) renderResult({ ...last.report, matched: last.matched });
  }

  /* ---------- Page: Ring groups ---------- */
  function parseMembers(text) {
    return (text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
      const m = line.match(/^(\S+)\s*(.*)$/);
      const first = m[1];
      const rest = (m[2] || "").trim();
      if (/\d/.test(first)) return { extension: first, label: rest || null };
      return { extension: null, label: line };
    });
  }
  function membersToText(members) {
    return (members || []).map((m) => m.extension ? (m.extension + (m.label ? " " + m.label : "")) : (m.label || "")).join("\n");
  }

  async function pageRingGroups(root) {
    const formCard = el("div", { class: "card" });
    const listCard = el("div", { class: "card" });
    const cont = el("div", { class: "grid", style: { gridTemplateColumns: "1fr" } }, formCard, listCard);
    renderShell(root, cont, pageTitle("Группы дозвона",
      "FortiVoice не отдаёт ring-группы через API — заведите их вручную или импортом CSV. Отображаются на странице справочника."));

    let editingId = null;
    const numberIn = el("input", { class: "input", placeholder: "404" });
    const nameIn = el("input", { class: "input", placeholder: "ITSupport" });
    const typeIn = el("input", { class: "input", placeholder: "Local" });
    const descIn = el("input", { class: "input", placeholder: "Описание (необязательно)" });
    const membersIn = el("textarea", { class: "input", rows: 5, style: { resize: "vertical", fontFamily: "var(--font-mono)" },
      placeholder: "По одному добавочному в строке, напр.:\n6001\n6002 Дежурный\n6003" });
    const saveBtn = el("button", { class: "btn primary" }, icon("save", 14), "Сохранить группу");
    const resetBtn = el("button", { class: "btn ghost" }, icon("x", 14), "Отмена");
    const formTitle = el("h3", {}, icon("plus", 14), "Новая группа");

    const resetForm = () => {
      editingId = null;
      formTitle.replaceChildren(icon("plus", 14), document.createTextNode(" Новая группа"));
      numberIn.value = ""; nameIn.value = ""; typeIn.value = ""; descIn.value = ""; membersIn.value = "";
      resetBtn.style.display = "none";
    };

    const loadForEdit = (g) => {
      editingId = g.id;
      formTitle.replaceChildren(icon("save", 14), document.createTextNode(` Редактирование: ${g.number} — ${g.name}`));
      numberIn.value = g.number || ""; nameIn.value = g.name || "";
      typeIn.value = g.ring_type || ""; descIn.value = g.description || "";
      membersIn.value = membersToText(g.members);
      resetBtn.style.display = "";
      formCard.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    saveBtn.addEventListener("click", async () => {
      const body = {
        number: numberIn.value.trim(),
        name: nameIn.value.trim(),
        ring_type: typeIn.value.trim() || null,
        description: descIn.value.trim() || null,
        members: parseMembers(membersIn.value),
      };
      if (!body.number || !body.name) { toast("Укажите номер и название", "bad"); return; }
      saveBtn.disabled = true;
      try {
        if (editingId) await api.put("/ring-groups/" + editingId, body);
        else await api.post("/ring-groups", body);
        toast("Сохранено");
        resetForm();
        renderList();
      } catch (err) { toast(err.message || "Ошибка", "bad"); }
      finally { saveBtn.disabled = false; }
    });
    resetBtn.addEventListener("click", resetForm);

    // CSV import
    const fileIn = el("input", { type: "file", accept: ".csv", style: { display: "none" } });
    const replaceIn = el("input", { type: "checkbox" });
    const importBtn = el("button", { class: "btn" }, icon("upload", 14), "Импорт CSV");
    importBtn.addEventListener("click", () => fileIn.click());
    fileIn.addEventListener("change", async () => {
      const f = fileIn.files && fileIn.files[0];
      if (!f) return;
      const fd = new FormData();
      fd.append("file", f);
      fd.append("replace", replaceIn.checked ? "true" : "false");
      try {
        const r = await fetch("/admin/api/ring-groups/import-csv", { method: "POST", credentials: "include", body: fd });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.detail || `Ошибка импорта (HTTP ${r.status})`);
        toast(`Импорт: создано ${data.created}, обновлено ${data.updated}`);
        renderList();
      } catch (err) { toast(err.message || "Ошибка импорта", "bad"); }
      finally { fileIn.value = ""; }
    });

    formCard.replaceChildren(
      formTitle,
      el("div", { class: "grid cols-4" },
        el("div", { class: "field" }, el("label", {}, "Номер"), numberIn),
        el("div", { class: "field" }, el("label", {}, "Название"), nameIn),
        el("div", { class: "field" }, el("label", {}, "Тип"), typeIn),
        el("div", { class: "field" }, el("label", {}, "Описание"), descIn),
      ),
      el("div", { class: "field", style: { marginTop: "10px" } }, el("label", {}, "Участники (добавочные)"), membersIn),
      el("hr", { style: { margin: "16px 0", border: 0, borderTop: "1px solid var(--border)" } }),
      el("div", { class: "row between" },
        el("div", { class: "row", style: { gap: "10px" } },
          importBtn,
          el("label", { class: "checkbox" }, replaceIn, el("span", {}, "Заменить все при импорте")),
          fileIn,
        ),
        el("div", { class: "row" }, resetBtn, saveBtn),
      ),
      el("div", { class: "muted", style: { fontSize: "12px", marginTop: "10px" } },
        "CSV: колонки ", el("span", { class: "mono" }, "number,name,type,members"),
        " — участники через пробел/запятую/точку с запятой."),
    );
    resetBtn.style.display = "none";

    async function renderList() {
      listCard.replaceChildren(el("div", { class: "muted" }, "Загрузка…"));
      let items;
      try { items = (await api.get("/ring-groups")).items; }
      catch (err) { listCard.replaceChildren(el("div", { class: "alert bad" }, err.message || "Ошибка")); return; }

      if (!items.length) {
        listCard.replaceChildren(el("h3", {}, icon("grid", 14), "Группы"),
          el("div", { class: "muted", style: { fontSize: "13px" } }, "Пока нет ни одной группы."));
        return;
      }
      const rows = items.map((g) => {
        const memberChips = el("div", { class: "row", style: { gap: "6px", flexWrap: "wrap" } },
          g.members.slice(0, 30).map((m) =>
            el("span", { class: "badge " + (m.employee ? "ok" : "warn"), title: m.extension || "" },
              m.employee ? m.employee.name : (m.label || m.extension || "?"))));
        const editBtn = el("button", { class: "btn", onclick: () => loadForEdit(g) }, icon("save", 13), "Изм.");
        const delBtn = el("button", { class: "btn danger", onclick: async () => {
          if (!confirm(`Удалить группу ${g.number} — ${g.name}?`)) return;
          try { await api.del("/ring-groups/" + g.id); toast("Удалено"); renderList(); }
          catch (err) { toast(err.message || "Ошибка", "bad"); }
        } }, icon("trash", 13));
        return el("div", { class: "rg-admin-row" },
          el("div", { class: "rg-admin-head" },
            el("span", { class: "rg-admin-num" }, g.number),
            el("div", { style: { minWidth: 0, flex: 1 } },
              el("div", { class: "rg-admin-name" }, g.name,
                g.ring_type ? el("span", { class: "badge", style: { marginLeft: "8px" } }, g.ring_type) : null),
              el("div", { class: "muted", style: { fontSize: "12px" } },
                `${g.matched_count}/${g.member_count} сопоставлено · источник: ${g.source}`)),
            el("div", { class: "row" }, editBtn, delBtn)),
          memberChips,
        );
      });
      listCard.replaceChildren(el("h3", {}, icon("grid", 14), `Группы (${items.length})`), ...rows);
    }

    renderList();
  }

  /* ---------- Router ---------- */
  function renderPage(root) {
    switch (state.page) {
      case "dashboard":  return pageDashboard(root);
      case "ad":         return pageAD(root);
      case "fortivoice": return pageFortivoice(root);
      case "sync":       return pageSync(root);
      case "duplicates": return pageDuplicates(root);
      case "ringgroups": return pageRingGroups(root);
      case "branding":   return pageBranding(root);
      case "users":      return pageUsers(root);
      case "account":    return pageAccount(root);
      default:           return pageDashboard(root);
    }
  }

  /* ---------- Boot ---------- */
  async function boot() {
    const root = document.getElementById("root");
    try {
      const st = await api.get("/status");
      state.needsSetup = !!st.needs_setup;
    } catch {
      state.needsSetup = false;
    }

    if (state.needsSetup) {
      return renderSetup(root);
    }

    try {
      state.user = await api.get("/me");
    } catch {
      state.user = null;
      return renderLogin(root);
    }
    renderPage(root);
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
