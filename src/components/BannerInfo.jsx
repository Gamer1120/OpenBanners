import React, { useEffect, useState } from "react";
import { Alert, Snackbar } from "@mui/material";
import { Directions, DirectionsWalk, Download, Explore, Layers, OpenInNew, Share } from "@mui/icons-material";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { t } from "../i18n";
import {
  buildOverlayStartIntentUrl,
  buildOverlayStartLink,
  isAndroidDevice,
  isOverlayMissingSearch,
  withoutOverlayMissing,
} from "../overlayLink";
import OverlayDownloadDialog, { OverlayMissingDialog } from "./OverlayDownloadDialog";
import useOverlayLaunch from "./useOverlayLaunch";
import { isWalkModeDevice, walkModePath } from "../walkDevice";

function RowAction({ icon: Icon, label, title, onClick, disabled, primary = false }) {
  return (
    <li>
      <button
        type="button"
        className={`bi-row-btn sl${primary ? " primary" : ""}`}
        onClick={onClick}
        disabled={disabled}
        title={title}
        aria-label={title}
      >
        <Icon fontSize="small" />
        <span aria-hidden="true">{label}</span>
      </button>
    </li>
  );
}

function ActionItem({ icon: Icon, title, subtitle, onClick, disabled, trailing = null }) {
  return (
    <li>
      <button type="button" className="li sl" onClick={onClick} disabled={disabled}>
        <span className="lead">
          <Icon fontSize="small" />
        </span>
        <span className="txt">
          <span className="t">{title}</span>
          <span className="s">{subtitle}</span>
        </span>
        {trailing}
      </button>
    </li>
  );
}

// "Start this banner": navigation, BannerGuider, OpenBanners Overlay and share.
// variant "list" = card with one row per action; "row" = one row of compact
// buttons. No visible heading by default (2026-12-11, Michael); the list keeps
// "Start this banner" as its accessible name.
const BannerInfo = ({ banner, loading = false, variant = "list", heading = null, className = "" }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { bannerId: routeBannerId } = useParams();
  const bannerId = banner?.id ?? routeBannerId;
  const [shareFeedback, setShareFeedback] = useState(null);
  const [overlayDownloadOpen, setOverlayDownloadOpen] = useState(false);
  // null or the OverlayMissingDialog reason: "missing" (came back from the
  // intent fallback), "notAndroid", "noResponse" (the link didn't leave the
  // page) or "inApp" (in-app browser: explain first, then try).
  const { overlayMissing, setOverlayMissing, launch: launchOverlay } = useOverlayLaunch();

  // Chrome opened ?overlay=missing because the Overlay app isn't installed:
  // show the install dialog once and drop the parameter, so reload/back
  // don't open it again. Not while the banner loads: the banner page swaps
  // the loading placeholder (with its own BannerInfo) for the real content, so
  // the dialog would be shown and lost in the placeholder.
  useEffect(() => {
    if (loading || !isOverlayMissingSearch(location.search)) {
      return;
    }
    setOverlayMissing("missing");
    navigate(
      { pathname: location.pathname, search: withoutOverlayMissing(location.search), hash: location.hash },
      { replace: true, state: location.state }
    );
  }, [loading, location.search, location.pathname, location.hash, location.state, navigate]);
  const hasStartPoint = Boolean(banner.startLatitude && banner.startLongitude);

  // BannerGuider without location is the default (the location variant's route
  // still works when typed in, but isn't linked any more).
  const handleOpenBannerGuider = () => {
    navigate(`/bannerguiderwithoutlocation/${banner.id}`);
  };

  const handleNavigateToStartPoint = () => {
    if (!hasStartPoint) {
      setShareFeedback({
        severity: "warning",
        message: t("This banner does not have a valid start point."),
      });
      return;
    }

    window.open(
      `https://www.google.com/maps/dir/?api=1&destination=${banner.startLatitude},${banner.startLongitude}`,
      "_self"
    );
  };

  const shareBannerText = (
    text,
    {
      title = "OpenBanners",
      successMessage = t("Banner link copied to clipboard."),
    } = {}
  ) => {
    if (navigator.share) {
      navigator
        .share({
          title,
          text,
        })
        .catch((error) => {
          console.error("Error sharing:", error);
          setShareFeedback({
            severity: "error",
            message: t("Couldn't share this banner."),
          });
        });
      return;
    }

    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => {
          setShareFeedback({
            severity: "success",
            message: successMessage,
          });
        })
        .catch((error) => {
          console.error("Error copying banner URL:", error);
          setShareFeedback({
            severity: "error",
            message: t("Couldn't copy the banner link."),
          });
        });
      return;
    }

    const textarea = document.createElement("textarea");
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();

    try {
      document.execCommand("copy");
      setShareFeedback({
        severity: "success",
        message: successMessage,
      });
    } catch (error) {
      console.error("Error copying banner URL:", error);
      setShareFeedback({
        severity: "error",
        message: t("Couldn't copy the banner link."),
      });
    } finally {
      document.body.removeChild(textarea);
    }
  };

  const handleShareBanner = () => {
    const encodedBannerId = encodeURIComponent(banner.id);
    const bannerTitle =
      typeof banner.title === "string" && banner.title.trim() !== ""
        ? banner.title.trim()
        : t("OpenBanners banner");
    const shareText = [
      bannerTitle,
      `https://openbanners.org/banner/${encodedBannerId}`,
      `https://bannergress.com/banner/${encodedBannerId}`,
    ].join("\n");

    shareBannerText(shareText, {
      title: bannerTitle,
    });
  };

  // Android: open the Overlay app straight at mission 1 (it opens that mission
  // in Ingress); without the app Chrome comes back with ?overlay=missing.
  // Elsewhere, in in-app browsers and when nothing happens: the install/update
  // dialog (see useOverlayLaunch).
  const handleStartWithOverlay = () => {
    launchOverlay(buildOverlayStartIntentUrl(banner.id, window.location.origin));
  };

  // The dialog's alternative: the Android share sheet with the Bannergress
  // link (Bannergress Overlay accepts it); copied where sharing isn't possible.
  const handleOpenInBannergress = () => {
    shareBannerText(`https://bannergress.com/banner/${encodeURIComponent(bannerId)}`, {
      title: banner?.title || "OpenBanners",
      successMessage: t("Bannergress link copied to clipboard."),
    });
  };

  // Decided while rendering from the user agent, like the walk button, so no
  // button shows and then vanishes (2026-12-11, Michael):
  // - Android: no BannerGuider;
  // - iPhone/iPad: BannerGuider + walk mode (isWalkModeDevice);
  // - desktop: no BannerGuider and no Start with Overlay, but a button that
  //   opens the Overlay download options with QR codes to scan with a phone.
  const android = isAndroidDevice();
  const walkModeDevice = isWalkModeDevice();
  const desktop = !android && !walkModeDevice;
  const showBannerGuider = !android && !desktop;

  const actions = [
    {
      key: "navigate",
      icon: Directions,
      label: t("Navigate to Start Point"),
      title: t("Navigate to Start Point"),
      subtitle: t("Google Maps directions to the first waypoint"),
      onClick: handleNavigateToStartPoint,
      disabled: loading || !hasStartPoint,
      trailing: <OpenInNew fontSize="small" className="muted" />,
    },
    showBannerGuider && {
      key: "guider",
      icon: Explore,
      label: "BannerGuider",
      title: t("Open BannerGuider"),
      subtitle: t("Step through the missions one by one"),
      onClick: handleOpenBannerGuider,
      disabled: loading,
      primary: true,
    },
    // iPhone/iPad: walk mode in the Overlay's place (the Overlay is Android
    // only). Same slot and style; decided while rendering, so no swap.
    desktop
      ? {
          key: "overlayDownload",
          icon: Download,
          label: t("Download OpenBanners Overlay"),
          title: t("Download OpenBanners Overlay"),
          subtitle: t("Android app; scan a QR code to open the download on your phone"),
          onClick: () => setOverlayDownloadOpen(true),
          disabled: false,
        }
      : walkModeDevice
      ? {
          key: "walk",
          icon: DirectionsWalk,
          label: t("Start walk mode"),
          title: t("Start walk mode"),
          subtitle: t("One big button opens each mission in Ingress and copies its passphrase"),
          onClick: () => navigate(walkModePath(bannerId)),
          disabled: loading || !bannerId,
        }
      : {
          key: "overlay",
          icon: Layers,
          label: t("Start with Overlay"),
          title: t("Start with OpenBanners Overlay"),
          subtitle: t("Opens mission 1 in Ingress with the overlay on top (Android app)"),
          onClick: handleStartWithOverlay,
          disabled: loading,
        },
    {
      key: "share",
      icon: Share,
      label: t("Share"),
      title: t("Share banner"),
      subtitle: t("Send this banner to a friend"),
      onClick: handleShareBanner,
      disabled: loading,
    },
  ].filter(Boolean);

  return (
    <>
      {variant === "row" ? (
        <div className={`bi-row ${className}`.trim()}>
          {heading ? <h2 className="bi-row-h">{heading}</h2> : null}
          <ul className="bi-row-list" aria-label={heading || t("Start this banner")}>
            {actions.map(({ key, trailing, subtitle, ...action }) => (
              <RowAction key={key} {...action} />
            ))}
          </ul>
        </div>
      ) : (
        <div className={`card ${className}`.trim()}>
          {heading ? <h2>{heading}</h2> : null}
          <ul className="ob-list">
            {actions.map(({ key, label, primary, ...action }) => (
              <ActionItem key={key} {...action} />
            ))}
          </ul>
          {!loading && !hasStartPoint ? (
            <p className="small muted">{t("No start-point coordinates are available for navigation.")}</p>
          ) : null}
        </div>
      )}
      {overlayDownloadOpen ? (
        <OverlayDownloadDialog withQrCodes onClose={() => setOverlayDownloadOpen(false)} />
      ) : null}
      {overlayMissing ? (
        <OverlayMissingDialog
          reason={overlayMissing}
          appLink={bannerId ? buildOverlayStartLink(bannerId, window.location.origin) : null}
          onClose={() => setOverlayMissing(null)}
          onOpenInBannergress={bannerId ? handleOpenInBannergress : null}
        />
      ) : null}
      <Snackbar
        open={Boolean(shareFeedback)}
        sx={{ zIndex: 1500 }}
        autoHideDuration={2500}
        onClose={() => setShareFeedback(null)}
      >
        {shareFeedback ? (
          <Alert
            severity={shareFeedback.severity}
            onClose={() => setShareFeedback(null)}
            sx={{ width: "100%" }}
          >
            {shareFeedback.message}
          </Alert>
        ) : null}
      </Snackbar>
    </>
  );
};

export default BannerInfo;
