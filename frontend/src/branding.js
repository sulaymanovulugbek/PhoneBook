import React, { createContext, useContext, useEffect, useState } from "react";
import axios from "axios";

const BrandingContext = createContext({ title: "ApexBank", logoUrl: null, faviconUrl: null });

export function BrandingProvider({ children }) {
  const [branding, setBranding] = useState({
    title: "ApexBank",
    logoUrl: null,
    faviconUrl: null,
  });

  useEffect(() => {
    let cancelled = false;
    axios.get("/api/branding").then((r) => {
      if (cancelled || !r.data) return;
      const next = {
        title: r.data.title || "ApexBank",
        logoUrl: r.data.logo_url || null,
        faviconUrl: r.data.favicon_url || null,
      };
      setBranding(next);

      // Apply favicon + document.title at runtime.
      if (next.faviconUrl) {
        let link = document.querySelector("link[rel='icon']");
        if (!link) {
          link = document.createElement("link");
          link.setAttribute("rel", "icon");
          document.head.appendChild(link);
        }
        link.setAttribute("href", next.faviconUrl + "?t=" + Date.now());
      }
      if (next.title) {
        document.title = `${next.title} · Справочник сотрудников`;
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  return (
    <BrandingContext.Provider value={branding}>
      {children}
    </BrandingContext.Provider>
  );
}

export const useBranding = () => useContext(BrandingContext);
