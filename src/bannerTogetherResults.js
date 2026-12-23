import { getDisabledMissionCount } from "./bannerDisplay";
import { bannerMatchesKilometerFilter, getMissionCountBounds } from "./bannerFilters";

const SORT_VALUES = {
  Distance: (banner) => banner.lengthMeters,
  "Nr. of Missions": (banner) => banner.numberOfMissions,
  Efficiency: (banner) => banner.lengthMeters > 0 && Number.isFinite(banner.numberOfMissions)
    ? banner.numberOfMissions / banner.lengthMeters
    : null,
};

// The room comparison already orders results by title, then ID. Keep that
// order on metric ties, and put unknown metrics last in both directions.
export function sortAndFilterRoomResults(results, filters, { option, order }) {
  const { minimumMissions, maximumMissions, hasMissionCountFilter } =
    getMissionCountBounds(filters);
  const filtered = results.filter(({ banner }) => {
    if (!filters.showOfflineBanners && getDisabledMissionCount(banner) > 0) {
      return false;
    }
    if (!bannerMatchesKilometerFilter(banner, filters)) {
      return false;
    }
    if (!hasMissionCountFilter) {
      return true;
    }
    const count = banner.numberOfMissions;
    return Number.isFinite(count) &&
      (minimumMissions === null || count >= minimumMissions) &&
      (maximumMissions === null || count <= maximumMissions);
  });

  const getValue = SORT_VALUES[option];
  if (!getValue) {
    return order === "DESC" ? filtered.reverse() : filtered;
  }
  return filtered.sort(({ banner: a }, { banner: b }) => {
    const valueA = getValue(a);
    const valueB = getValue(b);
    if (!Number.isFinite(valueA)) return Number.isFinite(valueB) ? 1 : 0;
    if (!Number.isFinite(valueB)) return -1;
    return order === "ASC" ? valueA - valueB : valueB - valueA;
  });
}
