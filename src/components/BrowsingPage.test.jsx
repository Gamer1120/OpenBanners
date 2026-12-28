import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, test, vi } from "vitest";
import BrowsingPage from "./BrowsingPage";
import Home from "./Home";
import SearchResults from "./SearchResults";
import { DEFAULT_BANNER_FILTERS } from "../bannerFilters";
import {
  getBrowseStateScope,
  readBrowseState,
  saveBrowseState,
} from "../browseState";
import { clearHistoryEntryState } from "../scrollRestoration";

const theme = createTheme({
  palette: {
    mode: "dark",
  },
});

function jsonResponse(data) {
  return Promise.resolve({
    json: () => Promise.resolve(data),
  });
}

function renderWithProviders(ui, { route = "/browse/restored-place" } = {}) {
  return render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </ThemeProvider>
  );
}

function getBannerFetchCalls() {
  return global.fetch.mock.calls.filter(([url]) => url.includes("/bnrs?"));
}

beforeEach(() => {
  let scrollY = 0;

  global.fetch = vi.fn();
  window.localStorage.clear();
  Object.defineProperty(window, "scrollY", {
    configurable: true,
    get: () => scrollY,
  });
  Object.defineProperty(window, "pageYOffset", {
    configurable: true,
    get: () => scrollY,
  });
  window.scrollTo = vi.fn((_, nextScrollY) => {
    scrollY = nextScrollY;
  });
  window.requestAnimationFrame = vi.fn((callback) =>
    window.setTimeout(callback, 0)
  );
  window.cancelAnimationFrame = vi.fn((id) => window.clearTimeout(id));
  global.IntersectionObserver = class MockIntersectionObserver {
    observe() {}

    disconnect() {}
  };
});

test("restores browse sort and loaded banners after remount", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.includes("/places/restored-place")) {
      return jsonResponse({
        id: "restored-place",
        formattedAddress: "Restored Place",
        numberOfBanners: 2,
      });
    }

    if (url.includes("/places?used=true&parentPlaceId=restored-place")) {
      return jsonResponse([]);
    }

    if (
      url.includes("/bnrs?") &&
      url.includes("placeId=restored-place") &&
      url.includes("orderBy=created")
    ) {
      return jsonResponse([
        {
          id: "initial-browse-banner",
          title: "Initial Browse Banner",
          picture: "/images/initial-browse.jpg",
          numberOfMissions: 6,
          lengthMeters: 2400,
          formattedAddress: "Utrecht, NL",
          numberOfDisabledMissions: 0,
        },
      ]);
    }

    if (
      url.includes("/bnrs?") &&
      url.includes("placeId=restored-place") &&
      url.includes("orderBy=title") &&
      url.includes("orderDirection=DESC")
    ) {
      return jsonResponse([
        {
          id: "sorted-browse-banner",
          title: "Sorted Browse Banner",
          picture: "/images/sorted-browse.jpg",
          numberOfMissions: 12,
          lengthMeters: 3600,
          formattedAddress: "Leiden, NL",
          numberOfDisabledMissions: 0,
        },
      ]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  const user = userEvent.setup();
  const firstRender = renderWithProviders(
    <BrowsingPage placeId="restored-place" />
  );

  expect(await screen.findByText("Initial Browse Banner")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /together/i })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /^sort:/i }));
  await user.click(screen.getByRole("menuitem", { name: /^a-z$/i }));
  expect(await screen.findByText("Sorted Browse Banner")).toBeInTheDocument();
  expect(screen.queryByText("Initial Browse Banner")).not.toBeInTheDocument();
  expect(getBannerFetchCalls()).toHaveLength(2);

  window.scrollTo(0, 420);
  await user.click(screen.getByRole("link", { name: /sorted browse banner/i }));
  window.scrollTo(0, 0);
  firstRender.unmount();
  global.fetch.mockClear();
  window.scrollTo.mockClear();

  renderWithProviders(<BrowsingPage placeId="restored-place" />);

  expect(await screen.findByText("Sorted Browse Banner")).toBeInTheDocument();
  expect(getBannerFetchCalls()).toHaveLength(0);
});

test("top browse navigation resets saved root browse filters", async () => {
  const rootScope = getBrowseStateScope();

  saveBrowseState(rootScope, {
    filters: {
      ...DEFAULT_BANNER_FILTERS,
      minimumMissions: 12,
    },
    hasLoaded: true,
    banners: [
      {
        id: "stale-root-banner",
        title: "Stale Root Banner",
        numberOfMissions: 12,
        numberOfDisabledMissions: 0,
      },
    ],
  });

  global.fetch.mockImplementation((url) => {
    if (url.includes("/places?used=true&collapsePlaces=true")) {
      return jsonResponse([]);
    }

    if (url.includes("/bnrs?") && url.includes("orderBy=relevance")) {
      return jsonResponse([]);
    }

    if (url.includes("/places?used=true&type=country")) {
      return jsonResponse([]);
    }

    if (url.includes("/bnrs?limit=24&offset=0&orderBy=created")) {
      return jsonResponse([]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  const user = userEvent.setup();

  renderWithProviders(
    <Routes>
      <Route path="/search/:query" element={<Home />} />
      <Route path="/browse/" element={<Home />} />
    </Routes>,
    { route: "/search/reset" }
  );

  expect(await screen.findByDisplayValue("reset")).toBeInTheDocument();
  await user.click(screen.getByRole("link", { name: /^banners$/i }));

  await waitFor(() => {
    expect(readBrowseState(rootScope).filters).toEqual(DEFAULT_BANNER_FILTERS);
  });
  expect(readBrowseState(rootScope).banners).toEqual([]);
});

test("search place links reset the target browse filters", async () => {
  const placeScope = getBrowseStateScope({ placeId: "search-place" });

  saveBrowseState(placeScope, {
    filters: {
      ...DEFAULT_BANNER_FILTERS,
      missionCountFilterMode: "custom",
      customMinimumMissions: "7",
      customMaximumMissions: "12",
    },
    hasLoaded: true,
    banners: [
      {
        id: "stale-place-banner",
        title: "Stale Place Banner",
        numberOfMissions: 12,
        numberOfDisabledMissions: 0,
      },
    ],
  });

  global.fetch.mockImplementation((url) => {
    if (url.includes("/places?used=true&collapsePlaces=true")) {
      return jsonResponse([
        {
          id: "search-place",
          shortName: "Search Place",
          type: "CITY",
          numberOfBanners: 4,
        },
      ]);
    }

    if (url.includes("/bnrs?") && url.includes("orderBy=relevance")) {
      return jsonResponse([]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  const user = userEvent.setup();

  renderWithProviders(
    <Routes>
      <Route path="/search/:query" element={<SearchResults />} />
      <Route path="/browse/:placeId" element={<div>Browse target</div>} />
    </Routes>,
    { route: "/search/search-place" }
  );

  await user.click(
    await screen.findByRole("link", { name: /search place/i })
  );

  expect(readBrowseState(placeScope).filters).toEqual(DEFAULT_BANNER_FILTERS);
  expect(readBrowseState(placeScope).banners).toEqual([]);
});

function mockEfficiencyPlace(placeId) {
  const makeBanners = (prefix, offset, count) =>
    Array.from({ length: count }, (_, index) => ({
      id: `${prefix}-${offset + index}`,
      title: `${prefix} Banner ${offset + index}`,
      picture: "/images/eff.jpg",
      // Deliberately not in missions-per-km order: the list must keep
      // Bannergress's order instead of sorting again.
      numberOfMissions: 6 + ((offset + index) % 7),
      lengthMeters: 1000 + offset + index,
      formattedAddress: "Utrecht, NL",
      numberOfDisabledMissions: 0,
    }));
  global.fetch.mockImplementation((url) => {
    if (url.includes(`/places/${placeId}`)) {
      return jsonResponse({ id: placeId, formattedAddress: "Efficiency Place", numberOfBanners: 14215 });
    }

    if (url.includes(`/places?used=true&parentPlaceId=${placeId}`)) {
      return jsonResponse([]);
    }

    if (url.includes("/bnrs?") && url.includes("orderBy=created")) {
      return jsonResponse(makeBanners("Created", 0, 1));
    }

    if (url.includes("/bnrs?") && url.includes("orderBy=efficiency")) {
      const params = new URL(url).searchParams;
      const prefix = params.get("orderDirection") === "ASC" ? "Fewest" : "Most";
      return jsonResponse(makeBanners(prefix, Number(params.get("offset")), Number(params.get("limit"))));
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });
}

async function chooseEfficiency(user) {
  await user.click(await screen.findByRole("button", { name: /^sort:/i }));
  await user.click(screen.getByRole("menuitem", { name: /^efficiency$/i }));
}

test("Efficiency pages through Bannergress's own efficiency order", async () => {
  mockEfficiencyPlace("efficiency-place");
  const user = userEvent.setup();
  renderWithProviders(<BrowsingPage placeId="efficiency-place" />, { route: "/browse/efficiency-place" });

  expect(await screen.findByText("Created Banner 0")).toBeInTheDocument();
  await chooseEfficiency(user);

  expect(await screen.findByText("Most Banner 0")).toBeInTheDocument();
  const efficiencyUrls = () =>
    getBannerFetchCalls()
      .map(([url]) => new URL(url))
      .filter((url) => url.searchParams.get("orderBy") === "efficiency");
  expect(efficiencyUrls()).toHaveLength(1);
  expect(efficiencyUrls()[0].searchParams.get("orderDirection")).toBe("DESC");
  expect(efficiencyUrls()[0].searchParams.get("limit")).toBe("24");
  expect(efficiencyUrls()[0].searchParams.get("offset")).toBe("0");
  expect(efficiencyUrls()[0].searchParams.get("placeId")).toBe("efficiency-place");
  // One normal page of 24, not the whole place.
  expect(screen.getAllByText(/^Most Banner \d+$/)).toHaveLength(24);
  expect(screen.queryByText(/^Fetched /)).not.toBeInTheDocument();

  // The other direction is a new request, not the same set sorted again.
  await chooseEfficiency(user);
  expect(await screen.findByText("Fewest Banner 0")).toBeInTheDocument();
  expect(efficiencyUrls().at(-1).searchParams.get("orderDirection")).toBe("ASC");
  expect(screen.getByRole("button", { name: /fewest missions per km/i })).toBeInTheDocument();
});

test("Efficiency is offered for the biggest countries too", async () => {
  mockEfficiencyPlace("united-states-3d4e");
  const user = userEvent.setup();
  renderWithProviders(<BrowsingPage placeId="united-states-3d4e" />, { route: "/browse/united-states-3d4e" });

  expect(await screen.findByText("Created Banner 0")).toBeInTheDocument();
  await chooseEfficiency(user);
  expect(await screen.findByText("Most Banner 0")).toBeInTheDocument();
});

function distanceBanners(offset, kms) {
  return kms.map((km, index) => ({
    id: `dist-${offset + index}`,
    title: `Distance Banner ${offset + index} (${km} km)`,
    picture: "/images/dist.jpg",
    numberOfMissions: 6,
    lengthMeters: km * 1000,
    formattedAddress: "Utrecht, NL",
    numberOfDisabledMissions: 0,
  }));
}

function mockDistancePlace(pages) {
  global.fetch.mockImplementation((url) => {
    if (url.includes("/places/distance-place")) {
      return jsonResponse({ id: "distance-place", formattedAddress: "Distance Place", numberOfBanners: 100 });
    }

    if (url.includes("/places?used=true&parentPlaceId=distance-place")) {
      return jsonResponse([]);
    }

    if (url.includes("/bnrs?") && url.includes("placeId=distance-place")) {
      const offset = Number(new URL(url).searchParams.get("offset"));
      return jsonResponse(pages(offset, url));
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });
}

test("Distance filter hides longer banners and keeps paging until enough match", async () => {
  // Newest first: one in four banners is under 5 km.
  mockDistancePlace((offset) =>
    offset >= 96
      ? []
      : distanceBanners(offset, Array.from({ length: 24 }, (_, index) => (index % 4 === 0 ? 3 : 12)))
  );

  renderWithProviders(
    <BrowsingPage
      placeId="distance-place"
      bannerFilters={{ ...DEFAULT_BANNER_FILTERS, maximumKilometers: "5" }}
    />,
    { route: "/browse/distance-place" }
  );

  expect(await screen.findByText("Distance Banner 0 (3 km)")).toBeInTheDocument();
  await waitFor(() => expect(getBannerFetchCalls().length).toBeGreaterThanOrEqual(2));
  expect(screen.queryByText(/\(12 km\)/)).not.toBeInTheDocument();
  expect(screen.getByText("Distance Banner 24 (3 km)")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Filters (1)" })).toBeInTheDocument();
});

test("Shortest first stops paging once banners pass the Distance maximum", async () => {
  saveBrowseState(getBrowseStateScope({ placeId: "distance-place" }), {
    sortOption: "Distance",
    sortOrder: "ASC",
  });
  mockDistancePlace((offset, url) => {
    expect(url).toContain("orderBy=lengthMeters");
    expect(url).toContain("orderDirection=ASC");
    return distanceBanners(offset, Array.from({ length: 24 }, (_, index) => 1 + offset + index));
  });

  renderWithProviders(
    <BrowsingPage
      placeId="distance-place"
      bannerFilters={{ ...DEFAULT_BANNER_FILTERS, maximumKilometers: "5" }}
    />,
    { route: "/browse/distance-place" }
  );

  expect(await screen.findByText("Distance Banner 3 (4 km)")).toBeInTheDocument();
  expect(screen.queryByText("Distance Banner 4 (5 km)")).not.toBeInTheDocument();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(getBannerFetchCalls()).toHaveLength(1);
  expect(screen.queryByText("No banners matched this selection.")).not.toBeInTheDocument();
});
