import React from "react";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { vi } from "vitest";
import BannerInfo from "./BannerInfo";
import { OVERLAY_LINKS } from "./OverlayDownloadDialog";
import {
  APP_LAUNCH_TIMEOUT_MS,
  APP_LATE_LAUNCH_MS,
  buildOverlayPlanIntentUrl,
  buildOverlayPlanLink,
  buildOverlayStartIntentUrl,
  buildOverlayStartLink,
  isAndroidDevice,
  isAndroidUserAgent,
  isOverlayMissingSearch,
  watchAppLaunch,
  withoutOverlayMissing,
} from "../overlayLink";

const banner = {
  id: "my-banner",
  title: "My Banner",
  startLatitude: 52.2,
  startLongitude: 6.9,
};

const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36";
const TELEGRAM_ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UQ1A.240205.004; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.6723.107 Mobile Safari/537.36 Telegram-Android/11.4.2 (Google Pixel 7; Android 14; SDK 34; AVERAGE)";
const DESKTOP_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36";

function renderRow() {
  return render(
    <MemoryRouter>
      <BannerInfo banner={banner} variant="row" />
    </MemoryRouter>
  );
}

function stubUserAgent(userAgent) {
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("overlay links carry the banner, the start flag and the site", () => {
  expect(buildOverlayStartLink("my banner", "https://test.openbanners.org")).toBe(
    "openbanners-overlay://banner/my%20banner?start=1&origin=https%3A%2F%2Ftest.openbanners.org"
  );
  expect(buildOverlayStartIntentUrl("my-banner", "https://openbanners.org")).toBe(
    "intent://banner/my-banner?start=1&origin=https%3A%2F%2Fopenbanners.org" +
      "#Intent;scheme=openbanners-overlay;package=org.openbanners.overlay;" +
      "S.browser_fallback_url=https%3A%2F%2Fopenbanners.org%2Fbanner%2Fmy-banner%3Foverlay%3Dmissing;end"
  );
  expect(buildOverlayPlanIntentUrl("plan1", "https://test.openbanners.org")).toBe(
    "intent://plan/plan1?start=1&origin=https%3A%2F%2Ftest.openbanners.org" +
      "#Intent;scheme=openbanners-overlay;package=org.openbanners.overlay;" +
      "S.browser_fallback_url=https%3A%2F%2Ftest.openbanners.org%2Fplanner%2Fplan1%3Foverlay%3Dmissing;end"
  );
  // Without a known site the fallback is still the latest release.
  expect(buildOverlayStartIntentUrl("my-banner")).toContain(
    "S.browser_fallback_url=https%3A%2F%2Fgithub.com%2FGamer1120%2FOpenBanners-overlay%2Freleases%2Flatest;end"
  );
  expect(isOverlayMissingSearch("?overlay=missing")).toBe(true);
  expect(isOverlayMissingSearch("?overlay=other")).toBe(false);
  expect(withoutOverlayMissing("?a=1&overlay=missing")).toBe("?a=1");
  expect(withoutOverlayMissing("?overlay=missing")).toBe("");
  expect(isAndroidUserAgent(ANDROID_UA)).toBe(true);
  expect(isAndroidUserAgent(DESKTOP_UA)).toBe(false);
});

test("start row on desktop: Navigate to Start Point, Download OpenBanners Overlay, Share; no heading", () => {
  stubUserAgent(DESKTOP_UA);
  renderRow();
  const list = screen.getByRole("list", { name: "Start this banner" });
  const labels = within(list)
    .getAllByRole("button")
    .map((button) => button.textContent);

  expect(labels).toEqual(["Navigate to Start Point", "Download OpenBanners Overlay", "Share"]);
  expect(screen.queryByRole("heading", { name: "Start this banner" })).toBeNull();
  expect(screen.queryByText("Start this banner")).toBeNull();
  expect(screen.queryByRole("button", { name: "Open BannerGuider" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Start with OpenBanners Overlay" })).toBeNull();
});

test("desktop: Download OpenBanners Overlay opens the download options with a QR code per link", async () => {
  const user = userEvent.setup();
  stubUserAgent(DESKTOP_UA);
  renderRow();
  await user.click(screen.getByRole("button", { name: "Download OpenBanners Overlay" }));

  const dialog = screen.getByRole("dialog", { name: "Download OpenBanners Overlay" });
  const links = [
    ["Open in Google Play", "Google Play", OVERLAY_LINKS.play],
    ["Open in F-Droid", "F-Droid", OVERLAY_LINKS.fdroid],
    ["Download the latest release", "GitHub", OVERLAY_LINKS.githubRelease],
  ];
  for (const [linkName, qrName, href] of links) {
    expect(within(dialog).getByRole("link", { name: linkName })).toHaveAttribute("href", href);
    const qr = within(dialog).getByRole("img", { name: `QR code for ${qrName}` });
    expect(qr).toHaveAttribute("data-qr-value", href);
    // Drawn locally: an inline SVG with modules, no external image.
    expect(qr.tagName.toLowerCase()).toBe("svg");
    expect(qr.querySelector("path").getAttribute("d")).toMatch(/^M\d/);
  }
  expect(dialog.querySelector("img")).toBeNull();
});

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

// jsdom has no navigator.maxTouchPoints.
function stubTouchPoints(count) {
  Object.defineProperty(window.navigator, "maxTouchPoints", { value: count, configurable: true });
}

function renderRowWithWalk() {
  return render(
    <MemoryRouter initialEntries={["/banner/my-banner"]}>
      <Routes>
        <Route path="/banner/:bannerId" element={<BannerInfo banner={banner} variant="row" />} />
        <Route path="/banner/:bannerId/walk" element={<ShowLocation />} />
      </Routes>
    </MemoryRouter>
  );
}

const rowLabels = () =>
  within(screen.getByRole("list", { name: "Start this banner" }))
    .getAllByRole("button")
    .map((button) => button.textContent);

describe("Start walk mode instead of Start with Overlay on iPhone/iPad", () => {
  afterEach(() => {
    delete window.navigator.maxTouchPoints;
  });

  test("iPhone: Start walk mode in the Overlay's place, from the first render", () => {
    stubUserAgent(IPHONE_UA);
    stubTouchPoints(5);
    // While the banner loads (the page's placeholder) it is already the walk button: no swap later.
    const { unmount } = render(
      <MemoryRouter>
        <BannerInfo banner={{}} loading variant="row" />
      </MemoryRouter>
    );
    expect(rowLabels()).toEqual(["Navigate to Start Point", "BannerGuider", "Start walk mode", "Share"]);
    expect(screen.queryByRole("button", { name: "Start with OpenBanners Overlay" })).toBeNull();
    unmount();

    renderRow();
    expect(rowLabels()).toEqual(["Navigate to Start Point", "BannerGuider", "Start walk mode", "Share"]);
    expect(screen.queryByRole("button", { name: "Start with OpenBanners Overlay" })).toBeNull();
  });

  test("iPhone: the button opens /banner/:id/walk", async () => {
    const user = userEvent.setup();
    stubUserAgent(IPHONE_UA);
    stubTouchPoints(5);
    renderRowWithWalk();
    const walk = screen.getByRole("button", { name: "Start walk mode" });
    expect(walk).toHaveClass("bi-row-btn");
    await user.click(walk);
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/banner\/my-banner\/walk$/);
  });

  test("iPad that reports itself as a Mac (touch): Start walk mode", () => {
    stubUserAgent(MAC_UA);
    stubTouchPoints(5);
    renderRow();
    expect(rowLabels()).toEqual(["Navigate to Start Point", "BannerGuider", "Start walk mode", "Share"]);
  });

  test("Android keeps Start with Overlay; desktop and a real Mac get the download button; no walk button", () => {
    for (const [userAgent, touch, expected] of [
      [ANDROID_UA, 5, ["Navigate to Start Point", "Start with Overlay", "Share"]],
      [DESKTOP_UA, 0, ["Navigate to Start Point", "Download OpenBanners Overlay", "Share"]],
      [MAC_UA, 0, ["Navigate to Start Point", "Download OpenBanners Overlay", "Share"]],
    ]) {
      vi.restoreAllMocks();
      stubUserAgent(userAgent);
      stubTouchPoints(touch);
      const { unmount } = renderRow();
      expect(rowLabels()).toEqual(expected);
      expect(screen.queryByRole("button", { name: "Start walk mode" })).toBeNull();
      unmount();
    }
  });
});

describe("no BannerGuider on Android", () => {
  test("hidden with an Android user agent (Chrome, WebView), in both layouts", () => {
    for (const userAgent of [ANDROID_UA, TELEGRAM_ANDROID_UA]) {
      vi.restoreAllMocks();
      stubUserAgent(userAgent);
      const { unmount } = renderRow();
      expect(rowLabels()).toEqual(["Navigate to Start Point", "Start with Overlay", "Share"]);
      expect(screen.queryByRole("button", { name: "Open BannerGuider" })).toBeNull();
      unmount();
      const card = render(
        <MemoryRouter>
          <BannerInfo banner={banner} />
        </MemoryRouter>
      );
      expect(screen.queryByText("Open BannerGuider")).toBeNull();
      card.unmount();
    }
  });

  test("hidden when client hints say Android", () => {
    expect(isAndroidDevice({ userAgent: DESKTOP_UA, userAgentData: { platform: "Android" } })).toBe(true);
  });

  test("shown on iPhone, not on desktop (no BannerGuider on desktop either)", () => {
    stubUserAgent(IPHONE_UA);
    const iphone = renderRow();
    expect(screen.getByRole("button", { name: "Open BannerGuider" })).toBeInTheDocument();
    iphone.unmount();
    stubUserAgent(DESKTOP_UA);
    renderRow();
    expect(screen.queryByRole("button", { name: "Open BannerGuider" })).toBeNull();
    expect(isAndroidDevice({ userAgent: IPHONE_UA })).toBe(false);
    expect(isAndroidDevice({ userAgent: DESKTOP_UA, userAgentData: { platform: "Windows" } })).toBe(false);
  });
});

test("Start with Overlay on Android opens the app at mission 1", async () => {
  const user = userEvent.setup();
  stubUserAgent(ANDROID_UA);
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, origin: "https://test.openbanners.org", assign });

  renderRow();
  await user.click(screen.getByRole("button", { name: "Start with OpenBanners Overlay" }));

  expect(assign).toHaveBeenCalledWith(
    buildOverlayStartIntentUrl("my-banner", "https://test.openbanners.org")
  );
});

function ShowLocation() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

function renderBannerPage(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="/banner/:bannerId"
          element={
            <>
              <BannerInfo banner={banner} variant="row" />
              <ShowLocation />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

test("no Start with Overlay on desktop (the download button replaces it)", () => {
  stubUserAgent(DESKTOP_UA);
  renderRow();
  expect(screen.queryByRole("button", { name: "Start with OpenBanners Overlay" })).toBeNull();
  expect(screen.getByRole("button", { name: "Download OpenBanners Overlay" })).toBeInTheDocument();
});

test("?overlay=missing (intent fallback) opens the install dialog once and drops the parameter", async () => {
  renderBannerPage("/banner/my-banner?overlay=missing&x=1");

  const dialog = await screen.findByRole("dialog", { name: "Install or update OpenBanners Overlay" });
  expect(within(dialog).getByText(/isn’t installed on this phone/)).toBeInTheDocument();
  expect(within(dialog).getByRole("link", { name: "Open in Google Play" })).toBeInTheDocument();
  expect(within(dialog).getByRole("link", { name: "Download the latest release" })).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Open in Bannergress Overlay" })).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("/banner/my-banner?x=1");
});

// Like the banner page: a loading placeholder with its own BannerInfo, then
// the real content (a new BannerInfo) once the banner has loaded.
function LoadingThenReady({ ready }) {
  return (
    <React.Fragment key={ready ? "ready" : "loading"}>
      <BannerInfo banner={ready ? banner : {}} loading={!ready} variant="row" />
      <ShowLocation />
    </React.Fragment>
  );
}

test("?overlay=missing while the banner loads: the dialog shows once it has loaded", async () => {
  const page = (ready) => (
    <MemoryRouter initialEntries={["/banner/my-banner?overlay=missing"]}>
      <Routes>
        <Route path="/banner/:bannerId" element={<LoadingThenReady ready={ready} />} />
      </Routes>
    </MemoryRouter>
  );
  const { rerender } = render(page(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByTestId("location")).toHaveTextContent("/banner/my-banner?overlay=missing");

  rerender(page(true));
  expect(await screen.findByRole("dialog", { name: "Install or update OpenBanners Overlay" })).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent(/^\/banner\/my-banner$/);
});

test("no dialog without ?overlay=missing", () => {
  renderBannerPage("/banner/my-banner");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("Open in Bannergress Overlay shares the Bannergress link", async () => {
  const user = userEvent.setup();
  const share = vi.fn(() => Promise.resolve());
  Object.defineProperty(window.navigator, "share", { value: share, configurable: true });

  renderBannerPage("/banner/my-banner?overlay=missing");
  await user.click(await screen.findByRole("button", { name: "Open in Bannergress Overlay" }));

  expect(share).toHaveBeenCalledWith({
    title: "My Banner",
    text: "https://bannergress.com/banner/my-banner",
  });
});

test("Open in Bannergress Overlay copies the link without navigator.share", async () => {
  const user = userEvent.setup();
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(window.navigator, "share", { value: undefined, configurable: true });
  Object.defineProperty(window.navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });

  renderBannerPage("/banner/my-banner?overlay=missing");
  await user.click(await screen.findByRole("button", { name: "Open in Bannergress Overlay" }));

  expect(writeText).toHaveBeenCalledWith("https://bannergress.com/banner/my-banner");
  expect(await screen.findByText("Bannergress link copied to clipboard.")).toBeInTheDocument();
});

function setVisibility(state) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("app link that doesn't leave the page", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    delete document.visibilityState;
  });

  test("watchAppLaunch calls back only when the page is still in front", () => {
    const stayed = vi.fn();
    watchAppLaunch(stayed);
    vi.advanceTimersByTime(APP_LAUNCH_TIMEOUT_MS - 1);
    expect(stayed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stayed).toHaveBeenCalledTimes(1);

    for (const leave of [
      () => setVisibility("hidden"),
      () => window.dispatchEvent(new Event("blur")),
      () => window.dispatchEvent(new Event("pagehide")),
    ]) {
      const notCalled = vi.fn();
      watchAppLaunch(notCalled);
      vi.advanceTimersByTime(300);
      leave();
      setVisibility("visible");
      vi.advanceTimersByTime(APP_LAUNCH_TIMEOUT_MS * 2);
      expect(notCalled).not.toHaveBeenCalled();
    }

    const cancelled = vi.fn();
    const stop = watchAppLaunch(cancelled);
    stop();
    vi.advanceTimersByTime(APP_LAUNCH_TIMEOUT_MS * 2);
    expect(cancelled).not.toHaveBeenCalled();
  });

  test("Chrome on Android: the intent fires, and the dialog shows when nothing happens", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    stubUserAgent(ANDROID_UA);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: "https://openbanners.org", assign });

    renderRow();
    await user.click(screen.getByRole("button", { name: "Start with OpenBanners Overlay" }));
    expect(assign).toHaveBeenCalledWith(buildOverlayStartIntentUrl("my-banner", "https://openbanners.org"));
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(() => vi.advanceTimersByTime(APP_LAUNCH_TIMEOUT_MS + 10));
    const dialog = screen.getByRole("dialog", { name: "Install or update OpenBanners Overlay" });
    expect(within(dialog).getByText(/didn’t open/)).toBeInTheDocument();
  });

  test("Chrome on Android: no dialog when the app opened (page hidden)", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    stubUserAgent(ANDROID_UA);
    vi.stubGlobal("location", { ...window.location, origin: "https://openbanners.org", assign: vi.fn() });

    renderRow();
    await user.click(screen.getByRole("button", { name: "Start with OpenBanners Overlay" }));
    act(() => setVisibility("hidden"));
    await act(() => vi.advanceTimersByTime(APP_LAUNCH_TIMEOUT_MS * 3));
    act(() => setVisibility("visible"));
    await act(() => vi.advanceTimersByTime(APP_LAUNCH_TIMEOUT_MS * 3));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("watchAppLaunch: onLateLaunch only when the page is hidden soon after the dialog", () => {
    const stayed = vi.fn();
    const late = vi.fn();
    watchAppLaunch(stayed, { onLateLaunch: late });
    vi.advanceTimersByTime(APP_LAUNCH_TIMEOUT_MS);
    expect(stayed).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("blur"));
    expect(late).not.toHaveBeenCalled();
    setVisibility("hidden");
    expect(late).toHaveBeenCalledTimes(1);
    setVisibility("visible");
    setVisibility("hidden");
    expect(late).toHaveBeenCalledTimes(1);
    setVisibility("visible");

    const tooLate = vi.fn();
    watchAppLaunch(() => {}, { onLateLaunch: tooLate });
    vi.advanceTimersByTime(APP_LAUNCH_TIMEOUT_MS + APP_LATE_LAUNCH_MS + 1);
    setVisibility("hidden");
    setVisibility("visible");
    expect(tooLate).not.toHaveBeenCalled();
  });

  test("Chrome on Android: the didn't-open dialog closes again when the app turns up late", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    stubUserAgent(ANDROID_UA);
    vi.stubGlobal("location", { ...window.location, origin: "https://openbanners.org", assign: vi.fn() });

    renderRow();
    await user.click(screen.getByRole("button", { name: "Start with OpenBanners Overlay" }));
    await act(() => vi.advanceTimersByTime(APP_LAUNCH_TIMEOUT_MS + 10));
    expect(screen.getByRole("dialog", { name: "Install or update OpenBanners Overlay" })).toBeInTheDocument();
    act(() => setVisibility("hidden"));
    act(() => setVisibility("visible"));
    await act(() => vi.advanceTimersByTime(500));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("Telegram on Android: the dialog first, with the app link, Open in browser and the install options", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    stubUserAgent(TELEGRAM_ANDROID_UA);
    const assign = vi.fn();
    vi.stubGlobal("location", {
      ...window.location,
      origin: "https://openbanners.org",
      href: "https://openbanners.org/banner/my-banner",
      assign,
    });

    renderRow();
    await user.click(screen.getByRole("button", { name: "Start with OpenBanners Overlay" }));
    expect(assign).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Start with OpenBanners Overlay" });
    expect(within(dialog).getByText(/can’t open other apps/)).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Open in browser" }).getAttribute("href")).toMatch(
      /^intent:\/\/openbanners\.org\/banner\/my-banner#Intent;scheme=https;/
    );
    expect(within(dialog).getByRole("link", { name: "Open in F-Droid" })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Start with Overlay" }));
    expect(assign).toHaveBeenCalledWith(buildOverlayStartLink("my-banner", "https://openbanners.org"));
    expect(within(dialog).queryByRole("status")).toBeNull();
    await act(() => vi.advanceTimersByTime(APP_LAUNCH_TIMEOUT_MS + 10));
    expect(within(dialog).getByRole("status")).toHaveTextContent(/The app didn’t open/);

    // Tried again and the app opened this time: no new note.
    await user.click(within(dialog).getByRole("button", { name: "Start with Overlay" }));
    act(() => setVisibility("hidden"));
    await act(() => vi.advanceTimersByTime(APP_LAUNCH_TIMEOUT_MS + 10));
    expect(within(dialog).queryByRole("status")).toBeNull();
  });
});

test("plan app link", () => {
  expect(buildOverlayPlanLink("p1", "https://openbanners.org")).toBe(
    "openbanners-overlay://plan/p1?start=1&origin=https%3A%2F%2Fopenbanners.org"
  );
});
