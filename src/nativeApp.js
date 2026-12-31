import { isIos, isRunningStandalone } from "./pwaInstall";

// The native OpenBanners Android app (org.openbanners.app, separate repo
// Gamer1120/OpenBanners-app), on Google Play and F-Droid since 2026-12-31.
// More menu → "Get the app" on Android and desktop (iOS keeps "Install web
// app"), and a one-time bar at the bottom for Android browsers (AppPromoBar).

export const NATIVE_APP_PACKAGE = "org.openbanners.app";

export const NATIVE_APP_LINKS = {
  play: "https://play.google.com/store/apps/details?id=org.openbanners.app",
  fdroid: "https://f-droid.org/packages/org.openbanners.app/",
};

export const APP_BAR_DISMISSED_KEY = "openbanners-app-bar-dismissed";

const navOf = (win) => win?.navigator ?? null;

export function isAndroid(nav = typeof navigator === "undefined" ? null : navigator) {
  return /Android/i.test(nav?.userAgent ?? "");
}

// "ios" | "android" | "desktop" (everything else, e.g. Windows, macOS, Linux).
export function getAppPlatform(nav = typeof navigator === "undefined" ? null : navigator) {
  if (isIos(nav)) {
    return "ios";
  }

  return isAndroid(nav) ? "android" : "desktop";
}

// A Custom Tab opened by the app sends the app as referrer
// (android-app://org.openbanners.app). The app has no WebView of its own.
export function isOpenedFromNativeApp(win = typeof window === "undefined" ? null : window) {
  return String(win?.document?.referrer || "").startsWith(`android-app://${NATIVE_APP_PACKAGE}`);
}

export function isAppBarDismissed(storage = typeof window === "undefined" ? null : window.localStorage) {
  try {
    return storage?.getItem(APP_BAR_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function dismissAppBar(storage = typeof window === "undefined" ? null : window.localStorage) {
  try {
    storage?.setItem(APP_BAR_DISMISSED_KEY, "1");
  } catch {
    // Private mode without storage: the bar just comes back next visit.
  }
}

// Only in an Android browser: not on desktop or iOS, not in the installed web
// app (standalone), not when the app itself opened the page, and never again
// once closed.
export function shouldShowAppBar(win = typeof window === "undefined" ? null : window) {
  if (!win) {
    return false;
  }

  let storage = null;
  try {
    storage = win.localStorage;
  } catch {
    storage = null;
  }

  return (
    getAppPlatform(navOf(win)) === "android" &&
    !isRunningStandalone(win) &&
    !isOpenedFromNativeApp(win) &&
    !isAppBarDismissed(storage)
  );
}
