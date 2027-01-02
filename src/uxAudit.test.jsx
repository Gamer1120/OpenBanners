import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import SearchResults from "./components/SearchResults";
import { BackButton } from "./components/TopMenu";
import { parseMapBbox, formatMapBbox } from "./discoveryMapState";
import { setUpTarget } from "./upNavigation";
import { clearSuggestCache, editDistance, suggestPlace } from "./placeSuggest";
import { getPlaceMatchRank } from "./cityPlace";
import { filterSummary } from "./components/discoveryMap/mapFilters";

// Regression tests for the 2027-01-02 UX audit (website side).

const ok = (data) => Promise.resolve({ ok: true, status: 200, json: async () => data });

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  clearSuggestCache();
  global.IntersectionObserver = class {
    observe() {}
    disconnect() {}
  };
});

describe("search", () => {
  function renderSearch(query) {
    return render(
      <MemoryRouter initialEntries={[`/search/${query}`]}>
        <Routes>
          <Route path="/search/:query" element={<SearchResults />} />
        </Routes>
      </MemoryRouter>
    );
  }

  test("places with the same name get their kind (den haag: two The Hague)", async () => {
    global.fetch = vi.fn((url) =>
      String(url).includes("/places?")
        ? ok([
            { id: "the-hague-a85e", type: "locality", longName: "The Hague", shortName: "The Hague", numberOfBanners: 90 },
            { id: "the-hague-3ae5", type: "administrative_area_level_2", longName: "The Hague", shortName: "The Hague", numberOfBanners: 95 },
          ])
        : ok([])
    );
    renderSearch("den haag");
    expect(await screen.findByText("The Hague (City)")).toBeInTheDocument();
    expect(screen.getByText("The Hague (Municipality)")).toBeInTheDocument();
  });

  test("no results: one message, no sort/filters/view toggle, and Did you mean from the geocoder", async () => {
    global.fetch = vi.fn((url) => {
      const text = String(url);
      if (text.includes("/_openbanners/passphrases/v1/geocode/enschde")) {
        return ok({ result: { name: "Enschede", kind: "city", latitude: 52.22, longitude: 6.89 } });
      }
      if (text.includes("/bnrs?orderBy=proximityStartPoint")) {
        return ok([{ id: "b", startPlaceId: "enschede-1" }]);
      }
      if (text.includes("/places/enschede-1")) {
        return ok({
          id: "enschede-1",
          type: "locality",
          longName: "Enschede",
          boundaryMinLatitude: 52.15,
          boundaryMaxLatitude: 52.28,
          boundaryMinLongitude: 6.75,
          boundaryMaxLongitude: 7.0,
        });
      }
      return ok([]);
    });
    renderSearch("enschde");
    expect(await screen.findByText('No results found for "enschde".')).toBeInTheDocument();
    expect(screen.queryByText("No matching places found.")).toBeNull();
    expect(screen.queryByText("No matching banners found.")).toBeNull();
    expect(screen.queryByRole("button", { name: /filters/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^wall$/i })).toBeNull();
    const suggestion = await screen.findByRole("link", { name: "Enschede" }, { timeout: 3000 });
    expect(suggestion).toHaveAttribute("href", "/browse/enschede-1");
    expect(suggestion.closest(".did-you-mean").textContent).toBe("Did you mean Enschede?");
  });

  test("typos OpenStreetMap doesn't know fall back to the closest Bannergress place name", async () => {
    global.fetch = vi.fn((url) => {
      const text = String(url);
      if (text.includes("/geocode/")) {
        return ok({ result: null });
      }
      if (text.includes("/places?") && text.includes("query=ensc")) {
        return ok([
          { id: "lonsdale", longName: "Point Lonsdale", numberOfBanners: 2 },
          { id: "enschede-1", longName: "Enschede", numberOfBanners: 200 },
        ]);
      }
      return ok([]);
    });
    expect(editDistance("enschde", "enschede")).toBe(1);
    expect(editDistance("amsetrdam", "amsterdam")).toBe(1);
    expect((await suggestPlace("enschde"))?.id).toBe("enschede-1");
    clearSuggestCache();
    expect(await suggestPlace("xqzvwk")).toBeNull();
  });

  test("whole-word and prefix matches rank above inner substrings (nyc)", () => {
    expect(getPlaceMatchRank({ longName: "Bakonycsernye" }, "nyc")).toBe(2);
    expect(getPlaceMatchRank({ longName: "München" }, "munchen")).toBe(0);
    expect(getPlaceMatchRank({ longName: "São Paulo" }, "sao paulo")).toBe(0);
  });
});

describe("back button", () => {
  function renderAt(entries, index) {
    return render(
      <MemoryRouter initialEntries={entries} initialIndex={index}>
        <BackButton />
        <Where />
      </MemoryRouter>
    );
  }

  test("goes back in the app's history when there is any", async () => {
    window.history.replaceState({ idx: 1 }, "");
    renderAt(["/browse/", "/banner/x"], 1);
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByTestId("where").textContent).toBe("/browse/");
  });

  test("otherwise goes up to the page's parent", async () => {
    window.history.replaceState({ idx: 0 }, "");
    setUpTarget("/browse/groningen-9a3b");
    renderAt(["/banner/x"], 0);
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByTestId("where").textContent).toBe("/browse/groningen-9a3b");
    setUpTarget(null);
  });

  test("not on tab root pages", () => {
    renderAt(["/search"], 0);
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });
});

describe("map", () => {
  test("bbox links: west,south,east,north, invalid ones ignored", () => {
    expect(parseMapBbox("?bbox=6.46,53.17,6.68,53.26")).toEqual({ west: 6.46, south: 53.17, east: 6.68, north: 53.26 });
    expect(parseMapBbox("?bbox=1,2,3")).toBeNull();
    expect(parseMapBbox("?bbox=1,60,3,50")).toBeNull();
    expect(parseMapBbox("?bbox=a,b,c,d")).toBeNull();
    expect(parseMapBbox("")).toBeNull();
    expect(formatMapBbox({ west: 6.123456, south: 53, east: 6.7, north: 53.26 })).toBe("6.12346,53,6.7,53.26");
  });

  test("the status chip says what it filters", () => {
    expect(filterSummary({ status: "all" }).status).toBe("All banners");
    expect(filterSummary({ status: "todo" }).status).toBe("To do only");
  });
});
