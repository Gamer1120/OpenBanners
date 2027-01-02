import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  CircularProgress,
  Divider,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Snackbar,
} from "@mui/material";
import {
  AccountCircleOutlined,
  AltRoute,
  ArrowBack,
  Download,
  EventNote,
  InstallMobile,
  GitHub,
  PrivacyTip,
  Login,
  MoreVert,
  Settings as SettingsIcon,
  Telegram,
  Translate,
} from "@mui/icons-material";
import SettingsDialog from "./SettingsDialog";
import InstallAppDialog from "./InstallAppDialog";
import OverlayDownloadDialog from "./OverlayDownloadDialog";
import TelegramJoinDialog from "./TelegramJoinDialog";
import InAppBrowserDialog from "./InAppBrowserDialog";
import { detectInAppBrowser } from "../inAppBrowser";
import { promptInstall, useInstallMode } from "../pwaInstall";
import { getAppPlatform } from "../nativeApp";
import { STORE_BADGES } from "./AppStoreBadges";
import { useLocation, useNavigate } from "react-router-dom";
import {
  BANNERGRESS_AUTH_COMPLETE_MESSAGE,
  BANNERGRESS_AUTH_REQUEST_EVENT,
  BANNERGRESS_AUTH_STORAGE_KEY,
  buildBannergressAuthorizationUrl,
  getBannergressSyncCounts,
  isBannergressAuthSupportedOrigin,
  requestBannergressAuthStatus,
  requestBannergressSyncData,
  saveBannergressSyncData,
  serializeBannergressPendingAuth,
  useBannergressAuth,
  useBannergressDisplayName,
} from "../bannergressSync";
import { t, tk, tn } from "../i18n";
import AppLogo from "./AppLogo";
import AccountButton from "./AccountButton";
import {
  getDefaultUpTarget,
  hasInAppHistory,
  showsBackButton,
  useUpTarget,
} from "../upNavigation";

// Back arrow (banner, place, agent and plan pages): back in this app's history
// when there is any, otherwise up to the page's parent (or home).
export function BackButton() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const upTarget = useUpTarget();

  if (!showsBackButton(pathname)) {
    return null;
  }

  return (
    <button
      type="button"
      className="icon-btn sl ob-back"
      aria-label={t("Back")}
      title={t("Back")}
      onClick={() => {
        if (hasInAppHistory()) {
          navigate(-1);
        } else {
          navigate(upTarget || getDefaultUpTarget(pathname), { replace: true });
        }
      }}
    >
      <ArrowBack />
    </button>
  );
}

const AUTH_POLL_INTERVAL_MS = 1500;
const AUTH_POLL_TIMEOUT_MS = 120000;
const DEBUG = /(?:^|[?&])openbanners-debug=1(?:&|$)/.test(
  window.location.search
);

function debugLog(...args) {
  if (!DEBUG) {
    return;
  }

  console.log("[OpenBanners TopMenu]", ...args);
}

export default function TopMenu({
  onRerouterClick,
  onTitleClick,
  title = "",
}) {
  const authSupportedOrigin = isBannergressAuthSupportedOrigin();
  const installMode = useInstallMode();
  // Android and desktop: "Get the app" (native Android app); iOS: the web app.
  const appPlatform = getAppPlatform();
  const [feedback, setFeedback] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [installHelpMode, setInstallHelpMode] = useState(null);
  const [overlayDownloadOpen, setOverlayDownloadOpen] = useState(false);
  const [telegramJoinOpen, setTelegramJoinOpen] = useState(false);
  // { app, platform } while the "open in your browser" dialog is shown.
  const [inAppBrowser, setInAppBrowser] = useState(null);
  const [authStatus, setAuthStatus] = useState(null);
  const [moreMenuAnchor, setMoreMenuAnchor] = useState(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(authSupportedOrigin);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const storedAuth = useBannergressAuth();
  const hasStoredSession = Boolean(storedAuth?.accessToken || storedAuth?.refreshToken);
  const navigate = useNavigate();
  const location = useLocation();
  const isBannerTogetherRoute = /^\/(?:lists\/)?together(?:\/|$)/.test(
    location.pathname
  );
  const authPopupRef = useRef(null);
  const authIntervalRef = useRef(null);
  const authTimeoutRef = useRef(null);
  const syncInFlightRef = useRef(false);
  const hasAutoSyncedRef = useRef(false);
  const isSignedIn = Boolean(authStatus?.authenticated);
  // Agent name for the signed-in indicator: cached Bannergress /user agent
  // name, fetched again when missing or old (the tokens don't carry it).
  const displayName = useBannergressDisplayName(isSignedIn, { verifiedOnly: true });

  const handleRerouterClick = () => {
    if (typeof onRerouterClick === "function") {
      onRerouterClick();
      return;
    }

    navigate("/rerouter");
  };

  const stopAuthPolling = () => {
    window.clearInterval(authIntervalRef.current);
    window.clearTimeout(authTimeoutRef.current);
    authIntervalRef.current = null;
    authTimeoutRef.current = null;
  };

  const closeAuthPopup = () => {
    stopAuthPolling();

    if (authPopupRef.current && !authPopupRef.current.closed) {
      authPopupRef.current.close();
    }

    authPopupRef.current = null;
  };

  async function syncBannergressLists({ silent = true } = {}) {
    if (!authSupportedOrigin || syncInFlightRef.current) {
      debugLog("Skipped list sync.", {
        authSupportedOrigin,
        syncInFlight: syncInFlightRef.current,
      });
      return null;
    }

    debugLog("Starting Bannergress list sync.", { silent });
    syncInFlightRef.current = true;
    setIsSyncing(true);

    try {
      const payload = await requestBannergressSyncData();
      debugLog("Received Bannergress list sync payload.", {
        hasPayload: Boolean(payload),
      });
      const savedData = saveBannergressSyncData(payload);

      if (!silent) {
        const savedCounts = getBannergressSyncCounts(savedData);
        const savedTotal =
          savedCounts.todo + savedCounts.done + savedCounts.blacklist;

        setFeedback({
          severity: "success",
          message: tn(
            "Synced {count} banner list state from Bannergress.",
            "Synced {count} banner list states from Bannergress.",
            savedTotal
          ),
        });
      }

      return savedData;
    } catch (error) {
      debugLog("Bannergress list sync failed.", {
        code: error?.code ?? null,
        message: error instanceof Error ? error.message : String(error),
      });
      if (error?.code === "AUTH_REQUIRED") {
        setAuthStatus((currentStatus) => ({
          ...(currentStatus ?? {}),
          authenticated: false,
        }));
        hasAutoSyncedRef.current = false;
      }

      if (!silent) {
        setFeedback({
          severity: "error",
          message:
            error instanceof Error
              ? error.message
              : t("Bannergress sync failed."),
        });
      }

      return null;
    } finally {
      syncInFlightRef.current = false;
      setIsSyncing(false);
    }
  }

  async function refreshAuthStatus({
    suppressLoading = false,
    announceAuthenticated = false,
    forceRefresh = false,
  } = {}) {
    debugLog("Refreshing auth status.", {
      suppressLoading,
      announceAuthenticated,
      forceRefresh,
      authSupportedOrigin,
    });

    if (!authSupportedOrigin) {
      setAuthStatus(null);
      setIsCheckingAuth(false);
      hasAutoSyncedRef.current = false;
      return null;
    }

    if (!suppressLoading) {
      setIsCheckingAuth(true);
    }

    const nextStatus = await requestBannergressAuthStatus({ forceRefresh });
    debugLog("Resolved auth status.", nextStatus);
    setAuthStatus(nextStatus);
    setIsCheckingAuth(false);

    if (nextStatus?.authenticated) {
      if (announceAuthenticated) {
        setFeedback({
          severity: "success",
          message: t("Bannergress authenticated."),
        });
      }

      if (!hasAutoSyncedRef.current && !isBannerTogetherRoute) {
        hasAutoSyncedRef.current = true;
        void syncBannergressLists();
      }
    } else {
      hasAutoSyncedRef.current = false;
    }

    return nextStatus;
  }

  // No popup possible (blocked, or a browser without windows): sign in in
  // this tab instead. The callback page brings you back to this page.
  const startRedirectAuthentication = async () => {
    debugLog("Popup unavailable; signing in with a full-page redirect.");
    setIsAuthenticating(true);

    try {
      const { authorizationUrl } = await buildBannergressAuthorizationUrl({
        mode: "redirect",
        returnTo: `${window.location.pathname}${window.location.search}${window.location.hash}`,
      });
      window.location.assign(authorizationUrl);
    } catch {
      setIsAuthenticating(false);
      setFeedback({
        severity: "error",
        message: t("Couldn't open Bannergress. Allow popups and try again."),
      });
    }
  };

  // options.force: skip the in-app browser check ("Try signing in here
  // anyway"). Also called as an event listener (BANNERGRESS_AUTH_REQUEST_EVENT).
  const openAuthenticationPopup = async (options) => {
    if (!authSupportedOrigin) {
      setFeedback({
        severity: "warning",
        message:
          t("Bannergress auth is currently only available on supported OpenBanners domains."),
      });
      return;
    }

    const inApp = options?.force === true ? null : detectInAppBrowser();

    if (inApp) {
      debugLog("In-app browser; showing the open-in-browser dialog.", inApp);
      setInAppBrowser(inApp);
      return;
    }

    debugLog("Opening Bannergress authentication popup.");
    const popup =
      authPopupRef.current && !authPopupRef.current.closed
        ? authPopupRef.current
        : window.open(
            "about:blank",
            "openbanners-bannergress-auth",
            "popup=yes,width=580,height=780"
          );

    if (!popup) {
      await startRedirectAuthentication();
      return;
    }

    popup.focus?.();
    authPopupRef.current = popup;
    setIsAuthenticating(true);

    try {
      const { authorizationUrl, pendingAuth } =
        await buildBannergressAuthorizationUrl({
          returnTo: `${window.location.pathname}${window.location.search}${window.location.hash}`,
        });
      popup.name = serializeBannergressPendingAuth(pendingAuth);
      popup.location.href = authorizationUrl;
    } catch (error) {
      closeAuthPopup();
      setIsAuthenticating(false);
      setFeedback({
        severity: "error",
        message:
          error instanceof Error
            ? error.message
            : t("Bannergress authentication couldn't be started."),
      });
      return;
    }

    stopAuthPolling();

    authIntervalRef.current = window.setInterval(() => {
      debugLog("Polling popup closure state.");
      if (!authPopupRef.current || authPopupRef.current.closed) {
        stopAuthPolling();
        setIsAuthenticating(false);
        void refreshAuthStatus({ suppressLoading: true, forceRefresh: true });
      }
    }, AUTH_POLL_INTERVAL_MS);

    authTimeoutRef.current = window.setTimeout(() => {
      stopAuthPolling();
      setIsAuthenticating(false);
      setFeedback({
        severity: "warning",
        message:
          t("Authentication is still pending. Finish signing in on Bannergress, then return here."),
      });
      debugLog("Authentication popup polling timed out.");
    }, AUTH_POLL_TIMEOUT_MS);
  };

  const handleAuthButtonClick = () => {
    debugLog("Auth button clicked.", {
      authSupportedOrigin,
      authenticated: authStatus?.authenticated ?? null,
      isCheckingAuth,
      isAuthenticating,
    });
    setFeedback(null);

    // Without a stored session the check can only end in "signed out", so the
    // Sign in button works at once instead of waiting for it.
    if (authStatus?.authenticated || isAuthenticating || (isCheckingAuth && hasStoredSession)) {
      return;
    }

    void openAuthenticationPopup();
  };

  useEffect(() => {
    const handleStorage = (event) => {
      if (
        event.key === BANNERGRESS_AUTH_STORAGE_KEY ||
        event.key === null
      ) {
        debugLog("Observed auth storage change.");
        void refreshAuthStatus({ suppressLoading: true });
      }
    };

    const handleMessage = (event) => {
      if (event.origin !== window.location.origin) {
        return;
      }

      if (
        !event.data ||
        typeof event.data !== "object" ||
        event.data.type !== BANNERGRESS_AUTH_COMPLETE_MESSAGE
      ) {
        return;
      }

      debugLog("Received auth completion message.", event.data);
      closeAuthPopup();
      setIsAuthenticating(false);

      if (event.data.success) {
        void refreshAuthStatus({
          suppressLoading: true,
          announceAuthenticated: true,
          forceRefresh: true,
        });
        return;
      }

      setFeedback({
        severity: "error",
        message:
          typeof event.data.message === "string"
            ? event.data.message
            : t("Bannergress authentication failed."),
      });
      void refreshAuthStatus({ suppressLoading: true, forceRefresh: true });
    };

    window.addEventListener("storage", handleStorage);
    window.addEventListener("message", handleMessage);
    window.addEventListener(
      BANNERGRESS_AUTH_REQUEST_EVENT,
      openAuthenticationPopup
    );

    if (authSupportedOrigin) {
      void refreshAuthStatus({ suppressLoading: true });
    } else {
      setIsCheckingAuth(false);
    }

    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("message", handleMessage);
      window.removeEventListener(
        BANNERGRESS_AUTH_REQUEST_EVENT,
        openAuthenticationPopup
      );
      closeAuthPopup();
    };
  }, [authSupportedOrigin, isBannerTogetherRoute]);

  // English keys (compared below); translated where shown.
  let authButtonLabel = tk("Authenticate");
  let authButtonDisabled = false;

  if (!authSupportedOrigin) {
    authButtonLabel = tk("Auth Unavailable Here");
    authButtonDisabled = true;
  } else if (authStatus?.authenticated) {
    authButtonLabel = tk("Authenticated");
    authButtonDisabled = true;
  } else if (isCheckingAuth) {
    authButtonLabel = tk("Checking...");
    authButtonDisabled = true;
  } else if (isAuthenticating) {
    authButtonLabel = tk("Authenticating...");
    authButtonDisabled = true;
  }

  const agentName = authStatus?.authenticated ? displayName : null;
  const authButtonTitle = authStatus?.authenticated
    ? agentName
      ? t("Signed in with Bannergress as {agent}", { agent: agentName })
      : t("Signed in with Bannergress")
    : authButtonLabel === "Authenticate"
      ? t("Sign in with Bannergress")
      : t(authButtonLabel);
  // Signed out: a labelled "Sign in" button instead of a bare icon, so new
  // visitors can tell where to sign in. While a stored session is being
  // checked the old icon placeholder stays, so signed-in people don't see a
  // Sign in button flash before their avatar.
  const showSignInButton =
    authSupportedOrigin && !authStatus?.authenticated && !(isCheckingAuth && hasStoredSession);
  const closeMoreMenu = () => setMoreMenuAnchor(null);

  const handleInstallClick = async () => {
    closeMoreMenu();

    if (installMode === "prompt") {
      const outcome = await promptInstall();

      if (outcome !== "unavailable") {
        return;
      }
    }

    setInstallHelpMode(installMode === "prompt" ? "manual" : installMode);
  };

  return (
    <>
      <header className="ob-bar">
        <BackButton />
        <button
          type="button"
          className="ob-brand sl"
          onClick={onTitleClick}
          aria-label={t("Go to home page")}
        >
          <AppLogo />
          <span className="ob-brand-text">{title || "OpenBanners"}</span>
        </button>
        <div className="ob-bar-actions">
          {showSignInButton ? (
            <button
              type="button"
              className="btn filled sl ob-signin"
              title={isAuthenticating ? t("Authenticating...") : t("Sign in with Bannergress")}
              onClick={handleAuthButtonClick}
              disabled={isAuthenticating}
              aria-busy={isAuthenticating || undefined}
            >
              {isAuthenticating ? (
                <CircularProgress size={18} color="inherit" aria-hidden="true" />
              ) : (
                <Login aria-hidden="true" />
              )}
              <span className="ob-signin-label">{t("Sign in")}</span>
            </button>
          ) : authStatus?.authenticated ? (
            <AccountButton
              agentName={agentName}
              title={authButtonTitle}
            />
          ) : (
            <button
              type="button"
              className="icon-btn sl"
              aria-label={t(authButtonLabel)}
              title={authButtonTitle}
              onClick={handleAuthButtonClick}
              disabled={authButtonDisabled && !authStatus?.authenticated}
              aria-disabled={authButtonDisabled}
            >
              {authButtonLabel === "Authenticate" ? (
                <Login />
              ) : (
                <AccountCircleOutlined />
              )}
            </button>
          )}
          <button
            type="button"
            className="icon-btn sl"
            aria-label={t("More options")}
            aria-haspopup="menu"
            aria-expanded={Boolean(moreMenuAnchor)}
            onClick={(event) => setMoreMenuAnchor(event.currentTarget)}
          >
            <MoreVert />
          </button>
          <Menu
            anchorEl={moreMenuAnchor}
            open={Boolean(moreMenuAnchor)}
            onClose={closeMoreMenu}
            anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
            transformOrigin={{ vertical: "top", horizontal: "right" }}
          >
            {showSignInButton ? (
              <MenuItem
                disabled={isAuthenticating}
                onClick={() => {
                  closeMoreMenu();
                  handleAuthButtonClick();
                }}
              >
                <ListItemIcon>
                  <Login fontSize="small" />
                </ListItemIcon>
                <ListItemText>{t("Sign in with Bannergress")}</ListItemText>
              </MenuItem>
            ) : null}
            {showSignInButton ? <Divider /> : null}
            <MenuItem
              onClick={() => {
                closeMoreMenu();
                handleRerouterClick();
              }}
            >
              <ListItemIcon>
                <AltRoute fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Reroute Banner")}</ListItemText>
            </MenuItem>
            <MenuItem
              onClick={() => {
                closeMoreMenu();
                navigate("/planner");
              }}
            >
              <ListItemIcon>
                <EventNote fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Mission Day planner")}</ListItemText>
            </MenuItem>
            {appPlatform !== "ios" ? (
              <MenuItem
                onClick={() => {
                  closeMoreMenu();
                  setInstallHelpMode(appPlatform);
                }}
              >
                <ListItemIcon>
                  <InstallMobile fontSize="small" />
                </ListItemIcon>
                <ListItemText>{t("Get the app")}</ListItemText>
              </MenuItem>
            ) : installMode !== "installed" ? (
              <MenuItem onClick={handleInstallClick}>
                <ListItemIcon>
                  <InstallMobile fontSize="small" />
                </ListItemIcon>
                <ListItemText>{t("Install web app")}</ListItemText>
              </MenuItem>
            ) : null}
            <MenuItem
              onClick={() => {
                closeMoreMenu();
                setOverlayDownloadOpen(true);
              }}
            >
              <ListItemIcon>
                <Download fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Download OpenBanners Overlay")}</ListItemText>
            </MenuItem>
            <MenuItem
              onClick={() => {
                closeMoreMenu();
                setTelegramJoinOpen(true);
              }}
            >
              <ListItemIcon>
                <Telegram fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Join on Telegram")}</ListItemText>
            </MenuItem>
            <MenuItem
              onClick={() => {
                closeMoreMenu();
                navigate("/translate");
              }}
            >
              <ListItemIcon>
                <Translate fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Translation editor")}</ListItemText>
            </MenuItem>
            <MenuItem
              onClick={() => {
                closeMoreMenu();
                setSettingsOpen(true);
              }}
            >
              <ListItemIcon>
                <SettingsIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Settings")}</ListItemText>
            </MenuItem>
            <Divider />
            <MenuItem
              component="a"
              href="https://github.com/Gamer1120/OpenBanners"
              target="_blank"
              rel="noopener noreferrer"
              onClick={closeMoreMenu}
            >
              <ListItemIcon>
                <GitHub fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Source code")}</ListItemText>
            </MenuItem>
            {/* The store badges side by side (two menu items, so arrow keys reach them). */}
            {STORE_BADGES.map((badge) => (
              <MenuItem
                key={badge.key}
                component="a"
                href={badge.href}
                target="_blank"
                rel="noopener noreferrer"
                className="ob-menu-badge"
                onClick={closeMoreMenu}
              >
                <img src={badge.src} alt={badge.alt()} width={114} height={44} />
              </MenuItem>
            ))}
            <MenuItem
              onClick={() => {
                closeMoreMenu();
                navigate("/privacy");
              }}
            >
              <ListItemIcon>
                <PrivacyTip fontSize="small" />
              </ListItemIcon>
              <ListItemText>{t("Privacy")}</ListItemText>
            </MenuItem>
          </Menu>
        </div>
      </header>
      {settingsOpen ? <SettingsDialog onClose={() => setSettingsOpen(false)} /> : null}
      {installHelpMode ? (
        <InstallAppDialog mode={installHelpMode} onClose={() => setInstallHelpMode(null)} />
      ) : null}
      {overlayDownloadOpen ? <OverlayDownloadDialog onClose={() => setOverlayDownloadOpen(false)} /> : null}
      {telegramJoinOpen ? <TelegramJoinDialog onClose={() => setTelegramJoinOpen(false)} /> : null}
      {inAppBrowser ? (
        <InAppBrowserDialog
          info={inAppBrowser}
          onClose={() => setInAppBrowser(null)}
          onContinue={() => {
            setInAppBrowser(null);
            void openAuthenticationPopup({ force: true });
          }}
        />
      ) : null}
      <Snackbar
        open={Boolean(feedback)}
        autoHideDuration={4500}
        onClose={() => setFeedback(null)}
      >
        {feedback ? (
          <Alert
            severity={feedback.severity}
            onClose={() => setFeedback(null)}
            sx={{ width: "100%" }}
          >
            {feedback.message}
          </Alert>
        ) : null}
      </Snackbar>
    </>
  );
}
