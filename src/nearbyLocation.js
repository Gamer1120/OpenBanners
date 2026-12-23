const NEARBY_LOCATION_STORAGE_KEY = "openbanners-nearby-location";
const NEARBY_LOCATION_USED_KEY = "openbanners-nearby-location-used";
const CACHED_LOCATION_MAX_AGE_MS = 10 * 60 * 1000;
export function loadCachedNearbyLocation() {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const storedValue = window.sessionStorage.getItem(NEARBY_LOCATION_STORAGE_KEY);

    if (!storedValue) {
      return null;
    }

    const parsedValue = JSON.parse(storedValue);

    if (
      !Number.isFinite(parsedValue?.latitude) ||
      !Number.isFinite(parsedValue?.longitude) ||
      !Number.isFinite(parsedValue?.savedAt)
    ) {
      return null;
    }

    if (Date.now() - parsedValue.savedAt > CACHED_LOCATION_MAX_AGE_MS) {
      return null;
    }

    return {
      latitude: parsedValue.latitude,
      longitude: parsedValue.longitude,
    };
  } catch {
    return null;
  }
}

export function saveCachedNearbyLocation(location) {
  if (
    typeof window === "undefined" ||
    !Number.isFinite(location?.latitude) ||
    !Number.isFinite(location?.longitude)
  ) {
    return;
  }

  rememberNearbyLocationUse();

  try {
    window.sessionStorage.setItem(
      NEARBY_LOCATION_STORAGE_KEY,
      JSON.stringify({
        latitude: location.latitude,
        longitude: location.longitude,
        savedAt: Date.now(),
      })
    );
  } catch {}
}

function rememberNearbyLocationUse() {
  try {
    window.localStorage.setItem(NEARBY_LOCATION_USED_KEY, "1");
  } catch {}
}

// A fresh session cache from an older app version also proves prior success.
// Only the opt-in flag survives the session; coordinates keep the existing TTL.
export function hasUsedNearbyLocation(cachedLocation) {
  if (cachedLocation) {
    rememberNearbyLocationUse();
    return true;
  }

  try {
    return window.localStorage.getItem(NEARBY_LOCATION_USED_KEY) === "1";
  } catch {
    return false;
  }
}

export function forgetNearbyLocationUse() {
  try {
    window.localStorage.removeItem(NEARBY_LOCATION_USED_KEY);
  } catch {}
  try {
    window.sessionStorage.removeItem(NEARBY_LOCATION_STORAGE_KEY);
  } catch {}
}

export function supportsNearbyLocation() {
  return typeof navigator !== "undefined" && typeof navigator.geolocation?.getCurrentPosition === "function";
}

export async function queryNearbyLocationPermission() {
  try {
    return (await navigator.permissions?.query?.({ name: "geolocation" })) ?? null;
  } catch {
    return null;
  }
}

export function getNearbyPosition(options) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude, longitude } }) => resolve({ latitude, longitude }),
      reject,
      options
    );
  });
}
