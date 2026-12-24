import React from "react";
import { ThemeProvider } from "@mui/material/styles";
import { buildAppTheme } from "./appTheme";
import { createRoot } from "react-dom/client";
import "./fonts.css";
import "./index.css";
import "leaflet/dist/leaflet.css";
import "./m3.css";
import "./festive.css";
import { useThemeMode } from "./themeMode";
import App from "./App";
import FestiveLayer from "./components/FestiveLayer";
import { i18nReady, useT } from "./i18n";
import { registerServiceWorker } from "./pwaInstall";
import { startSettingsSync } from "./settingsSync";

registerServiceWorker();

function ThemedApp() {
  const { resolvedMode } = useThemeMode();
  const theme = React.useMemo(() => buildAppTheme(resolvedMode), [resolvedMode]);
  // A new language re-renders every text: remount the app (it keeps its URL).
  const { language } = useT();

  return (
    <ThemeProvider theme={theme}>
      <App key={language} />
      <FestiveLayer />
    </ThemeProvider>
  );
}

i18nReady.then(() => {
  createRoot(document.getElementById("root")).render(
    <React.StrictMode>
      <ThemedApp />
    </React.StrictMode>
  );
  // Signed in: settings follow the Bannergress account between devices.
  startSettingsSync();
});
