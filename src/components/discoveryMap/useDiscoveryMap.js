import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBannergressSync } from "../../bannergressSync";
import { getVisibleAreaFromBounds, useDiscoveryMapBanners } from "../../discoveryMapData";
import {
  formatMapBbox,
  parseMapBbox,
  readDiscoveryMapState,
  saveDiscoveryMapViewport,
} from "../../discoveryMapState";
import { withStatus } from "./mapStatus";
import { getWorldView } from "../../mapDefaults";

const LOAD_FILTERS = Object.freeze({ showOfflineBanners: false, showHiddenBanners: false });

// The address bar follows the map (shareable). History state stays as it is,
// so the router's entry (and Back) doesn't change.
function keepMapUrlInStep(mapInstance) {
  if (typeof window === "undefined" || window.location.pathname !== "/map") {
    return;
  }
  const bounds = mapInstance.getBounds?.();
  if (!bounds?.getWest) {
    return;
  }
  const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));
  const west = clamp(bounds.getWest(), 180);
  const east = clamp(bounds.getEast(), 180);
  const south = clamp(bounds.getSouth(), 90);
  const north = clamp(bounds.getNorth(), 90);
  if (!(west < east) || !(south < north)) {
    return;
  }
  const next = `/map?bbox=${formatMapBbox({ west, south, east, north })}`;
  if (`${window.location.pathname}${window.location.search}` !== next) {
    window.history.replaceState(window.history.state, "", `${next}${window.location.hash}`);
  }
}

// Discovery-map state: viewport (remembered across visits), user
// location, and the Bannergress banners for the searched area with their list status.
// Banners reload (debounced) for every new view.
export default function useDiscoveryMap() {
  const [initialState] = useState(readDiscoveryMapState);
  // /map?bbox=… (a place's Map button, a shared link) wins over the last view.
  const [linkedBbox] = useState(() =>
    typeof window === "undefined" ? null : parseMapBbox(window.location.search)
  );
  const pendingBboxRef = useRef(linkedBbox);
  const restoredViewport = linkedBbox
    ? {
        center: {
          latitude: (linkedBbox.south + linkedBbox.north) / 2,
          longitude: (linkedBbox.west + linkedBbox.east) / 2,
        },
        zoom: initialState.viewport?.zoom ?? 12,
      }
    : initialState.viewport;
  // No saved view: the world around the visitor's time zone (until the
  // location, if already allowed, moves the map there). Banners load only
  // once zoomed in far enough (see MIN_LOAD_TILE_LEVEL in discoveryMapData).
  const [defaultView] = useState(() => (restoredViewport ? null : getWorldView()));
  const [map, setMap] = useState(null);
  const [liveArea, setLiveArea] = useState(null);
  const [searchArea, setSearchArea] = useState(null);
  const [zoom, setZoom] = useState(restoredViewport?.zoom ?? defaultView.zoom);
  const [userLocation, setUserLocation] = useState(null);
  const [locating, setLocating] = useState(false);
  // Set when "Go to my area" couldn't get a location (denied, unavailable).
  const [locationFailed, setLocationFailed] = useState(false);
  const syncState = useBannergressSync();
  const centeredRef = useRef(Boolean(restoredViewport));
  const { banners: loadedBanners, loading, error, tooFarOut } = useDiscoveryMapBanners(
    searchArea,
    userLocation,
    LOAD_FILTERS
  );
  const banners = useMemo(() => withStatus(loadedBanners, syncState), [loadedBanners, syncState]);

  const handleViewportChange = useCallback(
    (mapInstance) => {
      if (!mapInstance) {
        return;
      }

      setMap(mapInstance);

      if (pendingBboxRef.current && typeof mapInstance.fitBounds === "function") {
        // A map without its final size yet would fit the box at the lowest
        // zoom (the whole world): wait until it has one.
        const size = mapInstance.getSize?.();
        if (size && (!(size.x > 0) || !(size.y > 0))) {
          window.setTimeout(() => handleViewportChangeRef.current?.(mapInstance), 100);
          return;
        }
        const box = pendingBboxRef.current;
        pendingBboxRef.current = null;
        // Fitting moves the map; its moveend brings us back here.
        mapInstance.fitBounds([
          [box.south, box.west],
          [box.north, box.east],
        ]);
      }

      const nextArea = getVisibleAreaFromBounds(mapInstance.getBounds());
      const center = mapInstance.getCenter();
      setZoom(mapInstance.getZoom());
      setLiveArea(nextArea);
      saveDiscoveryMapViewport({
        center: { latitude: center.lat, longitude: center.lng },
        zoom: mapInstance.getZoom(),
      });
      setSearchArea(nextArea);
      keepMapUrlInStep(mapInstance);
    },
    []
  );

  const handleViewportChangeRef = useRef(null);
  handleViewportChangeRef.current = handleViewportChange;

  const flyToUser = useCallback(
    (location, mapInstance = map) => {
      if (!mapInstance || !location) {
        return;
      }

      mapInstance.setView([location.latitude, location.longitude], Math.max(mapInstance.getZoom(), 14));
    },
    [map]
  );

  const requestLocation = useCallback(
    ({ recenter = false } = {}) => {
      if (!("geolocation" in navigator)) {
        setLocationFailed(true);
        return;
      }

      setLocating(true);
      setLocationFailed(false);
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const next = { latitude: position.coords.latitude, longitude: position.coords.longitude };
          setLocating(false);
          setUserLocation(next);

          if (recenter) {
            centeredRef.current = true;
            flyToUser(next);
          }
        },
        () => {
          setLocating(false);
          setLocationFailed(true);
        },
        { enableHighAccuracy: true, timeout: 15000 }
      );
    },
    [flyToUser]
  );

  // Use the location silently when permission was already given.
  useEffect(() => {
    let ignore = false;

    navigator.permissions
      ?.query?.({ name: "geolocation" })
      .then((result) => {
        if (!ignore && result.state === "granted") {
          requestLocation();
        }
      })
      .catch(() => {});

    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (userLocation && map && !centeredRef.current) {
      centeredRef.current = true;
      flyToUser(userLocation, map);
    }
  }, [flyToUser, map, userLocation]);

  return {
    map,
    initialCenter: restoredViewport
      ? [restoredViewport.center.latitude, restoredViewport.center.longitude]
      : defaultView.center,
    initialZoom: restoredViewport?.zoom ?? defaultView.zoom,
    zoom,
    tooFarOut,
    liveArea,
    searchArea,
    banners,
    loading,
    error,
    syncState,
    userLocation,
    locating,
    locationFailed,
    requestLocation,
    handleViewportChange,
  };
}
