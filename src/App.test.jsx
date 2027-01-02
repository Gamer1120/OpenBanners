import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMediaQuery } from "@mui/material";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { onTestFinished, vi } from "vitest";
import * as bannergressSync from "./bannergressSync";
import BannersNearMe from "./components/BannersNearMe";
import BannersStartPage from "./components/BannersStartPage";
import { saveCachedNearbyLocation } from "./nearbyLocation";
import { BannerRows } from "./components/BannerWall";
import BannerFilterButton from "./components/BannerFilterButton";
import BrowsingPage from "./components/BrowsingPage";
import SearchResults from "./components/SearchResults";
import BannerDetailsPage from "./components/BannerDetailsPage";
import BannerGuider from "./components/BannerGuider";
import BannerGuiderWithoutLocation from "./components/BannerGuiderWithoutLocation";
import Home from "./components/Home";
import { resetDiscoveryMapData } from "./discoveryMapData";
import PlacesList from "./components/PlacesList";
import TopMenu from "./components/TopMenu";
import AppNav from "./components/AppNav";
import { getFlagForPlace } from "./components/CountryFlags";
import { applyBannerFilters, DEFAULT_BANNER_FILTERS } from "./bannerFilters";
import {
  getBrowseStateScope,
  readBrowseState,
  saveBrowseState,
} from "./browseState";
import {
  BANNERGRESS_AUTH_STORAGE_KEY,
  BANNERGRESS_SYNC_STORAGE_KEY,
} from "./bannergressSync";
import { BANNER_REROUTER_STORAGE_KEY } from "./bannerRerouterStore";
import L from "leaflet";

vi.mock("@mui/material", async () => {
  const actual = await vi.importActual("@mui/material");

  return {
    ...actual,
    useMediaQuery: vi.fn(() => false),
  };
});

// Our Leaflet patches need the real Leaflet (src/mapWheelZoom.test.js and
// src/mapZoomPress.test.js cover them).
vi.mock("./leafletSetup", () => ({}));

vi.mock("leaflet", () => {
  const leaflet = {
    icon: vi.fn((options) => options),
    divIcon: vi.fn((options) => options),
    latLngBounds: vi.fn((coordinates) => ({ coordinates })),
    point: vi.fn((x, y) => ({ x, y })),
    Browser: {
      mobile: false,
    },
    // MapLayerControl (components/MapLayers.jsx) adds the layer button as a
    // Leaflet control.
    control: vi.fn(() => {
      const control = {
        addTo: () => {
          control.element = control.onAdd?.() ?? document.createElement("div");
          document.body.appendChild(control.element);
          return control;
        },
        getContainer: () => control.element,
        remove: () => control.element?.remove(),
      };
      return control;
    }),
    DomUtil: {
      create: vi.fn((tag, className = "") => Object.assign(document.createElement(tag), { className })),
    },
    DomEvent: {
      disableClickPropagation: vi.fn(),
      disableScrollPropagation: vi.fn(),
    },
  };

  globalThis.L = {
    ...leaflet,
    Control: {
      extend: vi.fn(() => vi.fn()),
    },
    control: {},
    DomUtil: {
      create: vi.fn(() => document.createElement("div")),
    },
    DomEvent: {
      addListener: vi.fn(),
      stopPropagation: vi.fn(),
      preventDefault: vi.fn(),
    },
  };

  return {
    __esModule: true,
    default: leaflet,
  };
});

vi.mock("react-leaflet", async () => {
  const React = await vi.importActual("react");

  let mapInstance = null;

  const createMapInstance = () => {
    const container = document.createElement("div");
    let containerRect = globalThis.__leafletMapContainerRect ?? {
      left: 0,
      top: 0,
      right: 360,
      bottom: 640,
      width: 360,
      height: 640,
    };
    let currentCenter = { lat: 52.2, lng: 6.85 };
    let currentZoom = 15;
    Object.defineProperty(container, "getBoundingClientRect", {
      configurable: true,
      value: () => containerRect,
    });
    container.__setRect = (nextRect) => {
      containerRect = nextRect;
    };

    const normalizeLatLng = (value) => {
      if (Array.isArray(value)) {
        return {
          lat: value[0],
          lng: value[1],
        };
      }

      return value;
    };

    const getSize = () => ({
      x: containerRect.width,
      y: containerRect.height,
    });

    const getBoundsCenter = (bounds) => {
      const coordinates = bounds?.coordinates;

      if (!Array.isArray(coordinates) || coordinates.length === 0) {
        return null;
      }

      const normalizedCoordinates = coordinates
        .map((coordinate) => normalizeLatLng(coordinate))
        .filter(
          (coordinate) =>
            Number.isFinite(coordinate?.lat) && Number.isFinite(coordinate?.lng)
        );

      if (normalizedCoordinates.length === 0) {
        return null;
      }

      return {
        lat:
          normalizedCoordinates.reduce(
            (total, coordinate) => total + coordinate.lat,
            0
          ) / normalizedCoordinates.length,
        lng:
          normalizedCoordinates.reduce(
            (total, coordinate) => total + coordinate.lng,
            0
          ) / normalizedCoordinates.length,
      };
    };

    return {
      fitBounds: vi.fn((bounds) => {
        currentCenter = getBoundsCenter(bounds) ?? currentCenter;
      }),
      flyToBounds: vi.fn((bounds) => {
        currentCenter = getBoundsCenter(bounds) ?? currentCenter;
      }),
      getBounds: () => ({
        _southWest: { lat: 52.1, lng: 6.8 },
        _northEast: { lat: 52.3, lng: 6.9 },
      }),
      eachLayer: vi.fn(),
      on: vi.fn((event, handler) => {
        container.__handlers = container.__handlers ?? {};
        container.__handlers[event] = handler;
      }),
      off: vi.fn((event) => {
        if (container.__handlers) {
          delete container.__handlers[event];
        }
      }),
      locate: vi.fn(),
      stop: vi.fn(),
      invalidateSize: vi.fn(),
      setView: vi.fn((nextCenter, nextZoom = currentZoom) => {
        currentCenter = normalizeLatLng(nextCenter);
        currentZoom = nextZoom;
      }),
      panTo: vi.fn((nextCenter) => {
        currentCenter = normalizeLatLng(nextCenter);
      }),
      getCenter: vi.fn(() => currentCenter),
      getZoom: vi.fn(() => currentZoom),
      getContainer: vi.fn(() => container),
      getSize: vi.fn(() => getSize()),
      distance: vi.fn((a, b) => {
        const dx = (b.lng - a.lng) * 111000;
        const dy = (b.lat - a.lat) * 111000;
        return Math.sqrt(dx * dx + dy * dy);
      }),
      latLngToContainerPoint: ({ lat, lng }) => {
        const size = getSize();
        return {
          x: Math.round((lng - currentCenter.lng) * 1000 + size.x / 2),
          y: Math.round((currentCenter.lat - lat) * 1000 + size.y / 2),
        };
      },
      containerPointToLatLng: ({ x, y }) => {
        const size = getSize();
        return {
          lat: currentCenter.lat - (y - size.y / 2) / 1000,
          lng: currentCenter.lng + (x - size.x / 2) / 1000,
        };
      },
    };
  };

  const MapContainer = React.forwardRef(
    ({ children, whenReady, ...props }, ref) => {
      React.useEffect(() => {
        mapInstance = createMapInstance();

        if (ref) {
          if (typeof ref === "function") {
            ref(mapInstance);
          } else {
            ref.current = mapInstance;
          }
        }

        whenReady?.({ target: mapInstance });
      }, []);

      return (
        <div data-testid="map-container">
          {children}
        </div>
      );
    }
  );

  return {
    MapContainer,
    TileLayer: ({ children }) => <div data-testid="tile-layer">{children}</div>,
    Marker: ({
      children,
      position,
      eventHandlers,
      interactive,
      keyboard,
      autoPanOnFocus,
      bubblingMouseEvents,
    }) => (
      <div
        data-testid={`marker-${Array.isArray(position) ? position.join("-") : `${position?.lat}-${position?.lng}`}`}
        data-interactive={String(interactive ?? true)}
        data-keyboard={String(keyboard ?? true)}
        data-autopan-on-focus={String(autoPanOnFocus ?? true)}
        data-bubbling-mouse-events={String(bubblingMouseEvents ?? true)}
        onClick={() =>
          eventHandlers?.click?.({
            latlng: Array.isArray(position)
              ? { lat: position?.[0], lng: position?.[1] }
              : { lat: position?.lat, lng: position?.lng },
            containerPoint: mapInstance?.latLngToContainerPoint(
              Array.isArray(position)
                ? { lat: position?.[0], lng: position?.[1] }
                : { lat: position?.lat, lng: position?.lng }
            ),
          })
        }
      >
        {children}
      </div>
    ),
    Polyline: ({ children }) => <div data-testid="polyline">{children}</div>,
    CircleMarker: ({ children, center }) => (
      <div data-testid={`dot-${Array.isArray(center) ? center.join("-") : `${center?.lat}-${center?.lng}`}`}>
        {children}
      </div>
    ),
    Popup: ({ children }) => <div>{children}</div>,
    Tooltip: ({ children }) => <div>{children}</div>,
    useMap: () => mapInstance ?? createMapInstance(),
    useMapEvents: (handlers) => {
      React.useEffect(() => {
        mapInstance = mapInstance ?? createMapInstance();
        handlers.load?.({ target: mapInstance });
        handlers.moveend?.({ target: mapInstance });
      }, []);

      return mapInstance;
    },
  };
});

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

function deferred() {
  let resolve;
  let reject;

  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

function buildTestUmmMissionSet({
  missionCount = 6,
  portalsPerMission = 7,
  title = "Test Reroute Banner",
  portalTitleBuilder = (absoluteIndex) => `Portal ${absoluteIndex + 1}`,
} = {}) {
  return JSON.stringify(
    {
      fileFormatVersion: 1,
      missionSetName: title,
      missionSetDescription: "Synthetic UMM payload for rerouter tests.",
      plannedBannerLength: missionCount,
      missions: Array.from({ length: missionCount }, (_missionValue, missionIndex) => ({
        missionTitle: `${title} ${String(missionIndex + 1).padStart(2, "0")}`,
        portals: Array.from(
          { length: portalsPerMission },
          (_portalValue, portalIndex) => {
            const absoluteIndex = missionIndex * portalsPerMission + portalIndex;

            return {
              guid: `portal-guid-${absoluteIndex + 1}`,
              title: portalTitleBuilder(absoluteIndex),
              description: `Portal ${absoluteIndex + 1} description`,
              location: {
                latitude: 52.2 + absoluteIndex * 0.0012,
                longitude: 6.85 + absoluteIndex * 0.001,
              },
              isStartPoint: absoluteIndex === 0,
            };
          }
        ),
      })),
    },
    null,
    2
  );
}

function renderWithProviders(ui, { route = "/" } = {}) {
  return render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </ThemeProvider>
  );
}

function LocationDisplay() {
  const location = useLocation();

  return <div data-testid="location-display">{location.pathname}</div>;
}

beforeEach(() => {
  delete globalThis.__leafletMapContainerRect;
  resetDiscoveryMapData();
  document.title = "OpenBanners";
  global.fetch = vi.fn();
  useMediaQuery.mockReturnValue(false);
  Object.defineProperty(globalThis.navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: vi.fn(),
      watchPosition: vi.fn(() => 1),
      clearWatch: vi.fn(),
    },
  });
  global.IntersectionObserver = class MockIntersectionObserver {
    constructor() {}

    observe() {}

    disconnect() {}

    unobserve() {}
  };
  global.Image = class MockImage {
    constructor() {
      this.naturalWidth = 2;
      this.naturalHeight = 3;
      this.onload = null;
      this.onerror = null;
    }

    set src(_value) {
      this._src = _value;
      setTimeout(() => {
        this.onload?.();
      }, 0);
    }

    get src() {
      return this._src;
    }
  };
  window.open = vi.fn();
  window.localStorage.clear();
  window.sessionStorage.clear();
  Object.defineProperty(navigator, "share", {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: vi.fn().mockResolvedValue(undefined),
    },
  });
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: {
      query: vi.fn().mockResolvedValue({ state: "prompt", onchange: null }),
    },
  });
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: vi.fn((success) =>
        success({
          coords: {
            latitude: 52.221058,
            longitude: 6.893297,
          },
        })
      ),
    },
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe.each([
  { page: "/near", Component: BannersNearMe, cta: /grant location access/i },
  { page: "/", Component: BannersStartPage, cta: /use my location/i },
])("nearby location on $page", ({ page, Component, cta }) => {
  const location = { latitude: 52.22, longitude: 6.89 };
  const cacheKey = "openbanners-nearby-location";
  const useKey = "openbanners-nearby-location-used";

  function renderPage() {
    global.fetch.mockImplementation((url) =>
      jsonResponse(url.includes("orderBy=proximityStartPoint")
        ? [{ id: "location-regression", title: "Nearby regression banner", numberOfMissions: 6 }]
        : [])
    );
    return renderWithProviders(<React.StrictMode><Component /></React.StrictMode>, { route: page });
  }

  test.each(["prompt", "missing", "throws", "rejects"])("automatically locates after previous successful use (%s)", async (permission) => {
    // Lists uses the same successful-fix writer. A later tab has no coordinates.
    saveCachedNearbyLocation(location);
    window.sessionStorage.removeItem(cacheKey);
    expect(window.localStorage.getItem(useKey)).toBe("1");
    expect(window.localStorage.getItem(cacheKey)).toBeNull();
    if (permission === "missing") {
      Object.defineProperty(navigator, "permissions", { configurable: true, value: undefined });
    } else if (permission === "throws") {
      navigator.permissions.query.mockImplementation(() => { throw new Error("Unavailable"); });
    } else if (permission === "rejects") {
      navigator.permissions.query.mockRejectedValue(new Error("Unavailable"));
    }

    renderPage();

    expect(await screen.findByText("Nearby regression banner")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: cta })).not.toBeInTheDocument();
    expect(navigator.geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  test("recognizes the existing session cache as prior use", async () => {
    window.sessionStorage.setItem(cacheKey, JSON.stringify({ ...location, savedAt: Date.now() }));
    const request = navigator.geolocation.getCurrentPosition.mockImplementation(() => {});

    renderPage();

    expect(await screen.findByText("Nearby regression banner")).toBeInTheDocument();
    expect(window.localStorage.getItem(useKey)).toBe("1");
    expect(request).toHaveBeenCalledTimes(page === "/near" ? 1 : 0);
  });

  test("requires a click with no prior use or fresh cache", async () => {
    window.sessionStorage.setItem(cacheKey, JSON.stringify({ ...location, savedAt: Date.now() - 11 * 60 * 1000 }));

    renderPage();

    const button = await screen.findByRole("button", { name: cta });
    expect(navigator.geolocation.getCurrentPosition).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(useKey)).toBeNull();
    await userEvent.click(button);
    expect(await screen.findByText("Nearby regression banner")).toBeInTheDocument();
    expect(window.localStorage.getItem(useKey)).toBe("1");
  });

  test("does not locate or use cached coordinates when permission is denied", async () => {
    saveCachedNearbyLocation(location);
    navigator.permissions.query.mockResolvedValue({ state: "denied" });

    renderPage();

    await act(async () => {});
    expect(navigator.geolocation.getCurrentPosition).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: cta })).not.toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining("proximityLatitude="), expect.anything());
  });

  test("forgets prior use when an inconclusive permission check is followed by a denial", async () => {
    saveCachedNearbyLocation(location);
    window.sessionStorage.removeItem(cacheKey);
    const request = navigator.geolocation.getCurrentPosition.mockImplementationOnce((_, failure) => failure({ code: 1 }));

    const { unmount } = renderPage();
    await waitFor(() => expect(window.localStorage.getItem(useKey)).toBeNull());
    expect(request).toHaveBeenCalledTimes(1);
    unmount();

    renderPage();
    expect(await screen.findByRole("button", { name: cta })).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
  });

  test("offers a manual retry without looping after a transient automatic failure", async () => {
    saveCachedNearbyLocation(location);
    window.sessionStorage.removeItem(cacheKey);
    const request = navigator.geolocation.getCurrentPosition.mockImplementationOnce((_, failure) => failure({ code: 3 }));

    renderPage();

    const retry = await screen.findByRole("button", { name: page === "/near" ? /^retry$/i : cta });
    expect(request).toHaveBeenCalledTimes(1);
    await userEvent.click(retry);
    expect(await screen.findByText("Nearby regression banner")).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(2);
  });
});

test("renders nearby banners after granting location access", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.includes("orderBy=proximityStartPoint")) {
      return jsonResponse([
        {
          id: "nearby-banner",
          title: "Nearby Banner",
          picture: "/images/nearby.jpg",
          numberOfMissions: 6,
          lengthMeters: 1800,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
      ]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/" element={<BannersNearMe />} />
    </Routes>
  );

  await userEvent.click(
    await screen.findByRole("button", { name: /grant location access/i })
  );

  expect(await screen.findByText("Nearby Banner")).toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining("orderBy=proximityStartPoint"),
    expect.objectContaining({
      headers: expect.any(Headers),
    })
  );
});

test("shows a warning when nearby banners cannot use blocked location access", async () => {
  navigator.permissions.query = vi.fn().mockResolvedValue({
    state: "denied",
    onchange: null,
  });

  renderWithProviders(
    <Routes>
      <Route path="/" element={<BannersNearMe />} />
    </Routes>
  );

  expect(
    await screen.findByText(/Location access is blocked/i)
  ).toBeInTheDocument();
});

test("normalizes place aliases to the expected country flags", () => {
  expect(getFlagForPlace("The Netherlands")).toBe("🇳🇱");
  expect(getFlagForPlace("Curacao")).toBe("🇨🇼");
  expect(getFlagForPlace("Republic of Korea")).toBe("🇰🇷");
  expect(getFlagForPlace("  Reunion  ")).toBe("🇷🇪");
});

test("renders browsing results and places list", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.includes("/places?used=true&type=country")) {
      return jsonResponse([
        {
          id: "netherlands",
          formattedAddress: "Netherlands",
          numberOfBanners: 12,
        },
      ]);
    }

    if (url.includes("/bnrs?limit=24&offset=0&orderBy=created")) {
      return jsonResponse([
        {
          id: "browse-banner",
          title: "Browse Banner",
          picture: "/images/browse.jpg",
          numberOfMissions: 6,
          lengthMeters: 2400,
          formattedAddress: "Utrecht, NL",
          numberOfDisabledMissions: 0,
        },
      ]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/browse/" element={<BrowsingPage />} />
    </Routes>,
    { route: "/browse/" }
  );

  expect((await screen.findAllByText("All countries")).length).toBeGreaterThan(0);
  expect(await screen.findByText("Browse Banner")).toBeInTheDocument();
  expect(await screen.findByText(/Netherlands/)).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /visual banner view/i })
  ).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("link", { name: /browse banner/i })).toHaveAttribute(
    "href",
    "/banner/browse-banner"
  );
});

test("shows parent place as the top places list entry", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.includes("/places/south-holland-3200")) {
      return jsonResponse({
        id: "south-holland-3200",
        formattedAddress: "South Holland, Netherlands",
        longName: "South Holland",
        numberOfBanners: 1140,
        parentPlace: {
          id: "netherlands-2585",
          formattedAddress: "Netherlands",
          longName: "Netherlands",
          numberOfBanners: 4589,
          type: "country",
        },
      });
    }

    if (url.includes("/places?used=true&parentPlaceId=south-holland-3200")) {
      return jsonResponse([
        {
          id: "leiden-8522",
          formattedAddress: "Leiden, Netherlands",
          numberOfBanners: 281,
        },
      ]);
    }

    if (
      url.includes("/bnrs?") &&
      url.includes("placeId=south-holland-3200") &&
      url.includes("orderBy=created")
    ) {
      return jsonResponse([]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <BrowsingPage placeId="south-holland-3200" />,
    { route: "/browse/south-holland-3200" }
  );

  expect(await screen.findByText(/Leiden, Netherlands/)).toBeInTheDocument();

  expect(
    await screen.findByRole("link", { name: /^netherlands$/i })
  ).toHaveAttribute("href", "/browse/netherlands-2585");
  expect(
    screen.getByRole("link", { name: /Leiden, Netherlands \(281\)/ })
  ).toHaveAttribute("href", "/browse/leiden-8522");
});

test("keeps every higher level reachable when places share a name", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.includes("/places/groningen-9a3b")) {
      return jsonResponse({
        id: "groningen-9a3b",
        longName: "Groningen",
        formattedAddress: "Groningen, Netherlands",
        numberOfBanners: 66,
        type: "locality",
        parentPlace: {
          id: "groningen-8374",
          longName: "Groningen",
          type: "administrative_area_level_2",
          parentPlace: {
            id: "groningen-903f",
            longName: "Groningen",
            type: "administrative_area_level_1",
            parentPlace: {
              id: "netherlands-2585",
              longName: "Netherlands",
              formattedAddress: "Netherlands",
              type: "country",
            },
          },
        },
      });
    }

    if (url.includes("/places?used=true&parentPlaceId=groningen-9a3b")) {
      return jsonResponse([]);
    }

    if (url.includes("/bnrs?") && url.includes("placeId=groningen-9a3b")) {
      return jsonResponse([]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <BrowsingPage placeId="groningen-9a3b" />,
    { route: "/browse/groningen-9a3b" }
  );

  const scope = await screen.findByRole("navigation", { name: /scope/i });
  expect(
    await within(scope).findByRole("link", { name: "Groningen (Province)" })
  ).toHaveAttribute("href", "/browse/groningen-903f");
  expect(within(scope).getByRole("link", { name: "Groningen (Municipality)" })).toHaveAttribute(
    "href",
    "/browse/groningen-8374"
  );
  expect(within(scope).getByRole("link", { name: /^netherlands$/i })).toHaveAttribute(
    "href",
    "/browse/netherlands-2585"
  );
  // The place itself is the title, not a second time at the end of the path.
  expect(within(scope).queryByText(/Groningen \(City\)/)).toBeNull();
  expect(scope.textContent.startsWith("All countries")).toBe(true);
  expect(screen.getByRole("heading", { level: 1, name: "Groningen" })).toBeInTheDocument();
});

test("links country browse pages back to all countries", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.includes("/places/netherlands-2585")) {
      return jsonResponse({
        id: "netherlands-2585",
        formattedAddress: "Netherlands",
        longName: "Netherlands",
        numberOfBanners: 4589,
        type: "country",
      });
    }

    if (url.includes("/places?used=true&parentPlaceId=netherlands-2585")) {
      return jsonResponse([]);
    }

    if (
      url.includes("/bnrs?") &&
      url.includes("placeId=netherlands-2585") &&
      url.includes("orderBy=created")
    ) {
      return jsonResponse([]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <BrowsingPage placeId="netherlands-2585" />,
    { route: "/browse/netherlands-2585" }
  );

  expect(
    await screen.findByRole("link", { name: /^all countries$/i })
  ).toHaveAttribute("href", "/browse/");
});


test("renders an agent page and fetches banners by author", async () => {
  global.fetch.mockImplementation((url) => {
    if (
      url.includes("/bnrs?") &&
      url.includes("author=Indicatrix") &&
      url.includes("orderBy=created")
    ) {
      return jsonResponse([
        {
          id: "agent-banner",
          title: "Agent Banner",
          picture: "/images/agent.jpg",
          numberOfMissions: 6,
          lengthMeters: 2400,
          formattedAddress: "Oulu, Finland",
          numberOfDisabledMissions: 0,
        },
      ]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/agent/:agentName" element={<Home />} />
    </Routes>,
    { route: "/agent/Indicatrix" }
  );

  expect(await screen.findByText("Indicatrix")).toBeInTheDocument();
  expect(await screen.findByText("Banners created by Indicatrix.")).toBeInTheDocument();
  expect(await screen.findByText("Agent Banner")).toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining("author=Indicatrix"),
    expect.objectContaining({
      headers: expect.any(Headers),
    })
  );
});


test("browse results respect the minimum mission filter", async () => {
  global.fetch.mockImplementation((url) => {
    if (
      url.includes("/bnrs?") &&
      url.includes("author=MissionFilterAgent") &&
      url.includes("orderBy=created")
    ) {
      return jsonResponse([
        {
          id: "small-banner",
          title: "Small Banner",
          picture: "/images/small.jpg",
          numberOfMissions: 6,
          lengthMeters: 1200,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
        {
          id: "big-banner",
          title: "Big Banner",
          picture: "/images/big.jpg",
          numberOfMissions: 18,
          lengthMeters: 4200,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
      ]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <BrowsingPage
      authorName="MissionFilterAgent"
      bannerFilters={{
        ...DEFAULT_BANNER_FILTERS,
        minimumMissions: 12,
      }}
      onBannerFiltersChange={vi.fn()}
    />
  );

  expect(await screen.findByText("Big Banner")).toBeInTheDocument();
  expect(screen.queryByText("Small Banner")).not.toBeInTheDocument();
  expect(screen.getByText("Filters (1)")).toBeInTheDocument();
});


test("browse results respect a custom mission range filter", async () => {
  global.fetch.mockImplementation((url) => {
    if (
      url.includes("/bnrs?") &&
      url.includes("author=MissionRangeAgent") &&
      url.includes("orderBy=created")
    ) {
      return jsonResponse([
        {
          id: "range-small-banner",
          title: "Range Small Banner",
          picture: "/images/range-small.jpg",
          numberOfMissions: 6,
          lengthMeters: 1200,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
        {
          id: "range-middle-banner",
          title: "Range Middle Banner",
          picture: "/images/range-middle.jpg",
          numberOfMissions: 12,
          lengthMeters: 2400,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
        {
          id: "range-large-banner",
          title: "Range Large Banner",
          picture: "/images/range-large.jpg",
          numberOfMissions: 18,
          lengthMeters: 3600,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
      ]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <BrowsingPage
      authorName="MissionRangeAgent"
      bannerFilters={{
        ...DEFAULT_BANNER_FILTERS,
        missionCountFilterMode: "custom",
        customMinimumMissions: "7",
        customMaximumMissions: "12",
      }}
      onBannerFiltersChange={vi.fn()}
    />
  );

  expect(await screen.findByText("Range Middle Banner")).toBeInTheDocument();
  expect(screen.queryByText("Range Small Banner")).not.toBeInTheDocument();
  expect(screen.queryByText("Range Large Banner")).not.toBeInTheDocument();
  expect(screen.getByText("Filters (1)")).toBeInTheDocument();
});


test("browse mission filtering backfills extra pages before scroll gets sparse", async () => {
  const buildMostlyFilteredPage = (pageNumber, visibleBanner) => [
    ...Array.from({ length: 23 }, (_, itemIndex) => ({
      id: `backfill-small-${pageNumber}-${itemIndex + 1}`,
      title: `Backfill Small ${pageNumber}-${itemIndex + 1}`,
      picture: `/images/backfill-small-${pageNumber}-${itemIndex + 1}.jpg`,
      numberOfMissions: 6,
      lengthMeters: 1200 + itemIndex * 50,
      formattedAddress: "Enschede, NL",
      numberOfDisabledMissions: 0,
    })),
    visibleBanner,
  ];

  global.fetch.mockImplementation((url) => {
    if (
      url.includes("/bnrs?") &&
      url.includes("author=BackfillAgent") &&
      url.includes("offset=0")
    ) {
      return jsonResponse(
        buildMostlyFilteredPage(1, {
          id: "backfill-big-1",
          title: "Backfill Big 1",
          picture: "/images/backfill-big-1.jpg",
          numberOfMissions: 12,
          lengthMeters: 2200,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        })
      );
    }

    if (
      url.includes("/bnrs?") &&
      url.includes("author=BackfillAgent") &&
      url.includes("offset=24")
    ) {
      return jsonResponse(
        buildMostlyFilteredPage(2, {
          id: "backfill-big-2",
          title: "Backfill Big 2",
          picture: "/images/backfill-big-2.jpg",
          numberOfMissions: 18,
          lengthMeters: 3200,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        })
      );
    }

    if (
      url.includes("/bnrs?") &&
      url.includes("author=BackfillAgent") &&
      url.includes("offset=48")
    ) {
      return jsonResponse([
        {
          id: "backfill-big-3",
          title: "Backfill Big 3",
          picture: "/images/backfill-big-3.jpg",
          numberOfMissions: 18,
          lengthMeters: 3600,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
      ]);
    }

    throw new Error("Unhandled fetch: " + url);
  });

  renderWithProviders(
    <BrowsingPage
      authorName="BackfillAgent"
      bannerFilters={{
        ...DEFAULT_BANNER_FILTERS,
        minimumMissions: 12,
      }}
      onBannerFiltersChange={vi.fn()}
    />
  );

  expect(await screen.findByText("Backfill Big 3")).toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledTimes(3);
});

test("compact list actions update the Bannergress list through the API", async () => {
  window.localStorage.setItem(
    BANNERGRESS_AUTH_STORAGE_KEY,
    JSON.stringify({ accessToken: "test-access-token", refreshToken: "test-refresh-token", accessExpiresAt: Date.now() + 300000, refreshExpiresAt: Date.now() + 1800000, updatedAt: Date.now() })
  );
  const updateBannerListSpy = vi
    .spyOn(bannergressSync, "updateBannergressBannerListType")
    .mockImplementation(async (bannerId, listType) => {
      return bannergressSync.saveBannergressBannerListType(bannerId, listType);
    });

  renderWithProviders(
    <BannerRows
      banners={[
        {
          id: "list-action-banner",
          title: "Action Banner",
          picture: "/images/action-banner.jpg",
          numberOfMissions: 6,
          lengthMeters: 2400,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
      ]}
    />
  );

  await userEvent.click(screen.getByRole("button", { name: /to do/i }));

  await waitFor(() => {
    expect(updateBannerListSpy).toHaveBeenCalledWith(
      "list-action-banner",
      "todo",
      {
        keepHiddenVisible: false,
      }
    );
  });

  await waitFor(() => {
    expect(screen.getByRole("button", { name: /to do/i })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  expect(
    JSON.parse(window.localStorage.getItem(BANNERGRESS_SYNC_STORAGE_KEY))
  ).toMatchObject({
    bannerLists: {
      "list-action-banner": "todo",
    },
  });
});

test("compact list actions ask signed-out visitors to sign in instead of failing", async () => {
  const updateBannerListSpy = vi.spyOn(bannergressSync, "updateBannergressBannerListType");

  renderWithProviders(
    <BannerRows
      banners={[
        {
          id: "signed-out-banner",
          title: "Signed Out Banner",
          picture: "/images/action-banner.jpg",
          numberOfMissions: 6,
          lengthMeters: 2400,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
      ]}
    />
  );

  await userEvent.click(screen.getByRole("button", { name: /to do/i }));

  expect(await screen.findByText("Sign in to use To do, Done and Hide.")).toBeInTheDocument();
  expect(updateBannerListSpy).not.toHaveBeenCalled();
});

test("compact list actions toggle todo banners back to none", async () => {
  window.localStorage.setItem(
    BANNERGRESS_AUTH_STORAGE_KEY,
    JSON.stringify({ accessToken: "test-access-token", refreshToken: "test-refresh-token", accessExpiresAt: Date.now() + 300000, refreshExpiresAt: Date.now() + 1800000, updatedAt: Date.now() })
  );
  bannergressSync.saveBannergressSyncData({
    bannerLists: {
      "toggle-banner": "todo",
    },
  });

  const updateBannerListSpy = vi
    .spyOn(bannergressSync, "updateBannergressBannerListType")
    .mockImplementation(async (bannerId, listType, options) => {
      return bannergressSync.saveBannergressBannerListType(
        bannerId,
        listType,
        options
      );
    });

  renderWithProviders(
    <BannerRows
      banners={[
        {
          id: "toggle-banner",
          title: "Toggle Banner",
          picture: "/images/toggle-banner.jpg",
          numberOfMissions: 6,
          lengthMeters: 2400,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
      ]}
    />
  );

  expect(screen.getByRole("button", { name: /to do/i })).toHaveAttribute(
    "aria-pressed",
    "true"
  );

  await userEvent.click(screen.getByRole("button", { name: /to do/i }));

  await waitFor(() => {
    expect(updateBannerListSpy).toHaveBeenCalledWith("toggle-banner", "none", {
      keepHiddenVisible: false,
    });
  });

  await waitFor(() => {
    expect(screen.getByRole("button", { name: /to do/i })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
  });

  expect(
    JSON.parse(window.localStorage.getItem(BANNERGRESS_SYNC_STORAGE_KEY))
  ).toMatchObject({
    bannerLists: {
      "toggle-banner": "none",
    },
  });
});

test("newly hidden banners stay visible in the current filtered results", () => {
  bannergressSync.saveBannergressBannerListType("hidden-banner", "blacklist", {
    keepHiddenVisible: true,
  });

  const filteredBanners = applyBannerFilters(
    [
      {
        id: "hidden-banner",
        title: "Hidden Banner",
        numberOfDisabledMissions: 0,
      },
    ],
    bannergressSync.loadBannergressSyncData(),
    DEFAULT_BANNER_FILTERS
  );

  expect(filteredBanners).toHaveLength(1);
  expect(filteredBanners[0].id).toBe("hidden-banner");
});


test("banner filter button exposes browse mission count thresholds and a custom range", async () => {
  function FilterHarness() {
    const [filters, setFilters] = React.useState(DEFAULT_BANNER_FILTERS);

    return (
      <BannerFilterButton
        filters={filters}
        onChange={setFilters}
        showMinimumMissionsFilter
      />
    );
  }

  const user = userEvent.setup();

  renderWithProviders(<FilterHarness />);

  await user.click(screen.getByRole("button", { name: /^filters$/i }));
  await user.click(screen.getByRole("button", { name: "Custom" }));

  expect(screen.getByRole("button", { name: "Custom" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );

  await user.type(screen.getByLabelText("Minimum"), "7");
  await user.type(screen.getByLabelText("Maximum"), "12");

  expect(screen.getByText("Filters (1)")).toBeInTheDocument();
  expect(screen.getByDisplayValue("7")).toBeInTheDocument();
  expect(screen.getByDisplayValue("12")).toBeInTheDocument();
});

test("renders places list flags and browse links for aliased place names", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.includes("/places?used=true&type=country")) {
      return jsonResponse([
        {
          id: "curacao",
          formattedAddress: "Curacao",
          numberOfBanners: 4,
        },
        {
          id: "south-korea",
          formattedAddress: "Republic of Korea",
          numberOfBanners: 9,
        },
      ]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/browse/" element={<PlacesList />} />
    </Routes>,
    { route: "/browse/" }
  );

  expect(await screen.findByText("🇨🇼")).toBeInTheDocument();
  expect(screen.getByText("🇰🇷")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Curacao \(4\)/ })).toHaveAttribute(
    "href",
    "/browse/curacao"
  );
  expect(
    screen.getByRole("link", { name: /Republic of Korea \(9\)/ })
  ).toHaveAttribute("href", "/browse/south-korea");
});

test("uses cached country places without refetching", async () => {
  window.localStorage.setItem(
    "openbanners-country-places-v1",
    JSON.stringify({
      cachedAt: Date.now(),
      places: [
        {
          id: "cached-netherlands",
          formattedAddress: "Netherlands",
          numberOfBanners: 12,
        },
      ],
    })
  );

  renderWithProviders(
    <Routes>
      <Route path="/browse/" element={<PlacesList />} />
    </Routes>,
    { route: "/browse/" }
  );

  expect(await screen.findByText(/Netherlands \(12\)/)).toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
});

test("bottom bar has Banners and Search, fires menu callbacks, and navigates map route", async () => {
  const onRerouterClick = vi.fn();
  const onTitleClick = vi.fn();
  renderWithProviders(
    <Routes>
      <Route
        path="*"
        element={
          <>
            <AppNav />
            <TopMenu
              onRerouterClick={onRerouterClick}
              onTitleClick={onTitleClick}
            />
            <LocationDisplay />
          </>
        }
      />
      <Route path="/map" element={<LocationDisplay />} />
    </Routes>,
    { route: "/" }
  );

  // Bottom bar: Banners (start page) and Search replace Home / Browse.
  expect(screen.getByRole("link", { name: /^banners$/i })).toHaveAttribute("href", "/");
  expect(screen.getByRole("link", { name: /^search$/i })).toHaveAttribute("href", "/search");
  expect(screen.queryByRole("link", { name: /^home$/i })).not.toBeInTheDocument();
  // The search field moved to the Search tab.
  expect(screen.queryByPlaceholderText("Search banners or places")).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: /go to home page/i }));
  expect(onTitleClick).toHaveBeenCalledTimes(1);

  await userEvent.click(screen.getByRole("button", { name: /more options/i }));
  await userEvent.click(screen.getByRole("menuitem", { name: /reroute banner/i }));
  expect(onRerouterClick).toHaveBeenCalledTimes(1);

  await userEvent.click(screen.getByRole("link", { name: /^map$/i }));
  expect(screen.getByTestId("location-display")).toHaveTextContent("/map");
});

test("sets useful browser titles for app routes", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.includes("/places?used=true&collapsePlaces=true&query=enschede")) {
      return jsonResponse([]);
    }

    if (url.includes("/bnrs?") && url.includes("orderBy=relevance") && url.includes("query=enschede")) {
      return jsonResponse([]);
    }

    if (url.includes("/bnrs?orderBy=proximityStartPoint")) {
      return jsonResponse([]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  const searchRender = renderWithProviders(
    <Routes>
      <Route path="/search/:query" element={<Home />} />
    </Routes>,
    { route: "/search/enschede" }
  );

  await waitFor(() => {
    expect(document.title).toBe("Search: enschede | OpenBanners");
  });

  searchRender.unmount();

  const mapRender = renderWithProviders(
    <Routes>
      <Route path="/map" element={<Home />} />
    </Routes>,
    { route: "/map" }
  );

  await waitFor(() => {
    expect(document.title).toBe("Discovery Map | OpenBanners");
  });

  mapRender.unmount();

  renderWithProviders(
    <Routes>
      <Route path="/rerouter" element={<Home />} />
    </Routes>,
    { route: "/rerouter" }
  );

  await waitFor(() => {
    expect(document.title).toBe("Banner Rerouter | OpenBanners");
  });
});

test("imports a banner into the rerouter, generates a reroute, and stores history locally", async () => {
  const user = userEvent.setup();

  renderWithProviders(
    <Routes>
      <Route path="/rerouter" element={<Home />} />
    </Routes>,
    { route: "/rerouter" }
  );

  expect(await screen.findByText("Banner Rerouter")).toBeInTheDocument();

  const fileInput = screen.getByTestId("rerouter-file-input");
  const importFile = new File(
    [buildTestUmmMissionSet()],
    "test-reroute.umm.json",
    {
      type: "application/json",
    }
  );

  fireEvent.change(fileInput, {
    target: {
      files: [importFile],
    },
  });

  await waitFor(() => {
    const storedState = JSON.parse(
      window.localStorage.getItem(BANNER_REROUTER_STORAGE_KEY)
    );

    expect(storedState?.activeDraftId).toBeTruthy();
  });

  fireEvent.mouseDown(screen.getByLabelText("End portal"));
  const endPortalListbox = await screen.findByRole("listbox");
  fireEvent.click(within(endPortalListbox).getByRole("option", { name: "Portal 18" }));

  await user.click(screen.getByRole("button", { name: /generate reroute/i }));

  expect(await screen.findByText("Reroute 1")).toBeInTheDocument();

  const storedState = JSON.parse(
    window.localStorage.getItem(BANNER_REROUTER_STORAGE_KEY)
  );
  const activeDraftId = storedState.activeDraftId;
  expect(activeDraftId).toBeTruthy();
  expect(storedState.drafts[activeDraftId].routeHistory).toHaveLength(1);
  expect(storedState.drafts[activeDraftId].selectedEndPortalKey).toBe(
    storedState.drafts[activeDraftId].portalPool[17].portalKey
  );
  expect(storedState.drafts[activeDraftId].currentGeneratedRoute.portalOrder).toHaveLength(
    36
  );
  expect(storedState.drafts[activeDraftId].currentGeneratedRoute.orderedPortals).toBeUndefined();
  expect(storedState.drafts[activeDraftId].currentGeneratedRoute.missions).toBeUndefined();
  expect(storedState.drafts[activeDraftId].currentGeneratedRoute.summary.portalCount).toBe(
    36
  );
  expect(
    storedState.drafts[activeDraftId].currentGeneratedRoute.summary.endPortalTitle
  ).toBe("Portal 18");
});

test("confirms before clearing the rerouter workspace", async () => {
  const user = userEvent.setup();

  renderWithProviders(
    <Routes>
      <Route path="/rerouter" element={<Home />} />
    </Routes>,
    { route: "/rerouter" }
  );

  const fileInput = await screen.findByTestId("rerouter-file-input");
  const importFile = new File(
    [buildTestUmmMissionSet()],
    "test-reroute-clear.umm.json",
    {
      type: "application/json",
    }
  );

  fireEvent.change(fileInput, {
    target: {
      files: [importFile],
    },
  });

  expect(await screen.findByRole("button", { name: /clear workspace/i })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /clear workspace/i }));
  expect(screen.getByRole("dialog", { name: /clear workspace/i })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /^cancel$/i }));
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: /clear workspace/i })
    ).not.toBeInTheDocument();
  });
  expect(screen.getByRole("button", { name: /clear workspace/i })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /clear workspace/i }));
  await user.click(
    within(screen.getByRole("dialog", { name: /clear workspace/i })).getByRole(
      "button",
      { name: /clear workspace/i }
    )
  );

  await waitFor(() => {
    expect(
      screen.queryByRole("button", { name: /clear workspace/i })
    ).not.toBeInTheDocument();
  });
  expect(
    screen.getByRole("button", { name: /import banner umm/i })
  ).toBeInTheDocument();
  expect(window.localStorage.getItem(BANNER_REROUTER_STORAGE_KEY)).toBeNull();
});

test("can disable and delete imported portals in the rerouter", async () => {
  const user = userEvent.setup();

  renderWithProviders(
    <Routes>
      <Route path="/rerouter" element={<Home />} />
    </Routes>,
    { route: "/rerouter" }
  );

  const fileInput = await screen.findByTestId("rerouter-file-input");
  const importFile = new File(
    [buildTestUmmMissionSet()],
    "test-reroute-controls.umm.json",
    {
      type: "application/json",
    }
  );

  fireEvent.change(fileInput, {
    target: {
      files: [importFile],
    },
  });

  await user.click(
    await screen.findByRole("button", { name: /imported portal pool/i })
  );

  await user.click(
    await screen.findByRole("button", { name: /^Require Portal 3$/i })
  );

  expect(await screen.findByText("1 required")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /^Unrequire Portal 3$/i })
  ).toBeInTheDocument();

  await user.click(
    await screen.findByRole("button", { name: /^Disable Portal 1$/i })
  );

  expect(await screen.findByText("41 active portals")).toBeInTheDocument();
  expect(screen.getByText("1 disabled")).toBeInTheDocument();
  expect(screen.getByText("1 required")).toBeInTheDocument();

  const startPortalSelect = screen.getByLabelText("Start portal");
  fireEvent.mouseDown(startPortalSelect);

  let listbox = await screen.findByRole("listbox");
  expect(within(listbox).queryByRole("option", { name: "Portal 1" })).toBeNull();

  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: /^Delete Portal 2$/i }));

  expect(await screen.findByText("40 active portals")).toBeInTheDocument();

  fireEvent.mouseDown(screen.getByLabelText("Start portal"));
  listbox = await screen.findByRole("listbox");
  expect(within(listbox).queryByRole("option", { name: "Portal 2" })).toBeNull();

  await user.keyboard("{Escape}");
});

test("sorts the rerouter start portal list alphabetically", async () => {
  const user = userEvent.setup();
  const unsortedTitles = [
    "Zulu Portal",
    "alpha portal",
    "Mission Portal 10",
    "Mission Portal 2",
    "Bravo Portal",
    "portal 11",
    "Portal 3",
    "Gamma Portal",
    "delta portal",
    "Echo Portal",
    "Foxtrot Portal",
    "Hotel Portal",
    "India Portal",
    "Juliet Portal",
    "Kilo Portal",
    "Lima Portal",
    "Mike Portal",
    "November Portal",
    "Oscar Portal",
    "Papa Portal",
    "Quebec Portal",
    "Romeo Portal",
    "Sierra Portal",
    "Tango Portal",
    "Uniform Portal",
    "Victor Portal",
    "Whiskey Portal",
    "X-ray Portal",
    "Yankee Portal",
    "Portal 12",
    "Portal 1",
    "Portal 20",
    "Portal 4",
    "Portal 5",
    "Portal 6",
    "Portal 7",
    "Portal 8",
    "Portal 9",
    "Portal 13",
    "Portal 14",
    "Portal 15",
    "Portal 16",
  ];

  renderWithProviders(
    <Routes>
      <Route path="/rerouter" element={<Home />} />
    </Routes>,
    { route: "/rerouter" }
  );

  const fileInput = await screen.findByTestId("rerouter-file-input");
  const importFile = new File(
    [
      buildTestUmmMissionSet({
        portalTitleBuilder: (absoluteIndex) => unsortedTitles[absoluteIndex],
      }),
    ],
    "test-reroute-sorted.umm.json",
    {
      type: "application/json",
    }
  );

  fireEvent.change(fileInput, {
    target: {
      files: [importFile],
    },
  });

  const startPortalSelect = await screen.findByLabelText("Start portal");

  fireEvent.mouseDown(startPortalSelect);

  const listbox = await screen.findByRole("listbox");
  const optionTexts = within(listbox)
    .getAllByRole("option")
    .map((option) => option.textContent);

  expect(optionTexts.slice(0, 8)).toEqual([
    "alpha portal",
    "Bravo Portal",
    "delta portal",
    "Echo Portal",
    "Foxtrot Portal",
    "Gamma Portal",
    "Hotel Portal",
    "India Portal",
  ]);
  expect(optionTexts).toContain("Mission Portal 2");
  expect(optionTexts).toContain("Mission Portal 10");
  expect(optionTexts.indexOf("Mission Portal 2")).toBeLessThan(
    optionTexts.indexOf("Mission Portal 10")
  );
  expect(optionTexts.indexOf("Portal 9")).toBeLessThan(
    optionTexts.indexOf("portal 11")
  );
  expect(optionTexts.indexOf("portal 11")).toBeLessThan(
    optionTexts.indexOf("Portal 12")
  );

  await user.keyboard("{Escape}");
});

test("top menu shows a labelled Sign in button when bannergress auth has no valid session", async () => {
  renderWithProviders(
    <Routes>
      <Route
        path="*"
        element={
          <TopMenu
            onBrowseClick={vi.fn()}
            onTitleClick={vi.fn()}
            onSearch={vi.fn()}
          />
        }
      />
    </Routes>
  );

  expect(
    await screen.findByRole("button", { name: /^sign in$/i }, { timeout: 3000 })
  ).toHaveTextContent("Sign in");
});

function renderTopMenuWithUserAgent(userAgent) {
  const spy = userAgent ? vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent) : null;
  renderWithProviders(
    <Routes>
      <Route
        path="*"
        element={
          <TopMenu
            onBrowseClick={vi.fn()}
            onTitleClick={vi.fn()}
            onSearch={vi.fn()}
          />
        }
      />
    </Routes>
  );
  return spy;
}

test("top menu on desktop offers Get the app with store badges and QR codes", async () => {
  const user = userEvent.setup();
  const spy = renderTopMenuWithUserAgent(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
  );
  try {
    await user.click(screen.getByRole("button", { name: /more options/i }));
    expect(document.querySelector('a[href="/OpenBanners.apk"]')).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /install web app/i })).toBeNull();
    // Badges next to Source code.
    expect(screen.getByRole("menuitem", { name: /get it on google play/i })).toHaveAttribute(
      "href",
      "https://play.google.com/store/apps/details?id=org.openbanners.app"
    );
    expect(screen.getByRole("menuitem", { name: /get it on f-droid/i })).toHaveAttribute(
      "href",
      "https://f-droid.org/packages/org.openbanners.app/"
    );
    await user.click(await screen.findByRole("menuitem", { name: /get the app/i }));
    const dialog = await screen.findByRole("dialog", { name: /get the app/i });
    expect(within(dialog).getByRole("link", { name: /get it on google play/i })).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: /get it on f-droid/i })).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: /qr code for google play/i })).toHaveAttribute(
      "data-qr-value",
      "https://play.google.com/store/apps/details?id=org.openbanners.app"
    );
    expect(within(dialog).getByRole("img", { name: /qr code for f-droid/i })).toHaveAttribute(
      "data-qr-value",
      "https://f-droid.org/packages/org.openbanners.app/"
    );
  } finally {
    spy?.mockRestore();
  }
});

test("top menu on Android offers Get the app with only the store badges", async () => {
  const user = userEvent.setup();
  const spy = renderTopMenuWithUserAgent(
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"
  );
  try {
    await user.click(screen.getByRole("button", { name: /more options/i }));
    expect(screen.queryByRole("menuitem", { name: /install web app/i })).toBeNull();
    await user.click(await screen.findByRole("menuitem", { name: /get the app/i }));
    const dialog = await screen.findByRole("dialog", { name: /get the app/i });
    expect(within(dialog).getByRole("link", { name: /get it on google play/i })).toBeInTheDocument();
    expect(within(dialog).queryByRole("img", { name: /qr code/i })).toBeNull();
    expect(within(dialog).getByRole("link", { name: /get it on f-droid/i })).toBeInTheDocument();
    expect(within(dialog).queryByText(/web app/i)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /install/i })).toBeNull();
    expect(within(dialog).queryByText(/no longer updated/i)).toBeNull();
  } finally {
    spy?.mockRestore();
  }
});

test("top menu on iOS keeps Install web app", async () => {
  const user = userEvent.setup();
  const spy = renderTopMenuWithUserAgent(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"
  );
  try {
    await user.click(screen.getByRole("button", { name: /more options/i }));
    expect(screen.queryByRole("menuitem", { name: /get the app/i })).toBeNull();
    await user.click(await screen.findByRole("menuitem", { name: /install web app/i }));
    const dialog = await screen.findByRole("dialog", { name: /install openbanners/i });
    expect(within(dialog).getByText(/add to home screen/i)).toBeInTheDocument();
  } finally {
    spy?.mockRestore();
  }
});

test("top menu opens Join on Telegram, which says when it isn't set up yet", async () => {
  const user = userEvent.setup();
  global.fetch.mockImplementation((url) =>
    Promise.resolve(
      String(url) === "/_openbanners/telegram/v1/status"
        ? { ok: true, status: 200, json: async () => ({ enabled: false, bot: "OpenBannersBot" }) }
        : { ok: false, status: 404, json: async () => ({}) }
    )
  );
  renderWithProviders(
    <Routes>
      <Route
        path="*"
        element={
          <TopMenu
            onBrowseClick={vi.fn()}
            onTitleClick={vi.fn()}
            onSearch={vi.fn()}
          />
        }
      />
    </Routes>
  );

  await user.click(screen.getByRole("button", { name: /more options/i }));
  await user.click(await screen.findByRole("menuitem", { name: /join on telegram/i }));
  const dialog = await screen.findByRole("dialog", { name: /join on telegram/i });
  expect(await within(dialog).findByText(/isn’t available yet/i)).toBeInTheDocument();
});

test("top menu opens the OpenBanners Overlay download dialog with its three sources", async () => {
  const user = userEvent.setup();
  renderWithProviders(
    <Routes>
      <Route
        path="*"
        element={
          <TopMenu
            onBrowseClick={vi.fn()}
            onTitleClick={vi.fn()}
            onSearch={vi.fn()}
          />
        }
      />
    </Routes>
  );

  await user.click(screen.getByRole("button", { name: /more options/i }));
  await user.click(
    await screen.findByRole("menuitem", { name: /download openbanners overlay/i })
  );
  const dialog = await screen.findByRole("dialog", { name: /download openbanners overlay/i });
  const hrefs = within(dialog)
    .getAllByRole("link")
    .map((link) => {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link.getAttribute("rel")).toMatch(/noopener/);
      return link.getAttribute("href");
    });
  expect(hrefs).toEqual([
    "https://play.google.com/store/apps/details?id=org.openbanners.overlay",
    "https://f-droid.org/packages/org.openbanners.overlay/",
    "https://github.com/Gamer1120/OpenBanners-overlay/releases/latest",
  ]);
  expect(within(dialog).getByText("Google Play")).toBeInTheDocument();
  expect(within(dialog).getByText("F-Droid")).toBeInTheDocument();
  expect(within(dialog).getByRole("link", { name: "Open in Google Play" })).toBeInTheDocument();
  expect(within(dialog).queryByText(/tester|google group/i)).not.toBeInTheDocument();

  await user.click(within(dialog).getByRole("button", { name: /close/i }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("top menu shows the signed-in button when bannergress auth is stored locally", async () => {
  const syncSpy = vi
    .spyOn(bannergressSync, "requestBannergressSyncData")
    .mockResolvedValue({
      syncedAt: new Date().toISOString(),
      bannerLists: {},
    });

  window.localStorage.setItem(
    BANNERGRESS_AUTH_STORAGE_KEY,
    JSON.stringify({
      accessToken: "test-access-token",
      refreshToken: "test-refresh-token",
      accessExpiresAt: Date.now() + 5 * 60 * 1000,
      refreshExpiresAt: Date.now() + 30 * 60 * 1000,
      updatedAt: Date.now(),
    })
  );

  renderWithProviders(
    <Routes>
      <Route
        path="*"
        element={
          <TopMenu
            onBrowseClick={vi.fn()}
            onTitleClick={vi.fn()}
            onSearch={vi.fn()}
          />
        }
      />
    </Routes>
  );

  expect(
    await screen.findByText("Signed in", { exact: true }, { timeout: 3000 })
  ).toBeInTheDocument();
  await waitFor(() => expect(syncSpy).toHaveBeenCalledTimes(1));
});

test("top menu does not duplicate Banner Together list loading", async () => {
  const syncSpy = vi
    .spyOn(bannergressSync, "requestBannergressSyncData")
    .mockResolvedValue({
      syncedAt: new Date().toISOString(),
      bannerLists: {},
    });
  window.localStorage.setItem(
    BANNERGRESS_AUTH_STORAGE_KEY,
    JSON.stringify({
      accessToken: "test-access-token",
      refreshToken: "test-refresh-token",
      accessExpiresAt: Date.now() + 5 * 60 * 1000,
      refreshExpiresAt: Date.now() + 30 * 60 * 1000,
      updatedAt: Date.now(),
    })
  );

  renderWithProviders(
    <Routes>
      <Route
        path="*"
        element={
          <TopMenu
            onBrowseClick={vi.fn()}
            onTitleClick={vi.fn()}
            onSearch={vi.fn()}
          />
        }
      />
    </Routes>,
    { route: "/together/enschede-place" }
  );

  expect(
    await screen.findByText("Signed in", { exact: true }, { timeout: 3000 })
  ).toBeInTheDocument();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(syncSpy).not.toHaveBeenCalled();
});

test("renders place and banner search results", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.includes("/places?used=true&collapsePlaces=true&query=enschede")) {
      return jsonResponse([
        {
          id: "enschede-place",
          shortName: "Enschede",
          type: "CITY",
          numberOfBanners: 22,
        },
      ]);
    }

    if (url.includes("/bnrs?") && url.includes("orderBy=relevance") && url.includes("query=enschede")) {
      return jsonResponse([
        {
          id: "search-banner",
          title: "Search Banner",
          picture: "/images/search.jpg",
          numberOfMissions: 12,
          lengthMeters: 3600,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
      ]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/search/:query" element={<SearchResults />} />
    </Routes>,
    { route: "/search/enschede" }
  );

  expect(await screen.findByRole("link", { name: /Enschede \(CITY\) \(22\)/ })).toBeInTheDocument();
  expect(await screen.findByText("Search Banner")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /visual banner view/i })
  ).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("link", { name: /search banner/i })).toHaveAttribute(
    "href",
    "/banner/search-banner"
  );
});

test("persists compact banner view preference across result screens", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.includes("/places?used=true&type=country")) {
      return jsonResponse([]);
    }

    if (url.includes("/bnrs?limit=24&offset=0&orderBy=created")) {
      return jsonResponse([
        {
          id: "browse-banner",
          title: "Browse Banner",
          picture: "/images/browse.jpg",
          numberOfMissions: 6,
          lengthMeters: 2400,
          formattedAddress: "Utrecht, NL",
          numberOfDisabledMissions: 0,
        },
      ]);
    }

    if (url.includes("/places?used=true&collapsePlaces=true&query=enschede")) {
      return jsonResponse([]);
    }

    if (url.includes("/bnrs?") && url.includes("orderBy=relevance") && url.includes("query=enschede")) {
      return jsonResponse([
        {
          id: "search-banner",
          title: "Search Banner",
          picture: "/images/search.jpg",
          numberOfMissions: 12,
          lengthMeters: 3600,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
      ]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  const user = userEvent.setup();

  const { unmount } = renderWithProviders(
    <Routes>
      <Route path="/browse/" element={<BrowsingPage />} />
    </Routes>,
    { route: "/browse/" }
  );

  await screen.findByText("Browse Banner");
  await user.click(screen.getByRole("button", { name: /compact banner view/i }));
  expect(
    screen.getByRole("button", { name: /compact banner view/i })
  ).toHaveAttribute("aria-pressed", "true");

  unmount();

  renderWithProviders(
    <Routes>
      <Route path="/search/:query" element={<SearchResults />} />
    </Routes>,
    { route: "/search/enschede" }
  );

  await screen.findByText("Search Banner");
  expect(
    screen.getByRole("button", { name: /compact banner view/i })
  ).toHaveAttribute("aria-pressed", "true");
});

test("shows place results before banner results finish loading", async () => {
  const bannerResponse = deferred();

  global.fetch.mockImplementation((url) => {
    if (url.includes("/places?used=true&collapsePlaces=true&query=enschede")) {
      return jsonResponse([
        {
          id: "enschede-place",
          shortName: "Enschede",
          type: "CITY",
          numberOfBanners: 22,
        },
      ]);
    }

    if (url.includes("/bnrs?") && url.includes("orderBy=relevance") && url.includes("query=enschede")) {
      return bannerResponse.promise;
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/search/:query" element={<SearchResults />} />
    </Routes>,
    { route: "/search/enschede" }
  );

  expect(await screen.findByRole("link", { name: /Enschede \(CITY\) \(22\)/ })).toBeInTheDocument();
  expect(screen.queryByText("Search Banner")).not.toBeInTheDocument();

  bannerResponse.resolve({
    json: () =>
      Promise.resolve([
        {
          id: "search-banner",
          title: "Search Banner",
          picture: "/images/search.jpg",
          numberOfMissions: 12,
          lengthMeters: 3600,
          formattedAddress: "Enschede, NL",
          numberOfDisabledMissions: 0,
        },
      ]),
  });

  expect(await screen.findByText("Search Banner")).toBeInTheDocument();
});

test("shows an empty state when search returns no places or banners", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.includes("query=missing")) {
      return jsonResponse([]);
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/search/:query" element={<SearchResults />} />
    </Routes>,
    { route: "/search/missing" }
  );

  expect(await screen.findByText('No results found for "missing".')).toBeInTheDocument();
});

test("renders banner details route with actions", async () => {
  const user = userEvent.setup();

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/detail-banner")) {
      return jsonResponse({
        id: "detail-banner",
        title: "Detail Banner",
        picture: "/images/detail.jpg",
        numberOfMissions: 6,
        lengthMeters: 2100,
        formattedAddress: "Amsterdam, NL",
        description: "A banner used for smoke testing.",
        startLatitude: 52.37,
        startLongitude: 4.89,
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/detail-banner" }
  );

  expect(await screen.findByText("Detail Banner")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /share banner/i }));

  expect(navigator.share).toHaveBeenCalledWith({
    title: "Detail Banner",
    text: [
      "Detail Banner",
      "https://openbanners.org/banner/detail-banner",
      "https://bannergress.com/banner/detail-banner",
    ].join("\n"),
  });
});

test("links banner detail location to that place browse page", async () => {
  const user = userEvent.setup();
  const placeScope = getBrowseStateScope({ placeId: "amsterdam-1234" });

  saveBrowseState(placeScope, {
    filters: {
      ...DEFAULT_BANNER_FILTERS,
      showOfflineBanners: true,
    },
    banners: [
      {
        id: "stale-banner",
        title: "Stale Banner",
      },
    ],
    hasLoaded: true,
  });

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/location-link-banner")) {
      return jsonResponse({
        id: "location-link-banner",
        title: "Location Link Banner",
        picture: "/images/detail.jpg",
        numberOfMissions: 6,
        lengthMeters: 2100,
        formattedAddress: "Amsterdam, NL",
        startPlaceId: "amsterdam-1234",
        description: "A banner used for location link testing.",
        startLatitude: 52.37,
        startLongitude: 4.89,
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <>
      <LocationDisplay />
      <Routes>
        <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
        <Route path="/browse/:placeId" element={<div>Browse target</div>} />
      </Routes>
    </>,
    { route: "/banner/location-link-banner" }
  );

  const locationLink = await screen.findByRole("link", {
    name: "Amsterdam, NL",
  });
  expect(locationLink).toHaveAttribute("href", "/browse/amsterdam-1234");

  await user.click(locationLink);

  expect(screen.getByTestId("location-display")).toHaveTextContent(
    "/browse/amsterdam-1234"
  );
  expect(readBrowseState(placeScope).filters).toEqual(DEFAULT_BANNER_FILTERS);
  expect(readBrowseState(placeScope).banners).toEqual([]);
});

test("shows Bannergress warnings on the banner details page", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/warning-banner")) {
      return jsonResponse({
        id: "warning-banner",
        title: "Warning Banner",
        picture: "/images/detail.jpg",
        numberOfMissions: 6,
        lengthMeters: 2100,
        formattedAddress: "Geneva, Switzerland",
        warning:
          "This mission goes over a graveyard that's only open between 07:30 and 19:00",
        description: "A banner used for warning testing.",
        startLatitude: 46.2,
        startLongitude: 6.14,
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 46.2,
                  longitude: 6.14,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/warning-banner" }
  );

  expect(await screen.findByText("Warning Banner")).toBeInTheDocument();

  const warning = screen.getByText("Bannergress warning").closest('[role="note"]');
  expect(warning).toHaveTextContent("Bannergress warning");
  expect(warning).toHaveTextContent(
    "This mission goes over a graveyard that's only open between 07:30 and 19:00"
  );
});

test("warns about passphrases and opens those missions", async () => {
  const step = (title, objective, latitude) => ({
    objective,
    poi: { id: title, title, type: "portal", latitude, longitude: 6.14 },
  });
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/_openbanners/passphrases/v1/banners/passphrase-banner")) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({
        bannerId: "passphrase-banner",
        blocked: null,
        pendingDays: 30,
        viewer: null,
        answers: [
          { id: 1, missionId: "m-2", missionIndex: 1, stepIndex: 1, kind: "number", source: "crowd", status: "live", answer: "2", confirms: 3, wrongs: 0, myVote: null, visibleAt: "2026-10-22T00:00:00Z" },
        ],
      }) });
    }
    if (url.endsWith("/bnrs/passphrase-banner")) {
      return jsonResponse({
        id: "passphrase-banner",
        title: "Passphrase Banner",
        picture: "/images/detail.jpg",
        numberOfMissions: 2,
        lengthMeters: 900,
        startLatitude: 46.2,
        startLongitude: 6.14,
        missions: {
          0: { id: "m-1", title: "First", steps: { 0: step("Fountain", "hack", 46.2) } },
          1: {
            id: "m-2",
            title: "Second",
            steps: { 0: step("Statue", "hack", 46.201), 1: step("Plaque", "enterPassphrase", 46.202) },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/passphrase-banner" }
  );

  const alert = (await screen.findByText("Mission 2 asks for a passphrase")).closest('[role="note"]');
  // Under the title, once the answers are loaded: known, and the mission number.
  expect(await within(alert).findByText("Answer known · it’s the mission number")).toBeInTheDocument();
  expect(alert).toHaveTextContent(/^Mission 2 asks for a passphraseAnswer known · it’s the mission number⚪No medal yet: nobody has confirmed these answers/);
  expect(screen.queryByRole("button", { name: /show mission/i })).toBeNull();

  await userEvent.setup().click(screen.getByRole("tab", { name: "Missions" }));
  await userEvent.setup().click(screen.getByRole("button", { name: /Mission 2:\s*Second/ }));

  const waypoints = await screen.findByRole("list", { name: "Waypoints of mission 2" });
  expect(waypoints).toHaveTextContent("Enter passphrase");
  expect(screen.getByText("Passphrase")).toHaveClass("chip");
  expect(screen.getByText(/1 with a passphrase/)).toBeInTheDocument();

  expect(await screen.findByText("1 of 1 answer known")).toBeInTheDocument();
  expect(within(waypoints).queryByText("2", { selector: ".wp-ans-text" })).toBeNull();
  await userEvent.setup().click(within(waypoints).getByRole("button", { name: "Show answer" }));
  expect(within(waypoints).getByText("2", { selector: ".wp-ans-text" })).toBeInTheDocument();
  // No per-answer votes on the site any more (whole-banner medals instead).
  expect(within(waypoints).queryByText(/3 confirmed/)).toBeNull();
  expect(within(waypoints).queryByRole("button", { name: /This answer is (right|wrong)/ })).toBeNull();
});

test("shows separate overview and map tabs for banner details on mobile", async () => {
  useMediaQuery.mockReturnValue(true);

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/mobile-detail-banner")) {
      return jsonResponse({
        id: "mobile-detail-banner",
        title: "Mobile Detail Banner",
        picture: "/images/detail.jpg",
        numberOfMissions: 6,
        lengthMeters: 2100,
        formattedAddress: "Amsterdam, NL",
        description: "A banner used for mobile layout testing.",
        startLatitude: 52.37,
        startLongitude: 4.89,
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  const user = userEvent.setup();

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/mobile-detail-banner" }
  );

  expect(await screen.findByText("Mobile Detail Banner")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: /overview/i })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  expect(screen.queryByTestId("map-container")).not.toBeInTheDocument();

  await user.click(screen.getByRole("tab", { name: /map/i }));

  expect(screen.getByRole("tab", { name: /map/i })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  expect(screen.getByTestId("map-container")).toBeInTheDocument();
});

test("renders a single visible map for banner details even with multiple missions", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/large-banner")) {
      return jsonResponse({
        id: "large-banner",
        title: "Large Banner",
        picture: "/images/detail.jpg",
        numberOfMissions: 2,
        lengthMeters: 2100,
        formattedAddress: "Amsterdam, NL",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
          "mission-2": {
            id: "mission-2",
            steps: {
              0: {
                poi: {
                  title: "Portal Two",
                  type: "portal",
                  latitude: 52.38,
                  longitude: 4.9,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/large-banner" }
  );

  expect(await screen.findByText("Large Banner")).toBeInTheDocument();
  expect(screen.getAllByTestId("map-container")).toHaveLength(1);
});

test("keeps a filler slot of the banner empty in the artwork, like Bannergress", async () => {
  // Like 广式双马尾-f8aa: position 1 is left out on purpose (another banner's mission).
  const mission = (position) => ({
    id: `gap-mission-${position}`,
    title: `Gap mission ${position}`,
    picture: `https://example.com/pic-${position}`,
    steps: {
      0: { poi: { title: `Portal ${position}`, type: "portal", latitude: 52.37 + position / 100, longitude: 4.89 } },
    },
  });
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/gap-banner")) {
      return jsonResponse({
        id: "gap-banner",
        title: "Gap Banner",
        picture: "/images/gap.jpg",
        numberOfMissions: 5,
        width: 6,
        lengthMeters: 2100,
        missions: Object.fromEntries([0, 2, 3, 4, 5].map((position) => [String(position), mission(position)])),
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  const { container } = renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/gap-banner" }
  );

  expect(await screen.findByText("Gap Banner")).toBeInTheDocument();
  const cells = [...container.querySelector(".mosaic").children].map((cell) =>
    cell.classList.contains("gap") ? "gap" : cell.querySelector("img")?.getAttribute("src").replace(/^.*pic-(\d+)=s\d+$/, "$1")
  );
  expect(cells).toEqual(["5", "4", "3", "2", "gap", "0"]);
  // The mission list holds only the missions that are there, in banner order, like Bannergress.
  fireEvent.click(screen.getByRole("tab", { name: /^missions$/i }));
  const list = await screen.findByRole("list", { name: /missions in order/i });
  expect(within(list).getAllByRole("listitem").filter((item) => item.parentElement === list)).toHaveLength(5);
  expect(within(list).getByText("Gap mission 0")).toBeInTheDocument();
  expect(within(list).getByText("Gap mission 5")).toBeInTheDocument();
});

test("polls the BannerGuider user location every 2 seconds without resetting an already-centered map", async () => {
  const intervalCallbacks = [];
  const setIntervalSpy = vi
    .spyOn(window, "setInterval")
    .mockImplementation((callback, delay) => {
      intervalCallbacks.push({ callback, delay });
      return 1;
    });

  const geoSuccessCallbacks = [];
  const geolocation = {
    getCurrentPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
    }),
  };

  Object.defineProperty(globalThis.navigator, "geolocation", {
    configurable: true,
    value: geolocation,
  });

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/recenter-banner")) {
      return jsonResponse({
        id: "recenter-banner",
        title: "Recenter Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  try {
    renderWithProviders(
      <Routes>
        <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
      </Routes>,
      { route: "/bannerguider/recenter-banner" }
    );

    await screen.findByTestId("map-container");

    const overlay = document.querySelector('[data-map-overlay="mission-controls"]');
    expect(overlay).toBeTruthy();
    Object.defineProperty(overlay, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 10, top: 10, right: 150, bottom: 110, width: 140, height: 100 }),
    });

    expect(geolocation.getCurrentPosition).toHaveBeenCalled();
    expect(geoSuccessCallbacks.length).toBeGreaterThanOrEqual(1);
    expect(intervalCallbacks.length).toBeGreaterThanOrEqual(1);
    expect(intervalCallbacks.at(-1)?.delay).toBe(2000);

    const { useMap } = await import("react-leaflet");
    const map = useMap();
    const activeIntervalCallback = intervalCallbacks.at(-1)?.callback;

    await act(async () => {
      geoSuccessCallbacks.at(-1)({
        coords: {
          latitude: 52.37,
          longitude: 4.89,
          accuracy: 10,
          heading: null,
          speed: 0,
        },
      });
    });

    expect(map.invalidateSize).toHaveBeenCalledWith({
      animate: false,
      pan: false,
    });
    expect(map.invalidateSize.mock.invocationCallOrder.at(-1)).toBeLessThan(
      map.setView.mock.invocationCallOrder.at(-1)
    );
    const initialCenter = map.setView.mock.calls.at(-1)?.[0];
    expect(initialCenter?.lat).toEqual(expect.any(Number));
    expect(initialCenter?.lng).toEqual(expect.any(Number));
    expect(map.setView.mock.calls.at(-1)?.[1]).toEqual(expect.any(Number));
    expect(map.setView.mock.calls.at(-1)?.[2]).toEqual(
      expect.objectContaining({
        animate: false,
        reset: true,
      })
    );

    const initialPollCount = geolocation.getCurrentPosition.mock.calls.length;

    await act(async () => {
      activeIntervalCallback?.();
    });

    expect(geolocation.getCurrentPosition.mock.calls.length).toBe(
      initialPollCount + 1
    );
    expect(geoSuccessCallbacks.length).toBeGreaterThanOrEqual(2);

    await act(async () => {
      geoSuccessCallbacks.at(-1)({
        coords: {
          latitude: 52.37,
          longitude: 4.89,
          accuracy: 10,
          heading: null,
          speed: 0,
        },
      });
    });

    expect(map.invalidateSize).toHaveBeenCalledTimes(1);
    expect(map.panTo).not.toHaveBeenCalled();
    expect(map.setView).toHaveBeenCalledTimes(1);
  } finally {
    setIntervalSpy.mockRestore();
  }
});

test("renders the BannerGuider user location marker as non-interactive", async () => {
  const geoSuccessCallbacks = [];
  const geolocation = {
    getCurrentPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
    }),
  };

  Object.defineProperty(globalThis.navigator, "geolocation", {
    configurable: true,
    value: geolocation,
  });

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/passive-location-marker-banner")) {
      return jsonResponse({
        id: "passive-location-marker-banner",
        title: "Passive Location Marker Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
    </Routes>,
    { route: "/bannerguider/passive-location-marker-banner" }
  );

  await screen.findByTestId("map-container");
  expect(geoSuccessCallbacks.length).toBeGreaterThanOrEqual(1);

  await act(async () => {
    geoSuccessCallbacks.at(-1)({
      coords: {
        latitude: 52.37,
        longitude: 4.89,
        accuracy: 10,
        heading: null,
        speed: 0,
      },
    });
  });

  const userMarker = screen
    .getAllByTestId("marker-52.37-4.89")
    .find((element) => element.getAttribute("data-interactive") === "false");
  expect(userMarker).toBeTruthy();
  expect(userMarker).toHaveAttribute("data-interactive", "false");
  expect(userMarker).toHaveAttribute("data-keyboard", "false");
  expect(userMarker).toHaveAttribute("data-autopan-on-focus", "false");
  expect(userMarker).toHaveAttribute("data-bubbling-mouse-events", "false");
});

test("BannerGuider fits bounds without animation after banner load", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/non-animated-fitbounds-banner")) {
      return jsonResponse({
        id: "non-animated-fitbounds-banner",
        title: "Non Animated FitBounds Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
          "mission-2": {
            id: "mission-2",
            steps: {
              0: {
                poi: {
                  title: "Portal Two",
                  type: "portal",
                  latitude: 52.375,
                  longitude: 4.895,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
    </Routes>,
    { route: "/bannerguider/non-animated-fitbounds-banner" }
  );

  await screen.findByTestId("map-container");

  const { useMap } = await import("react-leaflet");
  const map = useMap();

  await waitFor(() => {
    expect(map.fitBounds).toHaveBeenCalled();
  });

  expect(map.stop).toHaveBeenCalled();
  expect(map.fitBounds.mock.calls.at(-1)?.[1]).toEqual(
    expect.objectContaining({
      animate: false,
      padding: [50, 50],
    })
  );
});

test("does not snap the BannerGuider back on the next stationary poll after a manual pan", async () => {
  const geoSuccessCallbacks = [];
  const geolocation = {
    getCurrentPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
    }),
  };

  Object.defineProperty(globalThis.navigator, "geolocation", {
    configurable: true,
    value: geolocation,
  });

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/manual-pan-banner")) {
      return jsonResponse({
        id: "manual-pan-banner",
        title: "Manual Pan Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
    </Routes>,
    { route: "/bannerguider/manual-pan-banner" }
  );

  await screen.findByTestId("map-container");

  const { useMap } = await import("react-leaflet");
  const map = useMap();
  const container = map.getContainer();

  expect(geoSuccessCallbacks.length).toBeGreaterThanOrEqual(1);

  await act(async () => {
    geoSuccessCallbacks.at(-1)({
      coords: {
        latitude: 52.37,
        longitude: 4.89,
        accuracy: 10,
        heading: null,
        speed: 0,
      },
    });
  });

  expect(map.setView).toHaveBeenCalledTimes(1);

  map.setView({ lat: 52.39, lng: 4.91 }, map.getZoom(), {
    animate: false,
    reset: true,
  });
  map.setView.mockClear();
  map.invalidateSize.mockClear();
  container.__handlers.dragstart?.();

  await act(async () => {
    geoSuccessCallbacks.at(-1)({
      coords: {
        latitude: 52.37,
        longitude: 4.89,
        accuracy: 10,
        heading: null,
        speed: 0,
      },
    });
  });

  expect(map.setView).toHaveBeenCalledTimes(1);
  const recenteredTarget = map.setView.mock.calls.at(-1)?.[0];
  expect(recenteredTarget?.lat).toBeCloseTo(52.37, 5);
  expect(recenteredTarget?.lng).toBeCloseTo(4.89, 5);
  expect(map.setView.mock.calls.at(-1)?.[2]).toEqual(
    expect.objectContaining({
      animate: false,
    })
  );
  expect(map.setView.mock.calls.at(-1)?.[2]).not.toHaveProperty("reset");
  expect(map.invalidateSize).not.toHaveBeenCalled();
  expect(map.panTo).not.toHaveBeenCalled();
});

test("keeps the BannerGuider user marker visible in the safe area on small screens", async () => {
  const geoSuccessCallbacks = [];
  const geolocation = {
    getCurrentPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
    }),
    watchPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
      return 1;
    }),
    clearWatch: vi.fn(),
  };

  Object.defineProperty(globalThis.navigator, "geolocation", {
    configurable: true,
    value: geolocation,
  });

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/safe-area-banner")) {
      return jsonResponse({
        id: "safe-area-banner",
        title: "Safe Area Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
    </Routes>,
    { route: "/bannerguider/safe-area-banner" }
  );

  await screen.findByTestId("map-container");

  const overlay = document.querySelector('[data-map-overlay="mission-controls"]');
  expect(overlay).toBeTruthy();
  Object.defineProperty(overlay, "getBoundingClientRect", {
    value: () => ({ left: 10, top: 10, right: 150, bottom: 110, width: 140, height: 100 }),
  });

  expect(geoSuccessCallbacks.length).toBeGreaterThanOrEqual(1);

  await act(async () => {
    geoSuccessCallbacks[0]({
      coords: {
        latitude: 52.37,
        longitude: 4.89,
        accuracy: 10,
        heading: null,
        speed: 0,
      },
    });
  });

  await act(async () => {
    geoSuccessCallbacks.at(-1)({
      coords: {
        latitude: 52.3702,
        longitude: 4.8902,
        accuracy: 8,
        heading: null,
        speed: 1,
      },
    });
  });

  const { useMap } = await import("react-leaflet");
  const map = useMap();
  expect(map.setView).toHaveBeenCalled();
  const point = map.latLngToContainerPoint({
    lat: 52.3702,
    lng: 4.8902,
  });

  expect(point.x).toBe(255);
  expect(point.y).toBe(320);
});

test("hides BannerGuider copy debug information outside debug URLs", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/debug-location-banner")) {
      return jsonResponse({
        id: "debug-location-banner",
        title: "Debug Location Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
      <Route path="/bannerguider/:bannerId/debug" element={<BannerGuider />} />
    </Routes>,
    { route: "/bannerguider/debug-location-banner" }
  );

  await screen.findByTestId("map-container");

  expect(
    screen.queryByRole("button", {
      name: /copy bannerguider debug information/i,
    })
  ).not.toBeInTheDocument();
});

test("shows BannerGuider copy debug information when debug is appended after the current mission query", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/debug-location-banner")) {
      return jsonResponse({
        id: "debug-location-banner",
        title: "Debug Location Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <>
      <LocationDisplay />
      <Routes>
        <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
        <Route path="/bannerguider/:bannerId/debug" element={<BannerGuider />} />
      </Routes>
    </>,
    { route: "/bannerguider/debug-location-banner?currentMission=0/debug" }
  );

  expect(
    await screen.findByRole("button", {
      name: /copy bannerguider debug information/i,
    })
  ).toBeInTheDocument();

  await waitFor(() => {
    expect(screen.getByTestId("location-display")).toHaveTextContent(
      "/bannerguider/debug-location-banner/debug"
    );
  });
});

test("copies verbose BannerGuider location debug information", async () => {
  const user = userEvent.setup();
  const writeText = vi.fn().mockResolvedValue(undefined);
  const geoSuccessCallbacks = [];
  const geolocation = {
    getCurrentPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
    }),
  };

  Object.defineProperty(globalThis.navigator, "geolocation", {
    configurable: true,
    value: geolocation,
  });
  Object.defineProperty(globalThis.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText,
    },
  });

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/debug-location-banner")) {
      return jsonResponse({
        id: "debug-location-banner",
        title: "Debug Location Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
      <Route path="/bannerguider/:bannerId/debug" element={<BannerGuider />} />
    </Routes>,
    { route: "/bannerguider/debug-location-banner/debug" }
  );

  await screen.findByTestId("map-container");

  const overlay = document.querySelector('[data-map-overlay="mission-controls"]');
  expect(overlay).toBeTruthy();
  Object.defineProperty(overlay, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ left: 10, top: 10, right: 150, bottom: 110, width: 140, height: 100 }),
  });

  expect(geoSuccessCallbacks.length).toBeGreaterThanOrEqual(1);

  await act(async () => {
    geoSuccessCallbacks.at(-1)({
      coords: {
        latitude: 52.37,
        longitude: 4.89,
        accuracy: 10,
        heading: null,
        speed: 0,
      },
    });
  });

  await user.click(
    screen.getByRole("button", {
      name: /copy bannerguider debug information/i,
    })
  );

  await waitFor(() => {
    expect(writeText).toHaveBeenCalled();
  });

  const debugInfo = JSON.parse(writeText.mock.calls.at(-1)[0]);

  expect(debugInfo.bannerId).toBe("debug-location-banner");
  expect(debugInfo.currentMission).toBe(0);
  expect(debugInfo.missionCount).toBe(1);
  expect(["accepted", "map-viewport-change-recentered"]).toContain(
    debugInfo.locationSnapshot.status
  );
  expect(debugInfo.locationSnapshot).toEqual(
    expect.objectContaining({
      accuracy: 10,
      position: {
        lat: 52.37,
        lng: 4.89,
      },
      recenterAttempt: expect.objectContaining({
        targetPoint: {
          x: 255,
          y: 320,
        },
      }),
    })
  );
  expect(["location-update", "map-viewport-change"]).toContain(
    debugInfo.locationSnapshot.recenterAttempt.reason
  );
  expect(debugInfo.geometry.overlayRect).toEqual(
    expect.objectContaining({
      right: 150,
      width: 140,
    })
  );
  expect(debugInfo.geometry.horizontal).toEqual(
    expect.objectContaining({
      visibleCenterX: 180,
      overlayBandCenterX: 255,
      overlayOffsetWeight: 1,
      targetX: 255,
    })
  );
  expect(debugInfo.geometry.targetPoint).toEqual({
    x: 255,
    y: 320,
  });
  expect(debugInfo.projectedLocationPoint.x).toBe(255);
  expect(debugInfo.projectedLocationPoint.y).toBe(320);
});

test("reapplies BannerGuider location centering after mission bounds move the map on a small screen", async () => {
  const geolocation = {
    getCurrentPosition: vi.fn((success) => {
      success({
        coords: {
          latitude: 48.8471111,
          longitude: 2.3410934,
          accuracy: 31.933000564575195,
          altitude: 95.0999984741211,
          altitudeAccuracy: null,
          heading: null,
          speed: 0.06771203130483627,
        },
      });
    }),
  };
  const overlayRect = {
    left: 10,
    top: 10,
    right: 140.435,
    bottom: 138.286,
    width: 130.435,
    height: 128.286,
  };
  const getBoundingClientRectSpy = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(function getBoundingClientRect() {
      if (this.getAttribute?.("data-map-overlay") === "mission-controls") {
        return overlayRect;
      }

      return {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        width: 0,
        height: 0,
      };
    });
  const westPortal = {
    title: "Portal West",
    type: "portal",
    latitude: 48.84401687020189,
    longitude: 2.3288440704345708,
  };
  const eastPortal = {
    title: "Portal East",
    type: "portal",
    latitude: 48.85022996016346,
    longitude: 2.3436069488525395,
  };
  const lucoMissions = Object.fromEntries(
    Array.from({ length: 24 }, (_value, index) => [
      `mission-${index + 1}`,
      {
        id: `mission-${index + 1}`,
        steps: {
          0: {
            poi: index % 2 === 0 ? westPortal : eastPortal,
          },
        },
      },
    ])
  );

  Object.defineProperty(globalThis.navigator, "geolocation", {
    configurable: true,
    value: geolocation,
  });
  globalThis.__leafletMapContainerRect = {
    left: 0,
    top: 0,
    right: 344.381,
    bottom: 220.19,
    width: 344.381,
    height: 220.19,
  };

  const originalInnerWidth = window.innerWidth;
  const originalInnerHeight = window.innerHeight;

  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 344.381,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 220.19,
  });

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/luco-debug-case")) {
      return jsonResponse({
        id: "luco-debug-case",
        title: "LUCO Debug Case",
        missions: lucoMissions,
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  try {
    renderWithProviders(
      <Routes>
        <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
      </Routes>,
      { route: "/bannerguider/luco-debug-case?currentMission=7" }
    );

    await screen.findByTestId("map-container");

    const { useMap } = await import("react-leaflet");
    const map = useMap();

    await waitFor(() => {
      expect(map.fitBounds).toHaveBeenCalled();
      const point = map.latLngToContainerPoint({
        lat: 48.8471111,
        lng: 2.3410934,
      });

      expect(point.x).toBeGreaterThanOrEqual(242);
      expect(point.x).toBeLessThanOrEqual(243);
      expect(point.y).toBe(110);
    });
  } finally {
    getBoundingClientRectSpy.mockRestore();
    delete globalThis.__leafletMapContainerRect;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: originalInnerWidth,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: originalInnerHeight,
    });
  }
});


test("keeps the BannerGuider centered within the visible viewport when the map container is wider than the window", async () => {
  const geoSuccessCallbacks = [];
  const geolocation = {
    getCurrentPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
    }),
  };

  Object.defineProperty(globalThis.navigator, "geolocation", {
    configurable: true,
    value: geolocation,
  });

  const originalInnerWidth = window.innerWidth;
  const originalInnerHeight = window.innerHeight;

  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 220,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 520,
  });

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/split-screen-banner")) {
      return jsonResponse({
        id: "split-screen-banner",
        title: "Split Screen Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  try {
    renderWithProviders(
      <Routes>
        <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
      </Routes>,
      { route: "/bannerguider/split-screen-banner" }
    );

    await screen.findByTestId("map-container");

    const overlay = document.querySelector('[data-map-overlay="mission-controls"]');
    expect(overlay).toBeTruthy();
    Object.defineProperty(overlay, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 10, top: 10, right: 130, bottom: 92, width: 120, height: 82 }),
    });

    const { useMap } = await import("react-leaflet");
    const map = useMap();
    const container = map.getContainer();
    container.__setRect({
      left: 0,
      top: 0,
      right: 360,
      bottom: 520,
      width: 360,
      height: 520,
    });
    map.getSize.mockReturnValue({ x: 360, y: 520 });

    await act(async () => {
      geoSuccessCallbacks[0]({
        coords: {
          latitude: 52.37,
          longitude: 4.89,
          accuracy: 10,
          heading: null,
          speed: 0,
        },
      });
    });

    await act(async () => {
      geoSuccessCallbacks.at(-1)({
        coords: {
          latitude: 52.3702,
          longitude: 4.8902,
          accuracy: 8,
          heading: null,
          speed: 1,
        },
      });
    });

    const point = map.latLngToContainerPoint({
      lat: 52.37,
      lng: 4.89,
    });

    expect(point.x).toBe(175);
    expect(point.y).toBe(260);
  } finally {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: originalInnerWidth,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: originalInnerHeight,
    });
  }
});

test.skip("stops moving the map after the user manually zooms or pans", async () => {
  const geoSuccessCallbacks = [];
  const geolocation = {
    getCurrentPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
    }),
    watchPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
      return 1;
    }),
    clearWatch: vi.fn(),
  };

  Object.defineProperty(globalThis.navigator, "geolocation", {
    configurable: true,
    value: geolocation,
  });

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/manual-interaction-banner")) {
      return jsonResponse({
        id: "manual-interaction-banner",
        title: "Manual Interaction Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
    </Routes>,
    { route: "/bannerguider/manual-interaction-banner" }
  );

  await screen.findByTestId("map-container");

  const { useMap } = await import("react-leaflet");
  const map = useMap();
  const container = map.getContainer();
  map.getCenter.mockImplementation(() => ({ lat: 52.25, lng: 6.8 }));

  await act(async () => {
    geoSuccessCallbacks[0]({
      coords: {
        latitude: 52.37,
        longitude: 4.89,
        accuracy: 10,
        heading: null,
        speed: 0,
      },
    });
  });

  await act(async () => {
    container.__handlers.zoomend?.();
  });

  await new Promise((resolve) => setTimeout(resolve, 0));

  await act(async () => {
    geoSuccessCallbacks.at(-1)({
      coords: {
        latitude: 52.37018,
        longitude: 4.88995,
        accuracy: 8,
        heading: null,
        speed: 1,
      },
    });
  });

  expect(map.panTo).not.toHaveBeenCalled();
});

test.skip("repositions the BannerGuider center after resize and zoom so the user marker stays visible", async () => {
  const geoSuccessCallbacks = [];
  const geolocation = {
    getCurrentPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
    }),
    watchPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
      return 1;
    }),
    clearWatch: vi.fn(),
  };

  Object.defineProperty(globalThis.navigator, "geolocation", {
    configurable: true,
    value: geolocation,
  });

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/responsive-safe-area-banner")) {
      return jsonResponse({
        id: "responsive-safe-area-banner",
        title: "Responsive Safe Area Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
    </Routes>,
    { route: "/bannerguider/responsive-safe-area-banner" }
  );

  await screen.findByTestId("map-container");

  const overlay = document.querySelector('[data-map-overlay="mission-controls"]');
  expect(overlay).toBeTruthy();

  const { useMap } = await import("react-leaflet");
  const map = useMap();
  const container = map.getContainer();

  Object.defineProperty(overlay, "getBoundingClientRect", {
    value: () => ({ left: 10, top: 10, right: 150, bottom: 110, width: 140, height: 100 }),
    configurable: true,
  });

  await act(async () => {
    geoSuccessCallbacks[0]({
      coords: {
        latitude: 52.37,
        longitude: 4.89,
        accuracy: 10,
        heading: null,
        speed: 0,
      },
    });
  });

  container.__setRect({
    left: 0,
    top: 0,
    right: 280,
    bottom: 520,
    width: 280,
    height: 520,
  });
  map.getSize.mockReturnValue({ x: 280, y: 520 });
  Object.defineProperty(overlay, "getBoundingClientRect", {
    value: () => ({ left: 10, top: 10, right: 130, bottom: 100, width: 120, height: 90 }),
    configurable: true,
  });

  await act(async () => {
    container.__handlers.resize?.();
    container.__handlers.zoomend?.();
  });

  const resizedTarget = map.setView.mock.calls.at(-1)?.[0];
  const resizedPoint = map.latLngToContainerPoint(resizedTarget);

  expect(resizedPoint.x).toBeGreaterThan(130);
  expect(resizedPoint.x).toBeLessThan(280);
  expect(resizedPoint.y).toBeGreaterThan(100);
  expect(resizedPoint.y).toBeLessThan(520);
});

test.skip("keeps the BannerGuider user marker above the bottom reserved area on very short screens", async () => {
  const geoSuccessCallbacks = [];
  const geolocation = {
    getCurrentPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
    }),
    watchPosition: vi.fn((success) => {
      geoSuccessCallbacks.push(success);
      return 1;
    }),
    clearWatch: vi.fn(),
  };

  Object.defineProperty(globalThis.navigator, "geolocation", {
    configurable: true,
    value: geolocation,
  });

  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/short-safe-area-banner")) {
      return jsonResponse({
        id: "short-safe-area-banner",
        title: "Short Safe Area Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/bannerguider/:bannerId" element={<BannerGuider />} />
    </Routes>,
    { route: "/bannerguider/short-safe-area-banner" }
  );

  await screen.findByTestId("map-container");

  const overlay = document.querySelector('[data-map-overlay="mission-controls"]');
  expect(overlay).toBeTruthy();
  Object.defineProperty(overlay, "getBoundingClientRect", {
    value: () => ({ left: 10, top: 10, right: 130, bottom: 92, width: 120, height: 82 }),
    configurable: true,
  });

  const { useMap } = await import("react-leaflet");
  const map = useMap();
  const container = map.getContainer();
  container.__setRect({
    left: 0,
    top: 0,
    right: 320,
    bottom: 180,
    width: 320,
    height: 180,
  });
  map.getSize.mockReturnValue({ x: 320, y: 180 });

  await act(async () => {
    geoSuccessCallbacks[0]({
      coords: {
        latitude: 52.37,
        longitude: 4.89,
        accuracy: 10,
        heading: null,
        speed: 0,
      },
    });
  });

  await act(async () => {
    geoSuccessCallbacks.at(-1)({
      coords: {
        latitude: 52.3702,
        longitude: 4.8902,
        accuracy: 8,
        heading: null,
        speed: 1,
      },
    });
  });

  const target = map.panTo.mock.calls.at(-1)?.[0];
  const point = map.latLngToContainerPoint(target);

  expect(point.x).toBeGreaterThan(130);
  expect(point.x).toBeLessThan(320);
  expect(point.y).toBeLessThan(92);
  expect(point.y).toBeGreaterThan(40);
});

test("renders mission waypoint dots on the banner details overview map", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/overview-banner")) {
      return jsonResponse({
        id: "overview-banner",
        title: "Overview Banner",
        picture: "/images/detail.jpg",
        numberOfMissions: 2,
        lengthMeters: 2100,
        formattedAddress: "Amsterdam, NL",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
              1: {
                poi: {
                  title: "Portal Two",
                  type: "portal",
                  latitude: 52.371,
                  longitude: 4.891,
                },
              },
            },
          },
          "mission-2": {
            id: "mission-2",
            steps: {
              0: {
                poi: {
                  title: "Portal Three",
                  type: "portal",
                  latitude: 52.38,
                  longitude: 4.9,
                },
              },
              1: {
                poi: {
                  title: "Portal Four",
                  type: "portal",
                  latitude: 52.381,
                  longitude: 4.901,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/overview-banner" }
  );

  expect(await screen.findByText("Overview Banner")).toBeInTheDocument();
  // Whole route: numbered mission starts plus small waypoint dots for every mission.
  expect(screen.getByTestId("marker-52.37-4.89")).toBeInTheDocument();
  expect(screen.getByTestId("marker-52.38-4.9")).toBeInTheDocument();
  expect(screen.queryByTestId("marker-52.371-4.891")).not.toBeInTheDocument();
  expect(screen.getByTestId("dot-52.371-4.891")).toBeInTheDocument();
  expect(screen.getByTestId("dot-52.381-4.901")).toBeInTheDocument();

  await userEvent.click(screen.getByRole("tab", { name: /missions/i }));
  // The mission's place icon opens its start in the phone's maps app.
  expect(
    screen.getByRole("link", { name: /open the start of mission 1 in your maps app/i })
  ).toHaveAttribute("href", expect.stringMatching(/^geo:52\.37,4\.89\?q=/));
  await userEvent.click(screen.getAllByRole("button", { name: /mission 1:/i })[0]);

  expect(screen.getByTestId("marker-52.371-4.891")).toBeInTheDocument();
  // The last portal of the last mission keeps its finish flag marker.
  expect(screen.getByTestId("marker-52.381-4.901")).toBeInTheDocument();
  expect(screen.queryByTestId("dot-52.381-4.901")).not.toBeInTheDocument();
  expect(
    screen
      .getAllByRole("link", { name: "Open in maps app" })
      .map((link) => link.getAttribute("href"))
  ).toContainEqual(expect.stringMatching(/^geo:52\.371,4\.891\?q=52\.371,4\.891\(/));
});

test("shows bannergress list action buttons on the banner overview page", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/overview-actions-banner")) {
      return jsonResponse({
        id: "overview-actions-banner",
        title: "Overview Actions Banner",
        picture: "/images/detail.jpg",
        numberOfMissions: 2,
        lengthMeters: 2100,
        formattedAddress: "Amsterdam, NL",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/overview-actions-banner" }
  );

  expect(await screen.findByText("Overview Actions Banner")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /to do/i })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /done/i })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /hide/i })).toBeInTheDocument();
});


function renderListStatusBanner(bannerId, listType, { signedIn }) {
  if (signedIn) {
    window.localStorage.setItem(
      BANNERGRESS_AUTH_STORAGE_KEY,
      JSON.stringify({ accessToken: "test-access-token", refreshToken: "test-refresh-token", accessExpiresAt: Date.now() + 300000, refreshExpiresAt: Date.now() + 1800000, updatedAt: Date.now() })
    );
  }
  bannergressSync.saveBannergressSyncData({ bannerLists: { [bannerId]: "todo" } });
  global.fetch.mockImplementation((url, options) => {
    if (url.endsWith(`/bnrs/${bannerId}`)) {
      const withToken = Boolean(new Headers(options?.headers ?? {}).get("Authorization"));
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            id: bannerId,
            title: "List Status Banner",
            picture: "/images/detail.jpg",
            numberOfMissions: 1,
            lengthMeters: 500,
            missions: {},
            // Bannergress only sends listType to signed-in requests.
            ...(withToken && listType ? { listType } : {}),
          }),
      });
    }
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null) });
  });

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: `/banner/${bannerId}` }
  );
}

test("banner page shows the list status from a signed-in answer and saves it", async () => {
  renderListStatusBanner("status-done-banner", "done", { signedIn: true });

  expect(await screen.findByText("List Status Banner")).toBeInTheDocument();
  await waitFor(() => {
    expect(screen.getByRole("button", { name: /done/i })).toHaveAttribute("aria-pressed", "true");
  });
  expect(screen.getByRole("button", { name: /to do/i })).toHaveAttribute("aria-pressed", "false");
  expect(JSON.parse(window.localStorage.getItem(BANNERGRESS_SYNC_STORAGE_KEY)).bannerLists).toEqual({
    "status-done-banner": "done",
  });
});

test("banner page keeps the saved list status when signed out", async () => {
  renderListStatusBanner("status-signed-out-banner", "done", { signedIn: false });

  expect(await screen.findByText("List Status Banner")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /to do/i })).toHaveAttribute("aria-pressed", "true");
  expect(JSON.parse(window.localStorage.getItem(BANNERGRESS_SYNC_STORAGE_KEY)).bannerLists).toEqual({
    "status-signed-out-banner": "todo",
  });
});


test("shows unique mission authors on the banner details page when the api returns them", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/authored-banner")) {
      return jsonResponse({
        id: "authored-banner",
        title: "Authored Banner",
        picture: "/images/detail.jpg",
        numberOfMissions: 3,
        lengthMeters: 1800,
        formattedAddress: "Oulu, Finland",
        missions: {
          "mission-1": {
            id: "mission-1",
            author: {
              name: "Indicatrix",
              faction: "resistance",
            },
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 65.01,
                  longitude: 25.47,
                },
              },
            },
          },
          "mission-2": {
            id: "mission-2",
            author: {
              name: "Indicatrix",
              faction: "resistance",
            },
            steps: {
              0: {
                poi: {
                  title: "Portal Two",
                  type: "portal",
                  latitude: 65.011,
                  longitude: 25.471,
                },
              },
            },
          },
          "mission-3": {
            id: "mission-3",
            author: {
              name: "SecondAgent",
              faction: "enlightened",
            },
            steps: {
              0: {
                poi: {
                  title: "Portal Three",
                  type: "portal",
                  latitude: 65.012,
                  longitude: 25.472,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/authored-banner" }
  );

  expect(await screen.findByText("Authored Banner")).toBeInTheDocument();
  // A plain "by X and Y" byline, not chips.
  expect(screen.getByText(/^by\s*$/)).toBeInTheDocument();
  expect(document.querySelector(".chip.faction-resistance")).toBeNull();
  expect(screen.getByRole("link", { name: "Indicatrix" })).toHaveAttribute(
    "href",
    "/agent/Indicatrix"
  );
  expect(screen.getByRole("link", { name: "SecondAgent" })).toHaveAttribute(
    "href",
    "/agent/SecondAgent"
  );
});

test("renders the guider with waypoint dots before a mission is selected", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/guide-banner")) {
      return jsonResponse({
        id: "guide-banner",
        title: "Guide Banner",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
              1: {
                poi: {
                  title: "Portal Two",
                  type: "portal",
                  latitude: 52.371,
                  longitude: 4.891,
                },
              },
            },
          },
          "mission-2": {
            id: "mission-2",
            steps: {
              0: {
                poi: {
                  title: "Portal Three",
                  type: "portal",
                  latitude: 52.38,
                  longitude: 4.9,
                },
              },
              1: {
                poi: {
                  title: "Portal Four",
                  type: "portal",
                  latitude: 52.381,
                  longitude: 4.901,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route
        path="/bannerguiderwithoutlocation/:bannerId"
        element={<BannerGuiderWithoutLocation />}
      />
    </Routes>,
    { route: "/bannerguiderwithoutlocation/guide-banner" }
  );

  await waitFor(() =>
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining("/bnrs/guide-banner"),
      expect.objectContaining({
        headers: expect.any(Headers),
      })
    )
  );
  expect(screen.getByTestId("marker-52.37-4.89")).toBeInTheDocument();
  expect(screen.getByTestId("marker-52.38-4.9")).toBeInTheDocument();
  expect(screen.getByTestId("marker-52.371-4.891")).toBeInTheDocument();
  expect(screen.getByTestId("marker-52.381-4.901")).toBeInTheDocument();
  expect(screen.getAllByText("Navigate to portal").length).toBeGreaterThan(0);
});

test("shows a retryable error when banner details fail to load", async () => {
  const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  global.fetch.mockRejectedValue(new Error("network down"));

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/broken-banner" }
  );

  // After one automatic retry (1 s).
  expect(
    await screen.findByText(
      "Bannergress, where the banner data comes from, isn’t responding right now. Try again in a minute.",
      {},
      { timeout: 3000 }
    )
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  consoleErrorSpy.mockRestore();
});

test("Bannergress trouble (5xx) says so and offers Retry, which loads the banner", async () => {
  const user = userEvent.setup();
  let bannergressUp = false;
  global.fetch.mockImplementation(async (url) =>
    String(url).includes("/bnrs/flaky-banner")
      ? bannergressUp
        ? { ok: true, status: 200, json: async () => ({ id: "flaky-banner", title: "Back Again", missions: {} }) }
        : { ok: false, status: 503, json: async () => ({}) }
      : { ok: true, status: 200, json: async () => ({}) }
  );

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/flaky-banner" }
  );

  // A 503 is retried once automatically (1 s) before the page says so.
  expect(
    await screen.findByText(/isn’t responding right now/, {}, { timeout: 3000 })
  ).toBeInTheDocument();
  expect(
    global.fetch.mock.calls.filter(([url]) => String(url).includes("/bnrs/flaky-banner"))
  ).toHaveLength(2);
  expect(screen.queryByText(/doesn’t exist/)).toBeNull();
  bannergressUp = true;
  await user.click(screen.getByRole("button", { name: /retry/i }));
  expect(await screen.findByRole("heading", { name: "Back Again", level: 1 })).toBeInTheDocument();
});

test("a banner Bannergress doesn't know (404) says it doesn't exist, with Search and Map instead of Retry", async () => {
  global.fetch.mockImplementation(async (url) =>
    String(url).includes("/bnrs/")
      ? { ok: false, status: 404, json: async () => { throw new SyntaxError("Unexpected end of JSON input"); } }
      : { ok: true, status: 200, json: async () => ({}) }
  );

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/this-does-not-exist" }
  );

  expect(await screen.findByText("This banner doesn’t exist (any more) on Bannergress.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Banner not found", level: 1 })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Search" })).toHaveAttribute("href", "/search");
  expect(screen.getByRole("link", { name: "Map" })).toHaveAttribute("href", "/map");
  expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  await waitFor(() => expect(document.title).toMatch(/^Banner not found/));
});

test("discovery map filters banners and lists those in view, with the route of the selected one", async () => {
  const mapBanner = (id, title, extra) => ({
    id,
    title,
    picture: `/images/${id}.jpg`,
    formattedAddress: "Enschede, NL",
    numberOfDisabledMissions: 0,
    startLatitude: "52.22",
    startLongitude: "6.89",
    ...extra,
  });

  global.fetch.mockImplementation((url) => {
    if (url.includes("/bnrs?orderBy=proximityStartPoint")) {
      return jsonResponse([
        mapBanner("map-short", "Short Map Banner", { numberOfMissions: 30, lengthMeters: 1800 }),
        mapBanner("map-long", "Long Map Banner", {
          numberOfMissions: 12,
          lengthMeters: 14000,
          startLatitude: "52.25",
        }),
      ]);
    }

    if (url.includes("/bnrs/map-short")) {
      return jsonResponse({
        id: "map-short",
        title: "Short Map Banner",
        missions: {
          0: {
            steps: {
              0: { poi: { type: "portal", title: "Start", latitude: 52.22, longitude: 6.89 } },
              1: { poi: { type: "portal", title: "End", latitude: 52.221, longitude: 6.891 } },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="*" element={<Home />} />
    </Routes>,
    { route: "/map" }
  );

  const row = await screen.findByRole("region", { name: "Banners in view" });
  expect(await within(row).findByText("Short Map Banner")).toBeInTheDocument();
  expect(within(row).getByText("Long Map Banner")).toBeInTheDocument();
  expect(within(row).getByText("2 banners here")).toBeInTheDocument();
  expect(screen.queryByText(/in view/)).not.toBeInTheDocument();
  // Signed out, the default "Hide Done" doesn't count: no filter badge.
  expect(screen.getAllByRole("button", { name: /^filters$/i })).toHaveLength(1);
  expect(screen.queryByRole("radiogroup", { name: /map prototype/i })).not.toBeInTheDocument();

  expect(screen.queryByRole("button", { name: /any length/i })).not.toBeInTheDocument();
  // No top filter chips any more: the filter button bottom right opens the sheet.
  expect(screen.queryByRole("button", { name: /any missions/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^filters$/i }));
  const sheet = screen.getByRole("dialog", { name: /map filters/i });
  expect(within(sheet).queryByText("Walking time")).not.toBeInTheDocument();
  expect(within(sheet).getAllByRole("radio").map((radio) => radio.textContent)).toEqual(
    expect.arrayContaining(["6+", "12+", "18+", "24+", "30+"])
  );
  // The row makes way for the filter sheet.
  expect(screen.queryByRole("region", { name: "Banners in view" })).not.toBeInTheDocument();
  fireEvent.click(within(sheet).getByRole("radio", { name: "30+" }));
  fireEvent.click(within(sheet).getByRole("button", { name: /show 1 banner$/i }));

  const filteredRow = screen.getByRole("region", { name: "Banners in view" });
  expect(within(filteredRow).getByText("1 banner here")).toBeInTheDocument();
  expect(screen.queryByText("Long Map Banner")).not.toBeInTheDocument();

  // Nothing is selected until a card or dot is tapped.
  expect(within(filteredRow).queryByRole("button", { pressed: true })).not.toBeInTheDocument();
  expect(screen.queryByText("Finish · End")).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByTestId("marker-52.22-6.89")[0]);

  const card = within(filteredRow).getByRole("button", { pressed: true });
  expect(within(card).getByText("Short Map Banner")).toBeInTheDocument();
  expect(within(card).getByText(/30 missions/)).toBeInTheDocument();
  expect(within(filteredRow).getByRole("link", { name: "Details for Short Map Banner" })).toHaveAttribute(
    "href",
    "/banner/map-short"
  );
  await waitFor(
    () => {
      expect(screen.getByText("Finish · End")).toBeInTheDocument();
    },
    { timeout: 2500 }
  );
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining("/bnrs/map-short"),
    expect.anything()
  );

  fireEvent.click(within(filteredRow).getByRole("button", { name: /fold the list/i }));
  expect(screen.queryByRole("region", { name: "Banners in view" })).not.toBeInTheDocument();
  expect(screen.queryByText("Finish · End")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /show the list/i })).toHaveTextContent("1 banner");
});

test("updates banner metadata tags when banner details load", async () => {
  global.fetch.mockImplementation((url) => {
    if (url.endsWith("/bnrs/meta-banner")) {
      return jsonResponse({
        id: "meta-banner",
        title: "Meta Banner",
        picture: "/images/meta.jpg",
        numberOfMissions: 6,
        lengthMeters: 2100,
        formattedAddress: "Amsterdam, NL",
        missions: {
          "mission-1": {
            id: "mission-1",
            steps: {
              0: {
                poi: {
                  title: "Portal One",
                  type: "portal",
                  latitude: 52.37,
                  longitude: 4.89,
                },
              },
            },
          },
        },
      });
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/meta-banner" }
  );

  expect(await screen.findByText("Meta Banner")).toBeInTheDocument();

  await waitFor(() => {
    expect(document.title).toBe("Meta Banner | OpenBanners");
    expect(
      document.head.querySelector('meta[property="og:title"]')
    ).toHaveAttribute("content", "Meta Banner");
    expect(
      document.head.querySelector('meta[property="og:description"]')
    ).toHaveAttribute("content", "6 Missions, 2.1 km, Amsterdam, NL");
    expect(
      document.head.querySelector('meta[property="og:image"]')
    ).toHaveAttribute("content", "https://api.bannergress.com/images/meta.jpg");
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "http://localhost:3000/banner/meta-banner"
    );
  });
});

function designTestBanner(id) {
  return {
    id,
    title: "Design Banner",
    type: "sequential",
    picture: "/images/detail.jpg",
    numberOfMissions: 2,
    lengthMeters: 2100,
    formattedAddress: "Amsterdam, NL",
    description: "A banner used for design switcher testing.",
    startLatitude: 52.37,
    startLongitude: 4.89,
    missions: {
      "mission-1": {
        id: "mission-1",
        author: { name: "Indicatrix", faction: "resistance" },
        steps: { 0: { poi: { title: "Portal One", type: "portal", latitude: 52.37, longitude: 4.89 } } },
      },
      "mission-2": {
        id: "mission-2",
        author: { name: "Indicatrix", faction: "resistance" },
        steps: { 0: { poi: { title: "Portal Two", type: "portal", latitude: 52.38, longitude: 4.9 } } },
      },
    },
  };
}

function mockDesignBanner(id) {
  global.fetch.mockImplementation((url) => {
    if (url.endsWith(`/bnrs/${id}`)) {
      return jsonResponse(designTestBanner(id));
    }

    throw new Error(`Unhandled fetch: ${url}`);
  });
}

function SearchDisplay() {
  const location = useLocation();

  return <div data-testid="search-display">{location.search}</div>;
}

test("banner page shows the compact layout without a design switcher", async () => {
  mockDesignBanner("design-default");

  renderWithProviders(
    <Routes>
      <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
    </Routes>,
    { route: "/banner/design-default" }
  );

  expect(await screen.findByText("Design Banner")).toBeInTheDocument();
  expect(document.querySelector(".bpa")).not.toBeNull();
  expect(screen.queryByRole("group", { name: "Page design" })).not.toBeInTheDocument();
  // Order is a key number now, not a chip.
  const numbers = screen.getByRole("list", { name: "Key numbers" });
  expect(numbers).toHaveTextContent("Order");
  expect(numbers).toHaveTextContent("In sequence");
  // (chips now only list the actions per type, below the key numbers)
  expect(document.querySelector(".bp-hero .chip, .stats .chip")).toBeNull();
  expect(numbers).toHaveTextContent("Unique portals");
  expect(screen.getByRole("region", { name: "Banner details list" })).toHaveTextContent("Waypoints");
  // About comes before the start actions.
  const about = screen.getByText("A banner used for design switcher testing.");
  const start = screen.getByRole("button", { name: "Navigate to Start Point" });
  expect(about.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test.each(["a"])(
  "banner page (%s) opens BannerGuider without location and has no tutorial",
  async (design) => {
    const user = userEvent.setup();
    // BannerGuider is only in the start row on iPhone/iPad (not Android or desktop).
    const userAgent = vi
      .spyOn(window.navigator, "userAgent", "get")
      .mockReturnValue(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
      );
    onTestFinished(() => userAgent.mockRestore());
    mockDesignBanner(`guider-${design}`);

    renderWithProviders(
      <>
        <LocationDisplay />
        <Routes>
          <Route path="/banner/:bannerId" element={<BannerDetailsPage />} />
          <Route path="/bannerguiderwithoutlocation/:bannerId" element={<div>Guider target</div>} />
        </Routes>
      </>,
      { route: `/banner/guider-${design}` }
    );

    expect(await screen.findByText("Design Banner")).toBeInTheDocument();
    expect(screen.queryByText(/tutorial/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /without location/i })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /bannerguider/i })).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: /^open bannerguider/i }));

    expect(screen.getByTestId("location-display")).toHaveTextContent(
      `/bannerguiderwithoutlocation/guider-${design}`
    );
  }
);
