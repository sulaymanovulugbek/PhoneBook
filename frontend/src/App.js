import React from "react";
import DirectoryView from "./DirectoryView";
import HeaderBar from "./HeaderBar";
import { ThemeProvider } from "./theme";
import { LangProvider } from "./i18n";
import { BrandingProvider, useBranding } from "./branding";
import "./App.css";

function Footer() {
  const { title } = useBranding();
  return (
    <footer className="ab-footer">
      <span>© {new Date().getFullYear()} {title}</span>
      <span className="ab-footerDot">·</span>
      <span className="ab-footerCredit">
        Разработано Департаментом информационных технологий
      </span>
    </footer>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <LangProvider>
        <BrandingProvider>
          <div className="bg-fixed-building" />

          <div className="ab-root">
            <div className="ab-container">
              <HeaderBar />
              <main className="ab-main">
                <DirectoryView />
              </main>
              <Footer />
            </div>
          </div>
        </BrandingProvider>
      </LangProvider>
    </ThemeProvider>
  );
}
