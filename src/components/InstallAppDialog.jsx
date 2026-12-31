import React from "react";
import ObModal from "./ObModal";
import AppStoreBadges, { PlayTrademarkNote } from "./AppStoreBadges";
import { isAndroidWebView, promptInstall, useInstallMode } from "../pwaInstall";
import { t } from "../i18n";

// The web app as a second choice below the native app (Android and desktop):
// the browser's install prompt when there is one, otherwise the menu hint.
// Not when already installed, nor in the retired WebView APK, which can't
// install anything.
function WebAppFallback({ onClose }) {
  const installMode = useInstallMode();

  if (installMode === "installed" || isAndroidWebView()) {
    return null;
  }

  return (
    <section className="ob-dl-option ob-webapp-fallback" aria-labelledby="install-webapp-title">
      <h3 id="install-webapp-title">{t("Or install the web app")}</h3>
      {installMode === "prompt" ? (
        <button
          type="button"
          className="btn outlined sl ob-dl-btn"
          onClick={async () => {
            const outcome = await promptInstall();
            if (outcome === "accepted") {
              onClose();
            }
          }}
        >
          {t("Install web app")}
        </button>
      ) : (
        <p className="small muted">
          {t("Open your browser’s menu and choose “Install app” or “Add to Home screen”. Chrome, Edge and Safari can install OpenBanners.")}
        </p>
      )}
    </section>
  );
}

// mode: "android" | "desktop" → "Get the app": the native Android app on
// Google Play and F-Droid (desktop adds QR codes), the web app below.
// "ios" (and "manual", the old generic hint) → install the web app (PWA);
// there is no iOS app.
export default function InstallAppDialog({ mode, onClose }) {
  if (mode === "android" || mode === "desktop") {
    const desktop = mode === "desktop";
    return (
      <ObModal title={t("Get the app")} onClose={onClose} labelId="install-app-title">
        <p className="small">{t("Install OpenBanners on your Android phone from Google Play or F-Droid.")}</p>
        {desktop ? <p className="small muted">{t("Scan a QR code with your Android phone to open that link there.")}</p> : null}
        <AppStoreBadges withQrCodes={desktop} />
        <PlayTrademarkNote />
        <WebAppFallback onClose={onClose} />
      </ObModal>
    );
  }

  return (
    <ObModal title={t("Install OpenBanners")} onClose={onClose} labelId="install-app-title">
      <p>
        {mode === "ios"
          ? t("Tap the Share button (in Safari it may be under •••), then “Add to Home Screen”.")
          : t("Open your browser’s menu and choose “Install app” or “Add to Home screen”. Chrome, Edge and Safari can install OpenBanners.")}
      </p>
      <p className="small muted">{t("OpenBanners then opens from your home screen like an app.")}</p>
    </ObModal>
  );
}
