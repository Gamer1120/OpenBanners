// "Did you mean X?" on the search page (src/placeSuggest.js): one place for a
// search text, from OpenStreetMap Nominatim. Nominatim's usage policy
// (https://operations.osmfoundation.org/policies/nominatim/): an identifying
// User-Agent, at most 1 request per second, cache the results. So browsers
// never call Nominatim themselves: every lookup of the site goes through this
// queue (one request at a time, 1.1 s apart), answers are cached in memory
// (a week, also "nothing found"), and when too many lookups wait the newest
// ones get 503 instead of piling up. Only the normalized search text goes to
// Nominatim; nothing about the visitor (no IP, no token) and nothing is logged.
export const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
export const USER_AGENT = "OpenBanners/1.0 (+https://openbanners.org; search suggestions)";
export const MIN_INTERVAL_MS = 1100;
export const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_CACHE_ENTRIES = 5000;
export const MAX_WAITING = 20;
export const MAX_QUERY_LENGTH = 100;
const REQUEST_TIMEOUT_MS = 8000;

export class GeocodeError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function normalizeGeocodeQuery(value) {
  return String(value ?? "")
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function toResult(entry) {
  const latitude = Number(entry?.lat);
  const longitude = Number(entry?.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }
  return {
    name: typeof entry.name === "string" ? entry.name : "",
    displayName: typeof entry.display_name === "string" ? entry.display_name : "",
    kind: typeof entry.addresstype === "string" ? entry.addresstype : "",
    latitude,
    longitude,
  };
}

export function createGeocoder({
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const cache = new Map();
  let queue = Promise.resolve();
  let waiting = 0;
  let lastRequestAt = -Infinity;
  const inFlight = new Map();

  function readCache(key) {
    const entry = cache.get(key);
    if (!entry) {
      return undefined;
    }
    if (now() - entry.at > CACHE_TTL_MS) {
      cache.delete(key);
      return undefined;
    }
    // Most recently used last (oldest evicted first).
    cache.delete(key);
    cache.set(key, entry);
    return entry.result;
  }

  function writeCache(key, result) {
    cache.set(key, { at: now(), result });
    while (cache.size > MAX_CACHE_ENTRIES) {
      cache.delete(cache.keys().next().value);
    }
  }

  async function askNominatim(query) {
    const wait = lastRequestAt + MIN_INTERVAL_MS - now();
    if (wait > 0) {
      await sleep(wait);
    }
    lastRequestAt = now();
    const url = new URL(NOMINATIM_URL);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", "1");
    url.searchParams.set("accept-language", "en");
    url.searchParams.set("q", query);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new GeocodeError(502, "geocoder_failed", `Nominatim answered ${response.status}.`);
      }
      const data = await response.json();
      return Array.isArray(data) && data.length ? toResult(data[0]) : null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function lookup(rawQuery) {
    const query = normalizeGeocodeQuery(rawQuery);
    if (query.length < 3 || query.length > MAX_QUERY_LENGTH) {
      throw new GeocodeError(400, "invalid_query", "Search text must be 3 to 100 characters.");
    }
    const cached = readCache(query);
    if (cached !== undefined) {
      return { result: cached };
    }
    if (inFlight.has(query)) {
      return { result: await inFlight.get(query) };
    }
    if (waiting >= MAX_WAITING) {
      throw new GeocodeError(503, "busy", "Too many lookups right now.");
    }
    waiting += 1;
    const task = queue.then(async () => {
      try {
        const again = readCache(query);
        if (again !== undefined) {
          return again;
        }
        const result = await askNominatim(query);
        writeCache(query, result);
        return result;
      } finally {
        waiting -= 1;
      }
    });
    queue = task.catch(() => {});
    inFlight.set(query, task);
    try {
      return { result: await task };
    } catch (error) {
      throw error instanceof GeocodeError ? error : new GeocodeError(502, "geocoder_failed", "The geocoder didn't answer.");
    } finally {
      inFlight.delete(query);
    }
  }

  return { lookup, cacheSize: () => cache.size };
}
