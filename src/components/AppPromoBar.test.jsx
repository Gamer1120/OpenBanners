import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AppPromoBar from "./AppPromoBar";
import { APP_BAR_DISMISSED_KEY, NATIVE_APP_LINKS } from "../nativeApp";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1";

function setUserAgent(userAgent) {
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent);
}

describe("AppPromoBar", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.matchMedia;
    window.localStorage.clear();
  });

  it("points Android browsers to the app and opens the store badges", async () => {
    setUserAgent(ANDROID);
    const user = userEvent.setup();
    render(<AppPromoBar />);
    const bar = screen.getByRole("complementary", { name: /get the app/i });
    await user.click(within(bar).getByRole("button", { name: /openbanners is now an app/i }));
    const dialog = await screen.findByRole("dialog", { name: /get the app/i });
    expect(within(dialog).getByRole("link", { name: /get it on google play/i })).toHaveAttribute("href", NATIVE_APP_LINKS.play);
    expect(within(dialog).getByRole("link", { name: /get it on f-droid/i })).toHaveAttribute("href", NATIVE_APP_LINKS.fdroid);
    // Phones get no QR codes.
    expect(within(dialog).queryByRole("img", { name: /qr code/i })).toBeNull();
  });

  it("closes for good", async () => {
    setUserAgent(ANDROID);
    const user = userEvent.setup();
    const { unmount } = render(<AppPromoBar />);
    await user.click(screen.getByRole("button", { name: /close/i }));
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(window.localStorage.getItem(APP_BAR_DISMISSED_KEY)).toBe("1");
    unmount();
    render(<AppPromoBar />);
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("isn't shown on desktop, iOS or in the installed web app", () => {
    setUserAgent(DESKTOP);
    const first = render(<AppPromoBar />);
    expect(screen.queryByRole("complementary")).toBeNull();
    first.unmount();

    vi.restoreAllMocks();
    setUserAgent(IPHONE);
    const second = render(<AppPromoBar />);
    expect(screen.queryByRole("complementary")).toBeNull();
    second.unmount();

    vi.restoreAllMocks();
    setUserAgent(ANDROID);
    window.matchMedia = (query) => ({ matches: query === "(display-mode: standalone)" });
    render(<AppPromoBar />);
    expect(screen.queryByRole("complementary")).toBeNull();
  });
});
