import { getChipName } from "./PlaceCloud";
import { t } from "../i18n";

// Kinds of place for telling same-named levels apart (Groningen city › municipality › province).
const PLACE_KIND_LABELS = {
  country: () => t("Country"),
  administrative_area_level_1: () => t("Province"),
  administrative_area_level_2: () => t("Municipality"),
  locality: () => t("City"),
};

function getPlaceKindLabel(place) {
  return PLACE_KIND_LABELS[place?.type]?.() ?? "";
}

// Every level above the current place stays reachable (2027-01-02, Michael: "When I click on a
// location I always want to be able to go to higher level locations"). Levels that share a name
// with another level get their kind added instead of being dropped.
// Also for a plain list of places (search chips): getCrumbLabels(places).
export function getCrumbLabels(trail, currentPlace = null) {
  const places = currentPlace ? [...trail, currentPlace] : trail;
  const names = places.map((place) => getChipName(place, place.type === "country"));
  return places.map((place, index) => {
    const name = names[index];
    const kind = getPlaceKindLabel(place);
    const duplicate = names.some((other, otherIndex) => otherIndex !== index && other === name);
    return duplicate && kind ? `${name} (${kind})` : name;
  });
}
