import React, { useMemo, useState, useCallback } from "react";
import { Drawer } from "antd";
import { useLang } from "./i18n";
import {
  PhoneIcon, MailIcon, CheckIcon, TeamIcon,
} from "./icons";

const initials = (name = "") =>
  String(name).trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((x) => x[0]?.toUpperCase()).join("") || "A";

const keyOf = (e) => String(e?.id ?? e?.email ?? e?.name ?? "");

function CopyField({ value, icon, fallback = "—" }) {
  const [copied, setCopied] = useState(false);
  const onCopy = useCallback(async () => {
    if (!value) return;
    try { await navigator.clipboard.writeText(String(value)); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = String(value);
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch {}
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1300);
  }, [value]);

  if (!value) return <div className="ab-fieldVal">{fallback}</div>;

  return (
    <button type="button" className="ab-chip" onClick={onCopy} title="Copy">
      <span className={`ab-chip-icon ${copied ? "is-ok" : ""}`}>
        {copied ? <CheckIcon size={12} /> : icon}
      </span>
      <span className="ab-chip-text">{value}</span>
    </button>
  );
}

export default function EmployeeDrawer({
  open,
  employee,
  allEmployees,
  onClose,
  onPickEmployee,
}) {
  const { t } = useLang();

  const colleagues = useMemo(() => {
    if (!employee || !Array.isArray(allEmployees)) return [];
    const dept = (employee.department || "").trim();
    if (!dept) return [];
    const selfKey = keyOf(employee);
    return allEmployees
      .filter((e) => (e.department || "").trim() === dept && keyOf(e) !== selfKey)
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ru"));
  }, [employee, allEmployees]);

  const managerEmp = useMemo(() => {
    if (!employee?.manager || !Array.isArray(allEmployees)) return null;
    const target = String(employee.manager).trim().toLowerCase();
    if (!target) return null;
    return allEmployees.find((e) => String(e.name || "").trim().toLowerCase() === target) || null;
  }, [employee, allEmployees]);

  const colleaguesShown = colleagues;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      placement="right"
      width={480}
      rootClassName="ab-empDrawer"
      destroyOnClose
      maskClosable
      keyboard
    >
      {employee && (
        <>
          <div className="ab-drawerCard anim-in">
            <div className="ab-drawerHeader">
              <div className="ab-drawerAvatar">
                {initials(employee.name)}
              </div>
              <div className="ab-drawerTitle">
                <div className="ab-drawerName">{employee.name || "—"}</div>
                <div className="ab-drawerRole">{employee.title || t("role")}</div>
              </div>
              <span className={`ab-badge ${employee.is_enabled ? "ab-badge--ok" : "ab-badge--bad"}`}>
                {employee.is_enabled ? t("active") : t("disabled")}
              </span>
            </div>

            <div className="ab-actionsRow">
              {employee.phone && (
                <a className="ab-actionBtn" href={`tel:${employee.phone}`}>
                  <PhoneIcon size={13} /> {t("callBtn")}
                </a>
              )}
              {employee.email && (
                <a className="ab-actionBtn" href={`mailto:${employee.email}`}>
                  <MailIcon size={13} /> {t("emailBtn")}
                </a>
              )}
            </div>

            <div className="ab-drawerGrid">
              <div className="ab-field">
                <div className="ab-fieldLabel">{t("dept")}</div>
                <div className="ab-fieldVal">{employee.department || "—"}</div>
              </div>
              <div className="ab-field">
                <div className="ab-fieldLabel">
                  {t("intPhone")}
                  {employee.phone_inherited && (
                    <span style={{ marginLeft: 6, color: "var(--accent)", fontWeight: 700 }}>
                      · {employee.phone_inherited_from === "manager" ? "от руководителя" : "от департамента"}
                    </span>
                  )}
                </div>
                <CopyField value={employee.phone} icon={<PhoneIcon size={12} />} />
              </div>
              <div className="ab-field">
                <div className="ab-fieldLabel">{t("email")}</div>
                <CopyField value={employee.email} icon={<MailIcon size={12} />} />
              </div>
              {employee.manager && (
                <div className="ab-field ab-field--full">
                  <div className="ab-fieldLabel">{t("manager")}</div>
                  <div className="ab-fieldVal">
                    {managerEmp ? (
                      <button
                        type="button"
                        className="ab-managerLink"
                        onClick={() => onPickEmployee?.(managerEmp)}
                      >
                        <span className="ab-managerAvatar">
                          {initials(managerEmp.name)}
                        </span>
                        <span className="ab-managerName">{managerEmp.name}</span>
                        {managerEmp.title && (
                          <span className="ab-managerRole"> · {managerEmp.title}</span>
                        )}
                      </button>
                    ) : (
                      <span>{employee.manager}</span>
                    )}
                  </div>
                </div>
              )}
              <div className="ab-field ab-field--full">
                <div className="ab-fieldLabel">{t("ouPath")}</div>
                <div className="ab-fieldVal">{employee.ou_path || "—"}</div>
              </div>
            </div>
          </div>

          {colleaguesShown.length > 0 && (
            <div className="ab-colleagues anim-in">
              <div className="ab-colleaguesTitle">
                <TeamIcon size={14} />
                <span>{t("colleagues")}</span>
                <span className="ab-colleaguesCount">{colleagues.length}</span>
              </div>
              <div className="ab-colleaguesList">
                {colleaguesShown.map((c) => {
                  const phone = c.phone || c.mobile || "";
                  return (
                    <button
                      key={keyOf(c)}
                      type="button"
                      className="ab-colleagueItem"
                      onClick={() => onPickEmployee?.(c)}
                      title={c.name}
                    >
                      <div className="ab-colleagueAvatar">{initials(c.name)}</div>
                      <div className="ab-colleagueMain">
                        <div className="ab-colleagueName">{c.name || "—"}</div>
                        <div className="ab-colleagueRole">
                          {c.title || c.department || "—"}
                        </div>
                      </div>
                      <div className={`ab-colleaguePhone ${c.phone_inherited ? "inherited" : ""}`}>
                        {phone || "—"}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </Drawer>
  );
}
