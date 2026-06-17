import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useLang } from "./i18n";
import {
  SearchIcon, UserIcon, BuildingIcon, PhoneIcon, StarIcon,
} from "./icons";
// Note: mobile column intentionally removed from the table.
import {
  buildHaystack, matchHaystack, canonPhone, highlightSegments,
} from "./translit";

/* =========================
   Helpers
   ========================= */

const norm = (v) => String(v ?? "").trim();
const clip = (s, n = 56) => {
  const t = norm(s);
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};
const initials = (name = "") =>
  norm(name).split(/\s+/).filter(Boolean).slice(0, 2)
    .map((x) => x[0]?.toUpperCase()).join("") || "A";

const keyOf = (e) => String(e?.id ?? e?.email ?? e?.name ?? "");

/* Highlighted text */
function Marked({ text, query }) {
  const segs = useMemo(() => highlightSegments(text, query), [text, query]);
  return (
    <>
      {segs.map((s, i) =>
        s.match ? <mark className="ab-mark" key={i}>{s.text}</mark> : <React.Fragment key={i}>{s.text}</React.Fragment>
      )}
    </>
  );
}

/* =========================
   Popular (per-user)
   ========================= */
const POP_KEY = "ab_popular_v3";
const POP_MAX = 60;

function loadPopular() {
  try {
    const raw = localStorage.getItem(POP_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function savePopular(arr) {
  try { localStorage.setItem(POP_KEY, JSON.stringify(arr.slice(0, POP_MAX))); } catch {}
}
function bumpPopular(item) {
  const now = Date.now();
  const list = loadPopular();
  const idx = list.findIndex((x) => x.type === item.type && x.key === item.key);
  let next;
  if (idx >= 0) {
    const updated = { ...list[idx], ...item, count: (list[idx].count || 0) + 1, last: now };
    next = [updated, ...list.slice(0, idx), ...list.slice(idx + 1)];
  } else {
    next = [{ ...item, count: 1, last: now }, ...list];
  }
  savePopular(next);
}

/* =========================
   Pagination
   ========================= */
function calcAutoPageSize() {
  const h = window?.innerHeight || 900;
  return Math.max(20, Math.floor((h - 320) / 56));
}

/* =========================
   Sorting
   ========================= */
function compareBy(a, b, key) {
  if (key === "is_enabled") {
    const A = a.is_enabled ? 1 : 0;
    const B = b.is_enabled ? 1 : 0;
    return B - A;
  }
  const A = String(a?.[key] ?? "").toLowerCase();
  const B = String(b?.[key] ?? "").toLowerCase();
  return A.localeCompare(B, "ru", { numeric: true });
}

/* =========================
   Component
   ========================= */
export default function EmployeesGrid({
  loading,
  data,
  allEmployees,
  departments,
  selectedDeptKey,
  selectedDeptLabel,
  onPickDepartment,
  onPickEmployee,
}) {
  const { t } = useLang();

  const [q, setQ] = useState("");
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);

  const [sortKey, setSortKey] = useState("name");
  const [sortDir, setSortDir] = useState("asc");

  const inputRef = useRef(null);
  const suggestRef = useRef(null);
  const blurTimerRef = useRef(null);

  const [page, setPage] = useState(1);
  const [pageSizeMode, setPageSizeMode] = useState("auto");
  const [autoPageSize, setAutoPageSize] = useState(calcAutoPageSize());

  useEffect(() => {
    const onResize = () => setAutoPageSize(calcAutoPageSize());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  useEffect(() => () => { if (blurTimerRef.current) clearTimeout(blurTimerRef.current); }, []);
  useEffect(() => { setPage(1); }, [selectedDeptKey, data?.length, q]);

  /* =========================
     Indexed haystacks
     ========================= */
  const empIndex = useMemo(() => {
    const pool = Array.isArray(allEmployees) ? allEmployees : [];
    return pool.map((e) => ({
      emp: e,
      haystack: buildHaystack(e.name, e.title, e.department, e.email, e.ou_path),
      phoneCanon: [canonPhone(e.phone), canonPhone(e.mobile)].filter(Boolean).join(" "),
    }));
  }, [allEmployees]);

  const deptIndex = useMemo(() => {
    const list = Array.isArray(departments) ? departments : [];
    return list
      .filter((d) => d && d.key !== "__all__")
      .map((d) => ({
        key: d.key, label: d.label, count: d.count,
        haystack: d.haystack || buildHaystack(d.label),
      }));
  }, [departments]);

  /* Per-row index for the currently-visible dataset (OU + dept filtered) */
  const dataIndex = useMemo(() => {
    return (data || []).map((e) => ({
      emp: e,
      haystack: buildHaystack(e.name, e.title, e.department, e.email, e.ou_path),
      phoneCanon: [canonPhone(e.phone), canonPhone(e.mobile)].filter(Boolean).join(" "),
    }));
  }, [data]);

  /* =========================
     Live filter — the search box filters the TABLE, not just suggestions
     ========================= */
  const hasQuery = q.trim().length > 0 || canonPhone(q).length > 0;

  const filtered = useMemo(() => {
    if (!hasQuery) return data || [];
    const qPhone = canonPhone(q);
    const out = [];
    for (const it of dataIndex) {
      let hit = false;
      if (q.trim() && matchHaystack(it.haystack, q)) hit = true;
      else if (qPhone && qPhone.length >= 2 && it.phoneCanon.includes(qPhone)) hit = true;
      if (hit) out.push(it.emp);
    }
    return out;
  }, [data, dataIndex, q, hasQuery]);

  /* =========================
     Sorting
     ========================= */
  const sorted = useMemo(() => {
    if (!filtered.length) return filtered;
    const arr = [...filtered];
    arr.sort((a, b) => {
      const cmp = compareBy(a, b, sortKey);
      return sortDir === "asc" ? cmp : -cmp;
    });
    return arr;
  }, [filtered, sortKey, sortDir]);

  /* =========================
     Suggestions (dropdown)
     ========================= */
  const suggestions = useMemo(() => {
    if (!hasQuery) return { emps: [], depts: [], phones: [] };
    const qPhone = canonPhone(q);

    const emps = [];
    for (const item of empIndex) {
      let hit = false;
      if (q.trim() && matchHaystack(item.haystack, q)) hit = true;
      if (qPhone && qPhone.length >= 2 && item.phoneCanon.includes(qPhone)) hit = true;
      if (hit) emps.push(item.emp);
      if (emps.length >= 8) break;
    }

    const depts = [];
    if (q.trim()) {
      for (const d of deptIndex) {
        if (matchHaystack(d.haystack, q)) depts.push(d);
        if (depts.length >= 6) break;
      }
    }

    const phones = [];
    if (qPhone && qPhone.length >= 3) {
      const seen = new Set();
      for (const item of empIndex) {
        for (const p of [item.emp.phone, item.emp.mobile]) {
          const pc = canonPhone(p);
          if (pc && pc.includes(qPhone) && !seen.has(pc)) {
            seen.add(pc);
            phones.push({ phone: p, emp: item.emp });
          }
          if (phones.length >= 6) break;
        }
        if (phones.length >= 6) break;
      }
    }

    return { emps, depts, phones };
  }, [q, hasQuery, empIndex, deptIndex]);

  const flatSuggestions = useMemo(() => {
    const out = [];
    suggestions.depts.forEach((d) => out.push({ kind: "department", payload: d }));
    suggestions.emps.forEach((e) => out.push({ kind: "employee", payload: e }));
    suggestions.phones.forEach((p) => out.push({ kind: "phone", payload: p }));
    return out;
  }, [suggestions]);

  const popularList = useMemo(() => {
    const list = loadPopular();
    const empByKey = new Map(empIndex.map((it) => [keyOf(it.emp), it.emp]));
    const deptByKey = new Map(deptIndex.map((d) => [d.key, d]));
    const filteredP = list.filter((x) => {
      if (x.type === "employee") return empByKey.has(String(x.key));
      if (x.type === "department") return deptByKey.has(String(x.key));
      if (x.type === "phone") return true;
      return false;
    });
    filteredP.sort((a, b) => {
      const dc = (b.count || 0) - (a.count || 0);
      if (dc !== 0) return dc;
      return (b.last || 0) - (a.last || 0);
    });
    return filteredP.slice(0, 6);
  }, [empIndex, deptIndex]);

  const handlePick = useCallback((item) => {
    if (!item) return;
    if (item.kind === "employee" || item.type === "employee") {
      const emp = item.payload || empIndex.find((x) => keyOf(x.emp) === item.key)?.emp;
      if (!emp) return;
      bumpPopular({
        type: "employee", key: keyOf(emp),
        label: emp.name || "—",
        sub: clip(emp.title || emp.department || emp.email, 60),
      });
      setSuggestOpen(false);
      setQ("");
      onPickEmployee?.(emp);
      return;
    }
    if (item.kind === "department" || item.type === "department") {
      const d = item.payload || deptIndex.find((x) => x.key === item.key);
      if (!d) return;
      bumpPopular({ type: "department", key: d.key, label: d.label, sub: t("department") });
      setSuggestOpen(false);
      setQ("");
      onPickDepartment?.(d.key);
      return;
    }
    if (item.kind === "phone" || item.type === "phone") {
      const p = item.payload?.phone || item.label;
      const emp = item.payload?.emp;
      bumpPopular({ type: "phone", key: canonPhone(p), label: String(p), sub: t("phoneShort") });
      if (emp) { setSuggestOpen(false); setQ(""); onPickEmployee?.(emp); }
      else { setQ(String(p)); }
    }
  }, [empIndex, deptIndex, onPickEmployee, onPickDepartment, t]);

  const onKeyDown = useCallback((e) => {
    if (!suggestOpen) return;
    const hasQ = q.trim().length > 0 || canonPhone(q).length > 0;
    const flat = hasQ ? flatSuggestions : popularList;
    if (e.key === "ArrowDown") { e.preventDefault(); setActiveIdx((i) => Math.min(flat.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIdx((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter") {
      if (activeIdx >= 0 && flat[activeIdx]) { e.preventDefault(); handlePick(flat[activeIdx]); }
      else if (flat.length > 0) { e.preventDefault(); handlePick(flat[0]); }
    } else if (e.key === "Escape") {
      e.preventDefault(); setSuggestOpen(false); inputRef.current?.blur();
    }
  }, [suggestOpen, flatSuggestions, popularList, activeIdx, handlePick, q]);

  const onFocus = () => {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    setSuggestOpen(true);
  };
  const onBlur = () => {
    blurTimerRef.current = setTimeout(() => setSuggestOpen(false), 140);
  };
  useEffect(() => { setActiveIdx(-1); }, [q]);

  /* =========================
     Pagination
     ========================= */
  const effectivePageSize = pageSizeMode === "auto" ? autoPageSize : Number(pageSizeMode) || autoPageSize;
  const total = sorted.length;
  const pages = Math.max(1, Math.ceil(total / effectivePageSize));
  const pageSafe = Math.min(page, pages);
  const pagedData = useMemo(() => {
    const start = (pageSafe - 1) * effectivePageSize;
    return sorted.slice(start, start + effectivePageSize);
  }, [sorted, pageSafe, effectivePageSize]);

  const goPage = (p) => setPage(Math.min(Math.max(1, p), pages));
  const pageButtons = useMemo(() => {
    const arr = [];
    const from = Math.max(1, pageSafe - 2);
    const to = Math.min(pages, pageSafe + 2);
    if (from > 1) arr.push(1);
    if (from > 2) arr.push("…");
    for (let i = from; i <= to; i++) arr.push(i);
    if (to < pages - 1) arr.push("…");
    if (to < pages) arr.push(pages);
    return arr;
  }, [pageSafe, pages]);

  const showSuggest = suggestOpen && (hasQuery || popularList.length > 0);

  const toggleSort = (key) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(key); setSortDir("asc"); }
  };

  const sortArrow = (key) => {
    if (sortKey !== key) return null;
    return <span className="ab-sortArrow">▾</span>;
  };

  const onClickRow = (emp) => {
    bumpPopular({
      type: "employee", key: keyOf(emp),
      label: emp.name || "—",
      sub: clip(emp.title || emp.department, 60),
    });
    onPickEmployee?.(emp);
  };

  return (
    <div className="ab-gridPage">
      {/* TOP — search + KPI */}
      <div className="ab-gridTop">
        <div className="ab-searchWrap">
          <div className="ab-input">
            <SearchIcon size={16} />
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onFocus={onFocus}
              onBlur={onBlur}
              onKeyDown={onKeyDown}
              placeholder={t("search")}
              aria-label={t("search")}
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          {showSuggest && (
            <div className="ab-suggest" ref={suggestRef}>
              <div className="ab-suggestScroll">
                {!hasQuery && popularList.length > 0 && (
                  <>
                    <div className="ab-suggestTitle"><StarIcon size={11} /> {t("popular")}</div>
                    {popularList.map((it, i) => (
                      <button
                        key={`${it.type}:${it.key}`}
                        type="button"
                        className={`ab-suggestItem ${activeIdx === i ? "is-active" : ""}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setActiveIdx(i)}
                        onClick={() => handlePick(it)}
                      >
                        <span className="ab-suggestIcon">
                          {it.type === "employee"   ? <UserIcon size={14} /> :
                           it.type === "department" ? <BuildingIcon size={14} /> :
                                                      <PhoneIcon size={14} />}
                        </span>
                        <span className="ab-suggestMain">
                          {it.label}
                          {it.sub && <span className="ab-suggestSub">· {it.sub}</span>}
                        </span>
                        <span className="ab-suggestSide">
                          {it.type === "employee"   ? t("employee") :
                           it.type === "department" ? t("department") :
                                                      t("phoneShort")}
                        </span>
                      </button>
                    ))}
                  </>
                )}

                {hasQuery && suggestions.depts.length > 0 && (
                  <>
                    <div className="ab-suggestTitle">{t("suggestDept")}</div>
                    {suggestions.depts.map((d, i) => (
                      <button
                        key={`d:${d.key}`}
                        type="button"
                        className={`ab-suggestItem ${activeIdx === i ? "is-active" : ""}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setActiveIdx(i)}
                        onClick={() => handlePick({ kind: "department", payload: d })}
                      >
                        <span className="ab-suggestIcon"><BuildingIcon size={14} /></span>
                        <span className="ab-suggestMain">
                          <Marked text={d.label} query={q} />
                          <span className="ab-suggestSub">· {d.count}</span>
                        </span>
                        <span className="ab-suggestSide">{t("department")}</span>
                      </button>
                    ))}
                  </>
                )}

                {hasQuery && suggestions.emps.length > 0 && (
                  <>
                    <div className="ab-suggestTitle">{t("suggestEmp")}</div>
                    {suggestions.emps.map((e, i) => {
                      const idx = suggestions.depts.length + i;
                      return (
                        <button
                          key={`e:${keyOf(e)}`}
                          type="button"
                          className={`ab-suggestItem ${activeIdx === idx ? "is-active" : ""}`}
                          onMouseDown={(ev) => ev.preventDefault()}
                          onMouseEnter={() => setActiveIdx(idx)}
                          onClick={() => handlePick({ kind: "employee", payload: e })}
                        >
                          <span className="ab-suggestIcon"><UserIcon size={14} /></span>
                          <span className="ab-suggestMain">
                            <Marked text={e.name || "—"} query={q} />
                            <span className="ab-suggestSub">
                              · <Marked text={clip(e.title || e.department || e.email, 60)} query={q} />
                            </span>
                          </span>
                          <span className="ab-suggestSide">{t("employee")}</span>
                        </button>
                      );
                    })}
                  </>
                )}

                {hasQuery && suggestions.phones.length > 0 && (
                  <>
                    <div className="ab-suggestTitle">{t("suggestPhone")}</div>
                    {suggestions.phones.map((p, i) => {
                      const idx = suggestions.depts.length + suggestions.emps.length + i;
                      return (
                        <button
                          key={`p:${i}-${canonPhone(p.phone)}`}
                          type="button"
                          className={`ab-suggestItem ${activeIdx === idx ? "is-active" : ""}`}
                          onMouseDown={(ev) => ev.preventDefault()}
                          onMouseEnter={() => setActiveIdx(idx)}
                          onClick={() => handlePick({ kind: "phone", payload: p })}
                        >
                          <span className="ab-suggestIcon"><PhoneIcon size={14} /></span>
                          <span className="ab-suggestMain">
                            <Marked text={p.phone} query={q} />
                            {p.emp?.name && <span className="ab-suggestSub">· {p.emp.name}</span>}
                          </span>
                          <span className="ab-suggestSide">{t("phoneShort")}</span>
                        </button>
                      );
                    })}
                  </>
                )}

                {hasQuery &&
                  suggestions.depts.length === 0 &&
                  suggestions.emps.length === 0 &&
                  suggestions.phones.length === 0 && (
                    <div className="ab-suggestTitle" style={{ textAlign: "center", padding: "20px", justifyContent: "center" }}>
                      {t("nothing")}
                    </div>
                  )}
              </div>
            </div>
          )}
        </div>

        <div className="ab-kpi">
          <span className="ab-kpiLabel">{t("found")}</span>
          <span className="ab-kpiValue">{total}</span>
        </div>
      </div>

      {/* TITLE */}
      <div className="ab-sectionTitleRow">
        <div className="ab-sectionTitle">
          <span className="ab-titleDot" />
          {selectedDeptLabel || t("all")}
        </div>
      </div>

      {/* TABLE */}
      <div className="ab-tableWrap">
        {loading ? (
          <table className="ab-table">
            <tbody>
              {Array.from({ length: 10 }).map((_, i) => (
                <tr key={i}><td className="ab-skel-row" colSpan={6}></td></tr>
              ))}
            </tbody>
          </table>
        ) : pagedData.length === 0 ? (
          <div className="ab-empty">
            <div className="ab-emptyIcon"><UserIcon size={26} /></div>
            <div className="ab-emptyTitle">{t("noEmployees")}</div>
            <div className="ab-emptyHint">{t("noEmployeesHint")}</div>
          </div>
        ) : (
          <table className="ab-table">
            <thead>
              <tr>
                <th
                  className={sortKey === "name" ? `is-sorted ${sortDir}` : ""}
                  onClick={() => toggleSort("name")}
                >
                  {t("suggestEmp")}{sortArrow("name")}
                </th>
                <th
                  className={sortKey === "department" ? `is-sorted ${sortDir}` : ""}
                  onClick={() => toggleSort("department")}
                >
                  {t("dept")}{sortArrow("department")}
                </th>
                <th
                  className={sortKey === "phone" ? `is-sorted ${sortDir}` : ""}
                  onClick={() => toggleSort("phone")}
                  style={{ width: 110 }}
                >
                  {t("intPhone")}{sortArrow("phone")}
                </th>
                <th
                  className={sortKey === "email" ? `is-sorted ${sortDir}` : ""}
                  onClick={() => toggleSort("email")}
                >
                  Email{sortArrow("email")}
                </th>
                <th
                  className={sortKey === "is_enabled" ? `is-sorted ${sortDir}` : ""}
                  onClick={() => toggleSort("is_enabled")}
                  style={{ width: 110, textAlign: "right" }}
                >
                  {sortArrow("is_enabled")}
                </th>
              </tr>
            </thead>
            <tbody>
              {pagedData.map((emp) => (
                <tr
                  key={keyOf(emp) || Math.random()}
                  onClick={() => onClickRow(emp)}
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClickRow(emp); } }}
                >
                  <td>
                    <div className="ab-rowEmp">
                      <div className="ab-rowAvatar">{initials(emp.name)}</div>
                      <div className="ab-rowNameWrap">
                        <div className="ab-rowName"><Marked text={emp.name || "—"} query={q} /></div>
                        <div className="ab-rowRole"><Marked text={emp.title || "—"} query={q} /></div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="ab-cellDept" title={emp.department || ""}>
                      <Marked text={emp.department || "—"} query={q} />
                    </div>
                  </td>
                  <td>
                    <div className="ab-cellPhone">
                      <Marked text={emp.phone || "—"} query={q} />
                      {emp.phone_inherited && (
                        <span
                          title={
                            emp.phone_inherited_from === "manager"
                              ? "Номер руководителя"
                              : "Номер департамента"
                          }
                          style={{
                            marginLeft: 6,
                            fontSize: 9,
                            fontWeight: 800,
                            letterSpacing: "0.06em",
                            color: "var(--accent)",
                            textTransform: "uppercase",
                            padding: "1px 4px",
                            borderRadius: 4,
                            background: "var(--accent-soft)",
                          }}
                        >
                          {emp.phone_inherited_from === "manager" ? "рук." : "деп."}
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    <div className="ab-cellEmail" title={emp.email || ""}>
                      {emp.email ? <Marked text={emp.email} query={q} /> : <span style={{ color: "var(--muted)" }}>—</span>}
                    </div>
                  </td>
                  <td className="ab-cellStatus">
                    <span className={`ab-badge ${emp.is_enabled ? "ab-badge--ok" : "ab-badge--bad"}`}>
                      {emp.is_enabled ? t("active") : t("disabled")}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* PAGINATION */}
      {total > 0 && (
        <div className="ab-pagerBar">
          <div className="ab-pageSize">
            <span className="ab-pageSizeLabel">{t("showing")}</span>
            <select
              className="ab-pageSizeSelect"
              value={pageSizeMode}
              onChange={(e) => { setPageSizeMode(e.target.value); setPage(1); }}
            >
              <option value="auto">{t("auto")}</option>
              <option value="20">20</option>
              <option value="40">40</option>
              <option value="80">80</option>
              <option value="200">200</option>
            </select>
          </div>

          <div className="ab-pager">
            <button className="ab-pageBtn" type="button" onClick={() => goPage(pageSafe - 1)} disabled={pageSafe <= 1}>‹</button>
            {pageButtons.map((x, idx) =>
              x === "…" ? (
                <span key={`dots:${idx}`} className="ab-pageDots">…</span>
              ) : (
                <button
                  key={`p:${x}`}
                  className={`ab-pageNum ${pageSafe === x ? "is-active" : ""}`}
                  type="button"
                  onClick={() => goPage(x)}
                >
                  {x}
                </button>
              )
            )}
            <button className="ab-pageBtn" type="button" onClick={() => goPage(pageSafe + 1)} disabled={pageSafe >= pages}>›</button>
          </div>

          <div className="ab-pagerInfo">
            {Math.min((pageSafe - 1) * effectivePageSize + 1, total)}–
            {Math.min(pageSafe * effectivePageSize, total)} {t("of")} {total}
          </div>
        </div>
      )}
    </div>
  );
}
