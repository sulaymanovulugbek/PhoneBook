import React, { useEffect, useRef, useState } from "react";
import defaultLogo from "./logo-cont.png";
import { useTheme } from "./theme";
import { useLang, LOCALES } from "./i18n";
import { useBranding } from "./branding";
import { SunIcon, MoonIcon, GlobeIcon, ChevronDown, CheckIcon } from "./icons";

function LangSwitcher() {
  const { lang, setLang, t } = useLang();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    const onDoc = (e) => {
      if (!wrapRef.current) return;
      if (!wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const active = LOCALES.find((l) => l.code === lang) || LOCALES[0];

  return (
    <div className="ab-langWrap" ref={wrapRef}>
      <button
        type="button"
        className="ab-ctrl"
        onClick={() => setOpen((v) => !v)}
        title={t("languageToggle")}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <GlobeIcon size={16} />
        <span>{active.short}</span>
        <ChevronDown size={14} />
      </button>

      {open && (
        <div className="ab-langMenu" role="listbox">
          {LOCALES.map((l) => {
            const isActive = l.code === lang;
            return (
              <button
                key={l.code}
                type="button"
                role="option"
                aria-selected={isActive}
                className={`ab-langItem ${isActive ? "is-active" : ""}`}
                onClick={() => { setLang(l.code); setOpen(false); }}
              >
                <span>{l.label}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="ab-langShort">{l.short}</span>
                  {isActive && <CheckIcon size={14} />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ThemeSwitcher() {
  const { theme, toggle } = useTheme();
  const { t } = useLang();
  const isDark = theme === "dark";
  return (
    <button
      type="button"
      className="ab-ctrl"
      onClick={toggle}
      title={t("themeToggle")}
      aria-label={t("themeToggle")}
    >
      {isDark ? <SunIcon size={16} /> : <MoonIcon size={16} />}
      <span>{isDark ? t("light") : t("dark")}</span>
    </button>
  );
}

export default function HeaderBar() {
  const { t } = useLang();
  const { title, logoUrl } = useBranding();
  const src = logoUrl ? `${logoUrl}?t=${title.length}` : defaultLogo;
  return (
    <header className="ab-header">
      <div className="ab-headline">
        <h1 className="ab-title">
          {t("titleA")} <b>{t("titleB")}</b>
        </h1>
        <div className="ab-subtitle">{t("executive")}</div>
      </div>

      <div className="ab-brand">
        <img
          src={src}
          alt={title || "ApexBank"}
          className="ab-logo"
          onError={(e) => { e.currentTarget.src = defaultLogo; }}
        />
      </div>

      <div className="ab-headerControls">
        <ThemeSwitcher />
        <LangSwitcher />
      </div>
    </header>
  );
}
