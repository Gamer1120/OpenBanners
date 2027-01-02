import { isInsidePlace } from "./cityPlace";

// "Did you mean X?" for searches that find no place (typos like "enschde",
// "munchen" without the umlaut, "nyc"; Bannergress matches names exactly).
// The query goes to OpenStreetMap Nominatim through our own server
// (server/geocode.mjs: proper User-Agent, at most 1 request per second for
// the whole site, cached), never straight from the browser. The result's
// coordinates then pick the Bannergress place that contains them, found via
// the nearest banners' start places (like the Banners tab's city).
const GEOCODE_URL = "/_openbanners/passphrases/v1/geocode/";
const API = "https://api.bannergress.com";
const cache = new Map();

// Nominatim's kind of result -> the Bannergress place level to offer.
const LEVEL_FOR_KIND = {
  country: "country",
  state: "administrative_area_level_1",
  province: "administrative_area_level_1",
  region: "administrative_area_level_1",
  county: "administrative_area_level_2",
  municipality: "administrative_area_level_2",
};

export function normalizeSuggestQuery(query) {
  return String(query ?? "").trim().replace(/\s+/g, " ").toLowerCase().slice(0, 100);
}

async function fetchJson(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }
  return response.json();
}

export async function geocodeQuery(query, { signal } = {}) {
  const data = await fetchJson(`${GEOCODE_URL}${encodeURIComponent(normalizeSuggestQuery(query))}`, signal);
  const result = data?.result;
  return result && Number.isFinite(result.latitude) && Number.isFinite(result.longitude) ? result : null;
}

// Every level above the start places of the banners nearest to the point,
// lowest first; the first one of the wanted level that contains the point wins.
export async function findPlaceAt(result, { signal } = {}) {
  const { latitude, longitude } = result;
  const banners = await fetchJson(
    `${API}/bnrs?orderBy=proximityStartPoint&orderDirection=ASC&proximityLatitude=${latitude}&proximityLongitude=${longitude}&limit=5&offset=0`,
    signal
  );
  const placeIds = [
    ...new Set((Array.isArray(banners) ? banners : []).map((banner) => banner?.startPlaceId).filter(Boolean)),
  ];
  const wanted = LEVEL_FOR_KIND[result.kind] ?? "locality";
  let fallback = null;

  for (const placeId of placeIds.slice(0, 3)) {
    const place = await fetchJson(`${API}/places/${encodeURIComponent(placeId)}`, signal).catch(() => null);
    const chain = [];
    for (let current = place; current && chain.length < 10; current = current.parentPlace) {
      chain.push(current);
    }
    const match = chain.find((entry) => entry.type === wanted && isInsidePlace(entry, latitude, longitude));
    if (match) {
      return match;
    }
    fallback ??= chain.find((entry) => entry.type === "locality" && isInsidePlace(entry, latitude, longitude)) ?? null;
  }

  return fallback;
}

function fold(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

// Damerau-Levenshtein (optimal string alignment): typos, missing letters, swaps.
export function editDistance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
  }
  return rows[a.length][b.length];
}

// Typos OpenStreetMap doesn't know either ("enschde"): the Bannergress places
// that start like the text, closest name within 1 edit (2 from 8 letters).
export async function findPlaceByTypo(query, { signal } = {}) {
  const needle = fold(query);
  if (needle.length < 4) {
    return null;
  }
  const places = await fetchJson(
    `${API}/places?used=true&collapsePlaces=true&query=${encodeURIComponent(needle.slice(0, needle.length >= 6 ? 4 : 3))}&limit=100&offset=0`,
    signal
  );
  const limit = needle.length >= 8 ? 2 : 1;
  let best = null;
  for (const place of Array.isArray(places) ? places : []) {
    const distance = Math.min(
      ...[place?.longName, place?.shortName].filter(Boolean).map((name) => editDistance(needle, fold(name)))
    );
    if (
      distance <= limit &&
      (!best || distance < best.distance ||
        (distance === best.distance && (Number(place.numberOfBanners) || 0) > (Number(best.place.numberOfBanners) || 0)))
    ) {
      best = { place, distance };
    }
  }
  return best?.place ?? null;
}

// Resolves to a Bannergress place (or null); never rejects except on abort.
export async function suggestPlace(query, { signal } = {}) {
  const key = normalizeSuggestQuery(query);
  if (key.length < 3) {
    return null;
  }
  if (cache.has(key)) {
    return cache.get(key);
  }
  try {
    const result = await geocodeQuery(key, { signal }).catch((error) => {
      if (signal?.aborted) {
        throw error;
      }
      return null;
    });
    const place =
      (result ? await findPlaceAt(result, { signal }) : null) ??
      (await findPlaceByTypo(key, { signal }));
    cache.set(key, place);
    return place;
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return null;
  }
}

export function clearSuggestCache() {
  cache.clear();
}
