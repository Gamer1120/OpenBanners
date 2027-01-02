import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { MapOutlined, NearMe, Public, Search as SearchIcon } from "@mui/icons-material";
import { useRegisterUpTarget } from "../upNavigation";
import { savePickedCity } from "../cityPlace";
import AboutNotice from "./AboutNotice";
import BrowseBannerList from "./BrowseBannerList";
import PlaceCloud, { getChipName, usePlaces } from "./PlaceCloud";
import { getCrumbLabels } from "./placeLabels";
import { getFlagForPlace } from "./CountryFlags";
import { DEFAULT_BANNER_FILTERS } from "../bannerFilters";
import { getFormatLanguage, t, tn } from "../i18n";

// The place of a /browse/<id> page: loading, ready, notFound (Bannergress has
// no such place) or error (offline, server trouble; Retry loads it again).
export function useCurrentPlace(placeId, reloadToken = 0) {
  const [state, setState] = useState({ place: null, status: placeId ? "loading" : "idle" });

  useEffect(() => {
    if (!placeId) {
      setState({ place: null, status: "idle" });
      return undefined;
    }

    let ignore = false;
    setState({ place: null, status: "loading" });

    fetch(`https://api.bannergress.com/places/${encodeURIComponent(placeId)}`)
      .then(async (response) => {
        if (response.status === 404 || response.status === 400) {
          return { place: null, status: "notFound" };
        }
        if (response.ok === false) {
          throw new Error(`Request failed: ${response.status}`);
        }
        const data = await response.json().catch(() => null);
        return data && typeof data === "object" && data.id
          ? { place: data, status: "ready" }
          : { place: null, status: "notFound" };
      })
      .then((next) => {
        if (!ignore) {
          setState(next);
        }
      })
      .catch((fetchError) => {
        console.error(fetchError);

        if (!ignore) {
          setState({ place: null, status: "error" });
        }
      });

    return () => {
      ignore = true;
    };
  }, [placeId, reloadToken]);

  return state;
}

// /map fitted to a place: bbox = west,south,east,north (same in the Android app).
export function getPlaceMapPath(place) {
  const box = [
    place?.boundaryMinLongitude,
    place?.boundaryMinLatitude,
    place?.boundaryMaxLongitude,
    place?.boundaryMaxLatitude,
  ].map(Number);

  if (!place || box.some((value) => !Number.isFinite(value))) {
    return null;
  }

  return `/map?bbox=${box.map((value) => Number(value.toFixed(5))).join(",")}`;
}

function getPlaceTrail(place) {
  const trail = [];
  let current = place?.parentPlace;

  while (current && trail.length < 8) {
    trail.unshift(current);
    current = current.parentPlace;
  }

  return trail;
}

// Same-named levels get their kind (shared with the search place chips).
export { getCrumbLabels };

export default function BrowsingPage({
  placeId,
  authorName,
  bannerFilters = DEFAULT_BANNER_FILTERS,
  onBannerFiltersChange,
}) {
  const [reloadToken, setReloadToken] = useState(0);
  const { place: currentPlace, status: placeStatus } = useCurrentPlace(placeId, reloadToken);
  const placeMissing = Boolean(placeId) && (placeStatus === "notFound" || placeStatus === "error");
  const placesState = usePlaces(placeId, !authorName && !placeMissing, reloadToken);
  const placeTrail = useMemo(() => getPlaceTrail(currentPlace), [currentPlace]);
  const crumbLabels = useMemo(
    () => getCrumbLabels(placeTrail, placeId ? currentPlace : null),
    [placeTrail, placeId, currentPlace]
  );

  // Up from a place = the place above it (All countries at the top).
  const parentPlaceId = currentPlace?.parentPlace?.id;
  useRegisterUpTarget(
    authorName
      ? "/"
      : placeId
        ? parentPlaceId
          ? `/browse/${encodeURIComponent(parentPlaceId)}`
          : "/browse/"
        : null
  );

  // A city you browse to becomes the Banners tab's start page when location is off.
  useEffect(() => {
    if (currentPlace?.id && currentPlace.type === "locality") {
      savePickedCity(currentPlace);
    }
  }, [currentPlace]);

  const isAgentView = Boolean(authorName);
  const canUseLocation = typeof navigator !== "undefined" && "geolocation" in navigator;
  const placeName = currentPlace
    ? getChipName(currentPlace, currentPlace.type === "country")
    : "";
  const headerTitle = isAgentView
    ? authorName
    : placeId
      ? placeStatus === "notFound"
        ? t("Place not found")
        : placeStatus === "error"
          ? t("Couldn't load this place.")
          : placeName || t("Loading…")
      : t("All countries");
  const headerDescription = isAgentView
    ? t("Banners created by {agent}.", { agent: authorName })
    : placeStatus === "notFound"
      ? t("Bannergress has no place at this address. The link may be mistyped or out of date.")
      : placeStatus === "error"
        ? t("Check your connection and try again.")
    : placeId
      ? currentPlace && Number.isFinite(currentPlace.numberOfBanners)
        ? `${tn("{count} banner", "{count} banners", currentPlace.numberOfBanners, {
            count: currentPlace.numberOfBanners.toLocaleString(getFormatLanguage()),
          })}${
            currentPlace.formattedAddress && currentPlace.formattedAddress !== placeName
              ? ` · ${currentPlace.formattedAddress}`
              : ""
          }`
        : ""
      : placesState.loading
        ? ""
        : tn("{banners} banners in {count} country", "{banners} banners in {count} countries", placesState.places.length, {
            banners: placesState.places
              .reduce((total, place) => total + (Number(place.numberOfBanners) || 0), 0)
              .toLocaleString(getFormatLanguage()),
          });
  const mapPath = placeId ? getPlaceMapPath(currentPlace) : null;
  const cloudHeading = !placeId
    ? t("Countries")
    : currentPlace?.type === "country"
      ? t("Regions and cities")
      : t("Places");

  return (
    <div className="ob-page">
      <header className="ob-sec-head" style={{ alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          {!isAgentView ? (
            // The same path as the app: All countries › every level above this
            // place (the place itself is the title below).
            <nav className="crumbs scope" aria-label={t("Scope")}>
              {placeId ? (
                <Link to="/browse/">{t("All countries")}</Link>
              ) : (
                <span aria-current="page">{t("All countries")}</span>
              )}
              {placeTrail.map((place, index) => (
                <React.Fragment key={place.id}>
                  <span aria-hidden="true">›</span>
                  <Link to={`/browse/${encodeURIComponent(place.id)}`}>
                    {crumbLabels[index]}
                  </Link>
                </React.Fragment>
              ))}
            </nav>
          ) : null}
          <h1 className="ob-h1">
            {currentPlace?.type === "country" && getFlagForPlace(currentPlace.formattedAddress) ? (
              <span aria-hidden="true">{getFlagForPlace(currentPlace.formattedAddress)} </span>
            ) : null}
            {headerTitle}
          </h1>
          {headerDescription ? <p className="small muted">{headerDescription}</p> : null}
          {placeStatus === "notFound" ? (
            <div className="place-acts">
              <Link className="btn filled sl" to="/search">
                <SearchIcon fontSize="small" />
                {t("Search")}
              </Link>
              <Link className="btn tonal sl" to="/browse/">
                <Public fontSize="small" />
                {t("All countries")}
              </Link>
            </div>
          ) : placeStatus === "error" ? (
            <div className="place-acts">
              <button
                type="button"
                className="btn filled sl"
                onClick={() => setReloadToken((value) => value + 1)}
              >
                {t("Retry")}
              </button>
              <Link className="btn tonal sl" to="/browse/">
                <Public fontSize="small" />
                {t("All countries")}
              </Link>
            </div>
          ) : !isAgentView && (mapPath || canUseLocation) ? (
            <div className="place-acts">
              {mapPath ? (
                <Link className="btn tonal sl" to={mapPath}>
                  <MapOutlined fontSize="small" />
                  {t("Map")}
                </Link>
              ) : null}
              {canUseLocation ? (
                <Link className="btn text sl scope-near" to="/near">
                  <NearMe fontSize="small" />
                  {t("Near you")}
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
      </header>

      {placeMissing ? null : isAgentView ? null : (
        <PlaceCloud
          places={placesState.places}
          loading={placesState.loading}
          error={placesState.error}
          isCountryList={!placeId}
          heading={cloudHeading}
          rows={placeId && currentPlace && currentPlace.type !== "country" ? 3 : 5}
        />
      )}

      {placeMissing ? null : (
        <BrowseBannerList
          key={reloadToken}
          placeId={placeId}
          authorName={authorName}
          bannerFilters={bannerFilters}
          onBannerFiltersChange={onBannerFiltersChange}
        />
      )}

      <AboutNotice />

    </div>
  );
}
