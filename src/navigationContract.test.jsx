import React from "react";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import contract from "../docs/navigation-contract.json";
import Home from "./components/Home";
import useDiscoveryMap from "./components/discoveryMap/useDiscoveryMap";
import { clearHistoryEntryState } from "./scrollRestoration";

// Table-driven navigation contract (docs/navigation-contract.json, identical in
// the Android app): every page type in every state, rendered with a faked
// Bannergress API, must show its required links and at least its listed ways
// out. A page, state, link or way out in the table without a check here fails.

vi.mock("@mui/material", async () => {
  const actual = await vi.importActual("@mui/material");
  return { ...actual, useMediaQuery: vi.fn(() => false) };
});
vi.mock("./leafletSetup", () => ({}));

const theme = createTheme({ palette: { mode: "dark" } });

const ok = (data) => ({ ok: true, status: 200, json: async () => data });
const status = (code) => ({
  ok: false,
  status: code,
  json: async () => {
    throw new SyntaxError("Unexpected end of JSON input");
  },
});
const offline = () => Promise.reject(new TypeError("Failed to fetch"));
const never = () => new Promise(() => {});

const PLACE = {
  id: "groningen-9a3b",
  type: "locality",
  longName: "Groningen",
  shortName: "Groningen",
  formattedAddress: "Groningen, Netherlands",
  numberOfBanners: 66,
  boundaryMinLatitude: 53.17,
  boundaryMaxLatitude: 53.26,
  boundaryMinLongitude: 6.46,
  boundaryMaxLongitude: 6.68,
  parentPlace: { id: "groningen-8374", type: "administrative_area_level_2", longName: "Groningen", shortName: "Groningen" },
};
const SUB_PLACE = { id: "haren-1234", type: "sublocality", longName: "Haren", shortName: "Haren", numberOfBanners: 3 };
const BANNER = {
  id: "detail-banner",
  title: "Detail Banner",
  numberOfMissions: 1,
  lengthMeters: 2100,
  formattedAddress: "Groningen, Netherlands",
  startPlaceId: "groningen-9a3b",
  startLatitude: 53.2,
  startLongitude: 6.56,
  missions: {
    0: {
      id: "mission-1",
      title: "Mission 1",
      author: { name: "AgentOne", faction: "enlightened" },
      steps: { 0: { poi: { title: "Portal One", type: "portal", latitude: 53.2, longitude: 6.56 } } },
    },
  },
};
const LIST_BANNER = { id: "list-banner", title: "List Banner", numberOfMissions: 6, formattedAddress: "Groningen, Netherlands" };
const PLAN = { id: "plan-1", viewId: "view-1", title: "Our day", banners: [], items: [], version: 1, readOnly: false };

// One fake API per page and state. Unlisted requests answer {}.
function api(routes) {
  return (url) => {
    const text = String(url);
    for (const [pattern, answer] of routes) {
      if (pattern.test(text)) {
        return typeof answer === "function" ? answer(text) : Promise.resolve(answer);
      }
    }
    return Promise.resolve(ok({}));
  };
}

const SCENARIOS = {
  banner: {
    route: "/banner/detail-banner",
    ready: api([[/\/bnrs\/detail-banner/, ok(BANNER)]]),
    readyText: "Detail Banner",
    states: {
      loading: api([[/\/bnrs\/detail-banner/, never]]),
      notFound: { fetch: api([[/\/bnrs\/detail-banner/, status(404)]]), text: "Banner not found" },
      offline: { fetch: api([[/\/bnrs\/detail-banner/, offline]]), text: /Retry/ },
    },
  },
  place: {
    route: "/browse/groningen-9a3b",
    ready: api([
      [/\/places\/groningen-9a3b/, ok(PLACE)],
      [/\/places\?used=true&parentPlaceId=/, ok([SUB_PLACE])],
      [/\/bnrs\?/, ok([LIST_BANNER])],
    ]),
    readyText: "List Banner",
    states: {
      loading: api([[/\/places/, never], [/\/bnrs\?/, never]]),
      notFound: { fetch: api([[/\/places\/groningen-9a3b/, status(404)]]), text: "Place not found" },
      offline: { fetch: api([[/api\.bannergress\.com/, offline]]), text: "Couldn't load this place." },
    },
  },
  agent: {
    route: "/agent/AgentOne",
    ready: api([[/\/bnrs\?/, ok([LIST_BANNER])]]),
    readyText: "List Banner",
    states: {
      loading: api([[/\/bnrs\?/, never]]),
      signedOut401: { fetch: api([[/\/bnrs\?/, status(401)]]), text: "Sign in to see banners by this agent" },
      offline: { fetch: api([[/\/bnrs\?/, offline]]), text: /Couldn't load banners/ },
    },
  },
  search: {
    route: "/search/groningen",
    ready: api([
      [/\/places\?/, ok([PLACE])],
      [/\/bnrs\?/, ok([LIST_BANNER])],
    ]),
    readyText: "List Banner",
    states: {
      loading: api([[/\/places\?/, never], [/\/bnrs\?/, never]]),
      noResults: {
        fetch: api([[/\/places\?/, ok([])], [/\/bnrs\?/, ok([])]]),
        text: 'No results found for "groningen".',
      },
      offline: { fetch: api([[/api\.bannergress\.com/, offline]]), text: "Couldn't load matching places." },
    },
  },
  plan: {
    route: "/planner/plan-1",
    ready: api([[/\/plans\/plan-1/, ok(PLAN)]]),
    readyText: null,
    states: {
      loading: api([[/\/plans\/plan-1/, never]]),
      notFound: { fetch: api([[/\/plans\/plan-1/, status(404)]]), text: "Start a new plan" },
      offline: { fetch: api([[/\/plans\/plan-1/, offline]]), text: "Start a new plan" },
    },
  },
};

const main = () => within(document.querySelector("main"));
const nav = () => within(document.querySelector("nav.ob-nav"));
const link = (name, href) => main().queryAllByRole("link", { name }).find((element) => !href || href.test(element.getAttribute("href")));

// Links: how each one shows on the website, per page.
const LINK_CHECKS = {
  back: () => screen.queryByRole("button", { name: "Back" }),
  up: (page) =>
    page === "banner"
      ? link("Groningen, Netherlands", /^\/browse\/groningen-9a3b$/)
      : link(/Groningen/, /^\/browse\/groningen-8374$/),
  crumb: () => {
    const crumbs = document.querySelector("nav.crumbs");
    return crumbs && crumbs.textContent.startsWith(contract.crumbStart) ? crumbs : null;
  },
  share: (page) =>
    page === "banner"
      ? screen.queryByRole("button", { name: /share banner/i })
      : main().queryByRole("button", { name: "Share" }),
  map: (page) =>
    page === "banner"
      ? screen.queryByRole("tab", { name: "Map" })
      : link("Map", /^\/map\?bbox=6\.46,53\.17,6\.68,53\.26$/),
  related: (page) =>
    ({
      banner: () => link("AgentOne", /^\/agent\/AgentOne$/),
      place: () => link(/Haren/, /^\/browse\/haren-1234$/),
      agent: () => link(/List Banner/, /^\/banner\/list-banner$/),
      search: () => link(/Groningen/, /^\/browse\/groningen-9a3b$/),
    })[page]?.(),
};

const WAY_OUT_CHECKS = {
  back: LINK_CHECKS.back,
  retry: () => main().queryByRole("button", { name: "Retry" }),
  signIn: () => main().queryByRole("button", { name: "Sign in" }),
  search: () => link("Search", /^\/search$/),
  allCountries: () => link("All countries", /^\/browse\/$/),
  map: () => link("Map", /^\/map$/),
  newPlan: () => link("Start a new plan", /^\/planner$/),
  tabs: (page) => (["search", "map"].includes(page) ? nav().queryByRole("link", { name: "Banners" }) : null),
};

function renderPage(route) {
  return render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/banner/:bannerId" element={<Home />} />
          <Route path="/browse/:placeId" element={<Home />} />
          <Route path="/agent/:agentName" element={<Home />} />
          <Route path="/search/:query" element={<Home />} />
          <Route path="/planner/:planId" element={<Home />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  clearHistoryEntryState?.();
  window.scrollTo = vi.fn();
  navigator.share = vi.fn(() => Promise.resolve());
  global.IntersectionObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("navigation contract table", () => {
  test("the website has the app's tab order", () => {
    renderPage("/search/x");
    const labels = [...document.querySelectorAll("nav.ob-nav .ob-nav-item")].map((item) => item.textContent.trim());
    expect(labels).toEqual(contract.tabs);
  });

  test("every page, state, link and way out in the table has a check here", () => {
    for (const [page, spec] of Object.entries(contract.pages)) {
      if (page !== "map") {
        expect(SCENARIOS[page], page).toBeTruthy();
        for (const state of Object.keys(spec.states)) {
          expect(SCENARIOS[page].states[state], `${page}/${state}`).toBeTruthy();
        }
      }
      spec.links.forEach((name) => expect(Object.keys(contract.links)).toContain(name));
      Object.values(spec.states).flat().forEach((name) => expect(Object.keys(contract.waysOut)).toContain(name));
    }
    Object.keys(contract.links).forEach((name) => expect(LINK_CHECKS[name], name).toBeTypeOf("function"));
    Object.keys(contract.waysOut).forEach((name) => expect(WAY_OUT_CHECKS[name], name).toBeTypeOf("function"));
  });
});

for (const [page, spec] of Object.entries(contract.pages)) {
  if (page === "map") {
    continue;
  }
  const scenario = SCENARIOS[page];

  describe(`${page} page (${spec.route})`, () => {
    test(`ready: ${spec.links.join(", ")}`, async () => {
      global.fetch = vi.fn(scenario.ready);
      renderPage(scenario.route);
      if (scenario.readyText) {
        expect((await screen.findAllByText(scenario.readyText, {}, { timeout: 4000 })).length).toBeGreaterThan(0);
      }
      for (const name of spec.links) {
        await waitFor(() => expect(LINK_CHECKS[name](page), `${page} link ${name}`).toBeTruthy(), { timeout: 4000 });
      }
    });

    for (const [state, waysOut] of Object.entries(spec.states)) {
      test(`${state}: way out ${waysOut.join(", ")}`, async () => {
        const entry = scenario.states[state];
        global.fetch = vi.fn(typeof entry === "function" ? entry : entry.fetch);
        renderPage(scenario.route);
        if (entry.text) {
          expect((await screen.findAllByText(entry.text, {}, { timeout: 4000 })).length).toBeGreaterThan(0);
        }
        expect(waysOut.length, `${page}/${state} needs a way out`).toBeGreaterThan(0);
        for (const name of waysOut) {
          await waitFor(() => expect(WAY_OUT_CHECKS[name](page), `${page}/${state} way out ${name}`).toBeTruthy());
        }
      });
    }
  });
}

// The map page: the shareable address (link "share") and its loading state.
describe("map page (/map?bbox=…)", () => {
  const box = "6.46,53.17,6.68,53.26";

  beforeEach(() => {
    global.fetch = vi.fn(() => Promise.resolve(ok([])));
    window.history.replaceState({ idx: 0 }, "", `/map?bbox=${box}`);
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  test("share: a bbox link opens the map fitted to it, and moving keeps the address in step", () => {
    expect(contract.pages.map.links).toEqual(["share"]);
    const { result } = renderHook(() => useDiscoveryMap());
    const bounds = { west: 6.46, south: 53.17, east: 6.68, north: 53.26 };
    const fakeMap = {
      fitBounds: vi.fn(),
      getBounds: () => ({
        getWest: () => bounds.west,
        getSouth: () => bounds.south,
        getEast: () => bounds.east,
        getNorth: () => bounds.north,
        getSouthWest: () => ({ lat: bounds.south, lng: bounds.west }),
        getNorthEast: () => ({ lat: bounds.north, lng: bounds.east }),
        _southWest: { lat: bounds.south, lng: bounds.west },
        _northEast: { lat: bounds.north, lng: bounds.east },
      }),
      getCenter: () => ({ lat: 53.2, lng: 6.5 }),
      getZoom: () => 12,
    };
    expect(result.current.initialCenter).toEqual([53.215, 6.57]);
    act(() => result.current.handleViewportChange(fakeMap));
    expect(fakeMap.fitBounds).toHaveBeenCalledWith([
      [53.17, 6.46],
      [53.26, 6.68],
    ]);
    bounds.west = 6.5;
    bounds.east = 6.7;
    act(() => result.current.handleViewportChange(fakeMap));
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("?bbox=6.5,53.17,6.7,53.26");
    expect(window.history.state).toEqual({ idx: 0 });
  });

  test("loading: the tabs stay (tab root page)", () => {
    expect(contract.pages.map.states).toEqual({ loading: ["tabs"] });
    renderPage("/search/x");
    expect(WAY_OUT_CHECKS.tabs("map")).toBeTruthy();
  });
});
