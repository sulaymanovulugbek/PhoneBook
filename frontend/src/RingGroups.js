import React, { useMemo, useState } from "react";
import { useLang } from "./i18n";
import { buildHaystack, matchHaystack } from "./translit";
import { TeamIcon, PhoneIcon, SearchIcon } from "./icons";

function initials(name) {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts[1] ? parts[1][0] : "")).toUpperCase();
}

function RingGroupCard({ group, onPickEmployee }) {
  const { t } = useLang();
  return (
    <div className="ab-rg-card">
      <div className="ab-rg-head">
        <span className="ab-rg-num" title={t("ringGroups")}>{group.number}</span>
        <div className="ab-rg-titleWrap">
          <div className="ab-rg-name" title={group.name}>{group.name}</div>
          <div className="ab-rg-meta">
            {group.ring_type && <span className="ab-rg-chip">{group.ring_type}</span>}
            <span className="ab-rg-membCount">
              <TeamIcon size={12} /> {group.matched_count}/{group.member_count}
            </span>
          </div>
        </div>
      </div>

      {group.description ? <div className="ab-rg-desc">{group.description}</div> : null}

      <div className="ab-rg-members">
        {group.members.length === 0 ? (
          <div className="ab-rg-emptyMembers">—</div>
        ) : (
          group.members.map((m, i) => {
            const emp = m.employee;
            const name = emp?.name || m.label || t("notInDirectory");
            const sub = emp ? (emp.title || emp.department || "") : (m.label ? "" : t("notInDirectory"));
            const ext = m.extension || emp?.phone || "";
            return (
              <button
                key={i}
                type="button"
                className={`ab-rg-member ${emp ? "" : "is-unmatched"}`}
                disabled={!emp}
                onClick={() => emp && onPickEmployee(emp)}
                title={emp ? name : `${name}${ext ? " · " + ext : ""}`}
              >
                <span className="ab-rg-ava">{emp ? initials(emp.name) : "?"}</span>
                <span className="ab-rg-mbody">
                  <span className="ab-rg-mname">{name}</span>
                  {sub ? <span className="ab-rg-msub">{sub}</span> : null}
                </span>
                {ext ? (
                  <span className="ab-rg-mext"><PhoneIcon size={12} /> {ext}</span>
                ) : null}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export default function RingGroups({ groups, loading, onPickEmployee }) {
  const { t } = useLang();
  const [q, setQ] = useState("");

  const filtered = useMemo(() => {
    const query = q.trim();
    if (!query) return groups;
    return groups.filter((g) => {
      const hay = buildHaystack(
        [g.number, g.name, g.ring_type, g.description,
         ...g.members.map((m) => `${m.extension || ""} ${m.employee?.name || m.label || ""}`)]
          .filter(Boolean)
          .join(" ")
      );
      return matchHaystack(hay, query);
    });
  }, [groups, q]);

  return (
    <div className="ab-rg-wrap">
      <div className="ab-rg-toolbar">
        <div className="ab-input">
          <SearchIcon size={16} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("searchGroups")}
          />
        </div>
        <span className="ab-rg-total">{filtered.length}</span>
      </div>

      {loading ? (
        <div className="ab-rg-grid">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="ab-skel-card" style={{ height: 150 }} />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="ab-empty" style={{ padding: "48px 10px" }}>
          <div className="ab-emptyIcon"><TeamIcon size={30} /></div>
          <div className="ab-emptyHint">{q ? t("nothing") : t("noGroups")}</div>
        </div>
      ) : (
        <div className="ab-rg-grid">
          {filtered.map((g) => (
            <RingGroupCard key={g.id} group={g} onPickEmployee={onPickEmployee} />
          ))}
        </div>
      )}
    </div>
  );
}
