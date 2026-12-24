import React from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FESTIVE_STORAGE_KEY, isFestiveActive, isFestiveSeason, setFestiveEnabled } from "./festive";
import FestiveLayer, { SNOWFLAKE_COUNT } from "./components/FestiveLayer";

const local = (y, m, d, h = 12) => new Date(y, m - 1, d, h);

describe("festive season", () => {
  it("runs from 1 December to 6 January, local date", () => {
    expect(isFestiveSeason(local(2026, 11, 30, 23))).toBe(false);
    expect(isFestiveSeason(local(2026, 12, 1, 0))).toBe(true);
    expect(isFestiveSeason(local(2026, 12, 24))).toBe(true);
    expect(isFestiveSeason(local(2027, 1, 1))).toBe(true);
    expect(isFestiveSeason(local(2027, 1, 6, 23))).toBe(true);
    expect(isFestiveSeason(local(2027, 1, 7, 0))).toBe(false);
    expect(isFestiveSeason(local(2027, 7, 1))).toBe(false);
  });
});

describe("festive choice", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.useRealTimers());

  it("is on by default in season and remembers off/on", () => {
    expect(isFestiveActive(local(2026, 12, 24))).toBe(true);
    setFestiveEnabled(false);
    expect(window.localStorage.getItem(FESTIVE_STORAGE_KEY)).toBe("off");
    expect(isFestiveActive(local(2026, 12, 24))).toBe(false);
    setFestiveEnabled(true);
    expect(isFestiveActive(local(2026, 12, 24))).toBe(true);
    expect(isFestiveActive(local(2027, 3, 1))).toBe(false);
  });

  it("renders the snow layer only when active and follows the toggle", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(local(2026, 12, 24));
    render(<FestiveLayer />);
    expect(screen.getByTestId("festive-snow").children).toHaveLength(SNOWFLAKE_COUNT);
    expect(document.documentElement.dataset.festive).toBe("on");
    act(() => setFestiveEnabled(false));
    expect(screen.queryByTestId("festive-snow")).toBeNull();
    expect(document.documentElement.dataset.festive).toBeUndefined();
  });

  it("shows nothing outside the season", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(local(2027, 2, 1));
    render(<FestiveLayer />);
    expect(screen.queryByTestId("festive-snow")).toBeNull();
  });
});
