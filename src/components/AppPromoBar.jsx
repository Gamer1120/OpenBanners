import React, { useState } from "react";
import { Close } from "@mui/icons-material";
import InstallAppDialog from "./InstallAppDialog";
import { dismissAppBar, shouldShowAppBar } from "../nativeApp";
import { t } from "../i18n";

// Android browsers only (shouldShowAppBar): a one-line bar at the bottom of
// the page column pointing to the native app. It sits in the normal flow
// after <main> (sticky above the phone nav bar), so on /map and the banner
// page the map gets shorter instead of being covered. Tapping the text opens
// the "Get the app" dialog with the store badges; × hides it for good.
export default function AppPromoBar() {
  const [visible, setVisible] = useState(() => shouldShowAppBar());
  const [dialogOpen, setDialogOpen] = useState(false);

  if (!visible && !dialogOpen) {
    return null;
  }

  return (
    <>
      {visible ? (
        <aside className="ob-appbar" aria-label={t("Get the app")}>
          <button type="button" className="ob-appbar-text sl" onClick={() => setDialogOpen(true)}>
            {t("OpenBanners is now an app. Get it on Google Play or F-Droid.")}
          </button>
          <button
            type="button"
            className="icon-btn sl ob-appbar-close"
            aria-label={t("Close")}
            onClick={() => {
              dismissAppBar();
              setVisible(false);
            }}
          >
            <Close fontSize="small" />
          </button>
        </aside>
      ) : null}
      {dialogOpen ? <InstallAppDialog mode="android" onClose={() => setDialogOpen(false)} /> : null}
    </>
  );
}
