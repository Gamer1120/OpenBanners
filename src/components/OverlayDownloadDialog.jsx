import React, { useEffect, useRef, useState } from "react";
import ObModal from "./ObModal";
import QrCode from "./QrCode";
import { buildOpenInBrowserIntent } from "../inAppBrowser";
import { watchAppLaunch } from "../overlayLink";
import { t } from "../i18n";

export const OVERLAY_LINKS = {
  play: "https://play.google.com/store/apps/details?id=org.openbanners.overlay",
  fdroid: "https://f-droid.org/packages/org.openbanners.overlay/",
  githubRelease: "https://github.com/Gamer1120/OpenBanners-overlay/releases/latest",
};

function ExternalButton({ href, variant, children }) {
  return (
    <a className={`btn ${variant} sl ob-dl-btn`} href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

// withQrCodes (desktop): a QR code next to each link, to open it on a phone.
function OptionQr({ show, href, name }) {
  return show ? <QrCode value={href} label={t("QR code for {name}", { name })} size={112} /> : null;
}

// The three ways to get the app (separate repo Gamer1120/OpenBanners-overlay).
// Google Play first: the app is public there (production) since 2026-11-10.
export function OverlayDownloadOptions({ withQrCodes = false }) {
  const qr = withQrCodes ? " has-qr" : "";
  return (
    <>
      <section className={`ob-dl-option primary${qr}`} aria-labelledby="overlay-dl-play">
        <div className="ob-dl-option-head">
          <h3 id="overlay-dl-play">Google Play</h3>
          <span className="ob-dl-badge">{t("Recommended")}</span>
        </div>
        <p className="small">{t("Install it from Google Play like any other app. Updates arrive automatically.")}</p>
        <ExternalButton href={OVERLAY_LINKS.play} variant="filled">
          {t("Open in Google Play")}
        </ExternalButton>
        <OptionQr show={withQrCodes} href={OVERLAY_LINKS.play} name="Google Play" />
      </section>

      <section className={`ob-dl-option${qr}`} aria-labelledby="overlay-dl-fdroid">
        <h3 id="overlay-dl-fdroid">F-Droid</h3>
        <p className="small muted">{t("Updates can reach F-Droid a few days later.")}</p>
        <ExternalButton href={OVERLAY_LINKS.fdroid} variant="outlined">
          {t("Open in F-Droid")}
        </ExternalButton>
        <OptionQr show={withQrCodes} href={OVERLAY_LINKS.fdroid} name="F-Droid" />
      </section>

      <section className={`ob-dl-option${qr}`} aria-labelledby="overlay-dl-github">
        <h3 id="overlay-dl-github">{t("APK from GitHub")}</h3>
        <p className="small muted">{t("The newest version as an APK file, to install yourself.")}</p>
        <ExternalButton href={OVERLAY_LINKS.githubRelease} variant="outlined">
          {t("Download the latest release")}
        </ExternalButton>
        <OptionQr show={withQrCodes} href={OVERLAY_LINKS.githubRelease} name="GitHub" />
      </section>
    </>
  );
}

// More menu → "Download OpenBanners Overlay"; on desktop also the banner
// page's start row, with withQrCodes (scan a link with the phone).
export default function OverlayDownloadDialog({ onClose, withQrCodes = false }) {
  return (
    <ObModal title={t("Download OpenBanners Overlay")} onClose={onClose} labelId="overlay-download-title">
      <p className="small muted">
        {t("A route map that floats over Ingress while you do a banner. Banners from openbanners.org open straight in it. Android only.")}
      </p>
      {withQrCodes ? <p className="small">{t("Scan a QR code with your Android phone to open that link there.")}</p> : null}
      <OverlayDownloadOptions withQrCodes={withQrCodes} />
    </ObModal>
  );
}

// "Start with Overlay" without the app. reason:
// - "missing": Chrome came back via the intent's browser_fallback_url
//   (?overlay=missing), so the app isn't installed or is too old for the
//   link (e.g. "Start with Overlay from here" needs a newer app);
// - "notAndroid": iOS / desktop, opened straight away;
// - "noResponse": the app link was fired but the page stayed in front
//   (watchAppLaunch), e.g. a browser that ignores it or no app;
// - "inApp": an in-app browser (Telegram, …; src/inAppBrowser.js), where app
//   links often do nothing. Opened before trying: appLink (the plain
//   openbanners-overlay:// link, which a WebView host is most likely to hand
//   to Android) is offered as a button, plus "Open in browser".
// onOpenInBannergress (banner page only) adds the alternative: share the
// Bannergress link, e.g. with Bannergress Overlay.
export function OverlayMissingDialog({ onClose, reason = "missing", onOpenInBannergress = null, appLink = null }) {
  const [launchFailed, setLaunchFailed] = useState(false);
  const stopWatching = useRef(null);
  useEffect(() => () => stopWatching.current?.(), []);
  const inApp = reason === "inApp";
  const browserIntent = inApp ? buildOpenInBrowserIntent(window.location.href) : null;

  const handleOpenApp = () => {
    setLaunchFailed(false);
    stopWatching.current?.();
    stopWatching.current = watchAppLaunch(() => setLaunchFailed(true));
    window.location.assign(appLink);
  };

  const intro = {
    notAndroid: t("OpenBanners Overlay is an Android app. Install it on your phone, then open this page there."),
    noResponse: t("If OpenBanners Overlay didn’t open, it may not be installed yet or may need an update. Install or update it below, then try again."),
    inApp: t("Built-in browsers in apps like Telegram often can’t open other apps. Try the button; if nothing happens, open this page in your browser and start from there."),
  }[reason] ?? t("OpenBanners Overlay isn’t installed on this phone, or it’s too old for this link. Install or update it, then try again.");

  return (
    <ObModal
      title={inApp ? t("Start with OpenBanners Overlay") : t("Install or update OpenBanners Overlay")}
      onClose={onClose}
      labelId="overlay-missing-title"
    >
      <p className="small">{intro}</p>
      {onOpenInBannergress ? (
        // First: many players already use Bannergress Overlay.
        <section className="ob-dl-option primary" aria-labelledby="overlay-dl-bannergress">
          <h3 id="overlay-dl-bannergress">{t("Use Bannergress Overlay")}</h3>
          <p className="small muted">
            {t("Already have another overlay app, like Bannergress Overlay? Share this banner’s Bannergress link with it.")}
          </p>
          <button type="button" className="btn filled sl ob-dl-btn" onClick={onOpenInBannergress}>
            {t("Open in Bannergress Overlay")}
          </button>
        </section>
      ) : null}
      {inApp ? (
        <>
          <div className="ob-modal-actions">
            {appLink ? (
              <button type="button" className="btn filled sl" onClick={handleOpenApp}>
                {t("Start with Overlay")}
              </button>
            ) : null}
            {browserIntent ? (
              <a className="btn outlined sl" href={browserIntent}>
                {t("Open in browser")}
              </a>
            ) : null}
          </div>
          {launchFailed ? (
            <p className="small" role="status">
              {t("The app didn’t open. Open this page in your browser and try again there, or install or update the app below.")}
            </p>
          ) : null}
          <h3 className="ob-dl-sub">{t("Install or update OpenBanners Overlay")}</h3>
        </>
      ) : onOpenInBannergress ? (
        <h3 className="ob-dl-sub">{t("Install or update OpenBanners Overlay")}</h3>
      ) : null}
      <OverlayDownloadOptions />
    </ObModal>
  );
}
