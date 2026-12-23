import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { MyLocation, NearMe } from "@mui/icons-material";
import BannerWall, { BannerRows, useInfiniteScroll } from "./BannerWall";
import { useRememberEntry, useRestoredEntry } from "../scrollRestoration";
import AboutNotice from "./AboutNotice";
import BannerFilterButton from "./BannerFilterButton";
import ViewModeToggle, { useBannerViewMode } from "./ViewModeToggle";
import {
  fetchBannergress,
  forgetTemporarilyVisibleHiddenBanners,
  useBannergressSync,
} from "../bannergressSync";
import {
  DEFAULT_BANNER_FILTERS,
  applyBannerFilters,
  bannerMatchesKilometerFilter,
  getMissionCountBounds,
} from "../bannerFilters";
import { getBrowseStateScope, resetBrowseState } from "../browseState";
import { getPlaceName, readCachedCity, resolveCityAt } from "../cityPlace";
import { t } from "../i18n";
import {
  forgetNearbyLocationUse,
  getNearbyPosition,
  hasUsedNearbyLocation,
  loadCachedNearbyLocation,
  queryNearbyLocationPermission,
  saveCachedNearbyLocation,
  supportsNearbyLocation,
} from "../nearbyLocation";

const NEARBY_PAGE_SIZE = 24;

const CACHED_LOCATION_OPTIONS = {
  enableHighAccuracy: false,
  maximumAge: Infinity,
  timeout: 1000,
};
const FRESH_LOCATION_OPTIONS = {
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 4000,
};

// Small GPS jitter keeps the loaded list.
function isSameSpot(a, b) {
  return Boolean(
    a &&
      b &&
      Math.abs(a.latitude - b.latitude) < 0.0005 &&
      Math.abs(a.longitude - b.longitude) < 0.0005
  );
}

export default function BannersNearMe({
  bannerFilters = DEFAULT_BANNER_FILTERS,
  onBannerFiltersChange,
}) {
  // Back to this page brings the loaded pages for the same spot (no refetch).
  const { entryKey, restored } = useRestoredEntry("near");
  const restoredRef = useRef(restored);
  const [location, setLocation] = useState(null);
  const [bannerData, setBannerData] = useState(restored?.bannerData ?? []);
  // Coming back here drops banners that were only kept visible right after "Hide".
  useState(forgetTemporarilyVisibleHiddenBanners);
  const syncState = useBannergressSync();
  const [viewMode, setViewMode] = useBannerViewMode();
  const visibleBanners = useMemo(() => {
    const { minimumMissions, maximumMissions } = getMissionCountBounds(bannerFilters);

    return applyBannerFilters(bannerData, syncState, bannerFilters).filter((banner) => {
      if (!bannerMatchesKilometerFilter(banner, bannerFilters)) {
        return false;
      }

      const missions = Number(banner?.numberOfMissions);

      if (!Number.isFinite(missions)) {
        return true;
      }

      return (
        (minimumMissions === null || missions >= minimumMissions) &&
        (maximumMissions === null || missions <= maximumMissions)
      );
    });
  }, [bannerData, bannerFilters, syncState]);
  const showOffline = Boolean(bannerFilters?.showOfflineBanners);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(restored?.hasMore ?? true);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState("");
  const [permissionState, setPermissionState] = useState("checking");
  const [city, setCity] = useState(() => {
    const cached = readCachedCity();
    return cached?.picked ? cached.place : null;
  });
  const sentinelRef = useRef(null);
  const requestInFlightRef = useRef(false);

  const positionRequestRef = useRef(null);
  const hasRequestedPositionRef = useRef(false);

  const requestCurrentPosition = useCallback(({ silent = false, tryBrowserCache = false } = {}) => {
    const request = {};
    positionRequestRef.current = request;
    hasRequestedPositionRef.current = true;
    setError("");
    setLocating(!silent);

    const accept = (nextLocation) => {
      saveCachedNearbyLocation(nextLocation);
      setLocation((currentLocation) =>
        isSameSpot(currentLocation, nextLocation) ? currentLocation : nextLocation
      );
      setLocating(false);
    };

    // Only try two fixes when the browser has already confirmed permission.
    // The quick browser-cached fix must not overwrite a fresh fix if it arrives later.
    let usedBrowserCache = false;
    if (tryBrowserCache) {
      getNearbyPosition(CACHED_LOCATION_OPTIONS).then((nextLocation) => {
        if (positionRequestRef.current === request) {
          usedBrowserCache = true;
          accept(nextLocation);
        }
      }).catch(() => {});
    }

    getNearbyPosition(FRESH_LOCATION_OPTIONS).then((nextLocation) => {
      if (positionRequestRef.current === request) {
        positionRequestRef.current = null;
        accept(nextLocation);
      }
    }).catch((positionError) => {
      if (positionRequestRef.current !== request) {
        return;
      }

      positionRequestRef.current = null;
      setLocating(false);
      if (positionError?.code === 1) { // GeolocationPositionError.PERMISSION_DENIED
        forgetNearbyLocationUse();
        setPermissionState("denied");
        setLocation(null);
      } else if (!silent && !usedBrowserCache) {
        setError(t("Couldn't determine your location. Please check your browser location settings and try again."));
      }
    });
  }, []);

  useEffect(() => {
    if (!supportsNearbyLocation()) {
      setPermissionState("unsupported");
      setError(t("This browser does not support geolocation."));
      return;
    }

    let ignore = false;
    let result;
    let previousState;
    const handlePermission = () => {
      if (ignore) {
        return;
      }

      const status = result?.state === "granted" || result?.state === "denied" ? result.state : "prompt";
      if (status === previousState) {
        return;
      }

      const firstCheck = previousState === undefined;
      previousState = status;
      setPermissionState(status);
      if (status === "denied") {
        forgetNearbyLocationUse();
        positionRequestRef.current = null;
        hasRequestedPositionRef.current = false;
        setLocation(null);
        setError("");
        setLocating(false);
        setLoading(false);
        return;
      }

      const cachedLocation = loadCachedNearbyLocation();
      const usedLocation = firstCheck && hasUsedNearbyLocation(cachedLocation);
      if (status === "granted" || usedLocation) {
        // Back keeps the exact position object and the loaded list for that history entry.
        const initialLocation = (firstCheck && restored?.location) || cachedLocation;
        if (initialLocation) {
          setLocation((currentLocation) => currentLocation ?? initialLocation);
        }
        if (!hasRequestedPositionRef.current) {
          requestCurrentPosition({
            silent: Boolean(initialLocation),
            tryBrowserCache: status === "granted" && !initialLocation,
          });
        }
      }
    };

    queryNearbyLocationPermission().then((permission) => {
      if (!ignore) {
        result = permission;
        handlePermission();
        if (result) {
          result.onchange = handlePermission;
        }
      }
    });

    return () => {
      ignore = true;
      positionRequestRef.current = null;
      hasRequestedPositionRef.current = false;
      if (result) {
        result.onchange = null;
      }
    };
  }, [requestCurrentPosition, restored]);

  const loadPage = useCallback(
    async (offset, { signal } = {}) => {
      const apiUrl = `https://api.bannergress.com/bnrs?orderBy=proximityStartPoint&orderDirection=ASC${
        showOffline ? "" : "&online=true"
      }&proximityLatitude=${location.latitude}&proximityLongitude=${location.longitude}&limit=${NEARBY_PAGE_SIZE}&offset=${offset}`;
      const response = await fetchBannergress(apiUrl, { signal });
      return response.json();
    },
    [location, showOffline]
  );

  useEffect(() => {
    if (!location) {
      return undefined;
    }

    const restoredList = restoredRef.current;
    restoredRef.current = null;

    if (
      restoredList &&
      restoredList.location === location &&
      restoredList.showOffline === showOffline
    ) {
      return undefined;
    }

    let ignore = false;
    requestInFlightRef.current = true;
    setLoading(true);
    setError("");
    setHasMore(true);

    loadPage(0)
      .then((data) => {
        if (ignore) {
          return;
        }

        if (Array.isArray(data)) {
          setBannerData(data);
          setHasMore(data.length === NEARBY_PAGE_SIZE);

          if (!readCachedCity()?.picked) {
            resolveCityAt(location, data)
              .then((resolvedCity) => {
                if (!ignore) {
                  setCity(resolvedCity);
                }
              })
              .catch(() => {});
          }
        } else {
          setBannerData([]);
          setHasMore(false);
          setError(t("Nearby banners returned an unexpected response."));
        }
      })
      .catch((fetchError) => {
        console.error("Error fetching banner data:", fetchError);

        if (!ignore) {
          setBannerData([]);
          setHasMore(false);
          setError(t("Couldn't load nearby banners. Please try again."));
        }
      })
      .finally(() => {
        requestInFlightRef.current = false;

        if (!ignore) {
          setLoading(false);
        }
      });

    return () => {
      ignore = true;
    };
  }, [location, loadPage]);

  const handleLoadMore = useCallback(() => {
    if (!location || !hasMore || loading || requestInFlightRef.current) {
      return;
    }

    requestInFlightRef.current = true;
    setLoadingMore(true);

    loadPage(bannerData.length)
      .then((data) => {
        if (Array.isArray(data)) {
          setBannerData((currentBanners) => {
            const seen = new Set(currentBanners.map((banner) => banner.id));
            return [...currentBanners, ...data.filter((banner) => !seen.has(banner.id))];
          });
          setHasMore(data.length === NEARBY_PAGE_SIZE);
        } else {
          setHasMore(false);
        }
      })
      .catch((fetchError) => {
        console.error("Error fetching more banners:", fetchError);
        setHasMore(false);
      })
      .finally(() => {
        requestInFlightRef.current = false;
        setLoadingMore(false);
      });
  }, [bannerData.length, hasMore, loadPage, loading, location]);

  useRememberEntry(
    entryKey,
    "near",
    location && !loading && !error
      ? { location, bannerData, hasMore, showOffline }
      : null
  );

  useInfiniteScroll(sentinelRef, {
    enabled: Boolean(location) && hasMore && !loading && !loadingMore,
    onLoadMore: handleLoadMore,
    itemCount: bannerData.length,
  });

  const handleRetry = async () => {
    if (!supportsNearbyLocation()) {
      return;
    }

    // A user may have changed site/browser settings before clicking Retry.
    if (permissionState === "denied") {
      if ((await queryNearbyLocationPermission())?.state === "denied") {
        return;
      }
      setPermissionState("prompt");
    }
    if (!positionRequestRef.current) {
      requestCurrentPosition();
    }
  };

  const cityName = getPlaceName(city);
  // One sentence with a link in the middle, split at the link.
  const [blockedBeforeLink, blockedAfterLink] = t(
    "Location access is blocked. Allow it in your browser to use nearby banners, or pick a place under {link}."
  ).split("{link}");

  return (
    <div className="ob-page">
      <header className="ob-sec-head" style={{ alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <nav className="crumbs scope" aria-label={t("Scope")}>
            <span className="scope-near on" aria-current="page">
              <NearMe fontSize="inherit" />
              {t("Near you")}
            </span>
            <span aria-hidden="true">·</span>
            <Link to="/browse/" onClick={() => resetBrowseState(getBrowseStateScope())}>
              {t("All countries")}
            </Link>
            {city?.id ? (
              <>
                <span aria-hidden="true">·</span>
                <Link
                  to={`/browse/${encodeURIComponent(city.id)}`}
                  onClick={() => resetBrowseState(getBrowseStateScope({ placeId: city.id }))}
                >
                  {cityName}
                </Link>
              </>
            ) : null}
          </nav>
          <h1 className="ob-h1">{t("Near you")}</h1>
          <p className="small muted">{t("Closest start point first.")}</p>
        </div>
      </header>

      <section aria-label={t("Banners near you")} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div className="toolbar">
          <BannerFilterButton
            filters={bannerFilters}
            onChange={onBannerFiltersChange}
            showMinimumMissionsFilter
            showKilometerFilter
          />
          <span className="grow" />
          <ViewModeToggle viewMode={viewMode} onChange={setViewMode} />
        </div>

        {!location && permissionState === "prompt" && !locating && !error ? (
          <div className="loc-card">
            <span className="loc-ic">
              <NearMe />
            </span>
            <div className="grow">
              <b>{t("See what’s around you")}</b>
              <span className="small">
                {t(
                  "Enable location access to load nearby banners. Your location stays in this browser, only the search itself is sent."
                )}
              </span>
              <div className="acts">
                <button type="button" className="btn filled sl" onClick={() => requestCurrentPosition()}>
                  <MyLocation fontSize="small" />
                  {t("Grant location access")}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {permissionState === "denied" ? (
          <div className="ob-alert warn" role="alert">
            <div className="grow">
              {blockedBeforeLink}
              <Link to="/browse/">{t("All countries")}</Link>
              {blockedAfterLink}
            </div>
            <button type="button" className="btn text sl" onClick={handleRetry}>
              {t("Retry")}
            </button>
          </div>
        ) : null}

        {error ? (
          <div className="ob-alert bad" role="alert">
            <div className="grow">{error}</div>
            <button type="button" className="btn text sl" onClick={handleRetry}>
              {t("Retry")}
            </button>
          </div>
        ) : null}

        {(loading || locating) ? (
          viewMode === "compact" ? (
            <BannerRows banners={[]} loadingMore label={t("Loading banners")} />
          ) : (
            <BannerWall banners={[]} skeletonCount={8} label={t("Loading banners")} />
          )
        ) : null}

        {!loading && !locating && !error && location && visibleBanners.length === 0 && (!hasMore || bannerData.length === 0) ? (
          <div className="ob-alert">{t("No nearby banners match.")}</div>
        ) : null}

        {location && !loading && !locating && (visibleBanners.length > 0 || loadingMore) ? (
          viewMode === "compact" ? (
            <BannerRows
              banners={visibleBanners}
              here={location}
              loadingMore={loadingMore}
              label={t("Banners near you")}
            />
          ) : (
            <BannerWall
              banners={visibleBanners}
              here={location}
              loadingMore={loadingMore}
              label={t("Banners near you")}
            />
          )
        ) : null}
        {!loading && bannerData.length > 0 && hasMore ? (
          <div ref={sentinelRef} style={{ height: 1 }} />
        ) : null}
      </section>

      <AboutNotice />
    </div>
  );
}
