import React from "react";
import ObModal from "./ObModal";
import AppStoreBadges, { PlayTrademarkNote } from "./AppStoreBadges";
import { t } from "../i18n";

// mode: "android" | "desktop" → "Get the app": the native Android app on
// Google Play and F-Droid (desktop adds QR codes), nothing else.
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
