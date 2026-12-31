import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APP_BAR_DISMISSED_KEY,
  dismissAppBar,
  getAppPlatform,
  isAppBarDismissed,
  isOpenedFromNativeApp,
  shouldShowAppBar,
} from "./nativeApp";

const UA = {
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
  desktop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
};

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
    data,
  };
}

function fakeWindow({ userAgent = UA.android, standalone = false, referrer = "", storage = memoryStorage(), platform = "" } = {}) {
  return {
    navigator: { userAgent, platform, maxTouchPoints: 5 },
    matchMedia: (query) => ({ matches: standalone && query === "(display-mode: standalone)" }),
    document: { referrer },
    localStorage: storage,
  };
}

describe("nativeApp", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("tells Android, iOS (incl. iPadOS as a Mac) and desktop apart", () => {
    expect(getAppPlatform({ userAgent: UA.android })).toBe("android");
    expect(getAppPlatform({ userAgent: UA.iphone })).toBe("ios");
    expect(getAppPlatform({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 5 })).toBe("ios");
    expect(getAppPlatform({ userAgent: UA.desktop })).toBe("desktop");
    expect(getAppPlatform({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 0 })).toBe("desktop");
  });

  it("shows the bar only in an Android browser", () => {
    expect(shouldShowAppBar(fakeWindow())).toBe(true);
    expect(shouldShowAppBar(fakeWindow({ userAgent: UA.iphone }))).toBe(false);
    expect(shouldShowAppBar(fakeWindow({ userAgent: UA.desktop }))).toBe(false);
  });

  it("hides the bar in the installed web app and when the app opened the page", () => {
    expect(shouldShowAppBar(fakeWindow({ standalone: true }))).toBe(false);
    expect(isOpenedFromNativeApp(fakeWindow({ referrer: "android-app://org.openbanners.app/" }))).toBe(true);
    expect(shouldShowAppBar(fakeWindow({ referrer: "android-app://org.openbanners.app/" }))).toBe(false);
    expect(isOpenedFromNativeApp(fakeWindow({ referrer: "https://t.me/" }))).toBe(false);
  });

  it("remembers that the bar was closed", () => {
    const storage = memoryStorage();
    const win = fakeWindow({ storage });
    expect(isAppBarDismissed(storage)).toBe(false);
    dismissAppBar(storage);
    expect(storage.data[APP_BAR_DISMISSED_KEY]).toBe("1");
    expect(isAppBarDismissed(storage)).toBe(true);
    expect(shouldShowAppBar(win)).toBe(false);
  });

  it("survives storage that throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(() => dismissAppBar(broken)).not.toThrow();
    expect(isAppBarDismissed(broken)).toBe(false);
    expect(shouldShowAppBar(fakeWindow({ storage: broken }))).toBe(true);
  });

  it("uses window.localStorage by default", () => {
    dismissAppBar();
    expect(window.localStorage.getItem(APP_BAR_DISMISSED_KEY)).toBe("1");
    expect(isAppBarDismissed()).toBe(true);
  });
});
