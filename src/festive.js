import { useSyncExternalStore } from "react";

// Festive holiday theme (snow, lights on the top bar, a hat on the logo).
// Shown from 1 December to 6 January (the visitor's local date), on by
// default then. The choice is stored per browser only: an explicit "off" (or
// "on") in localStorage; nothing stored = the default. Not a synced setting.
export const FESTIVE_STORAGE_KEY = "openbanners-festive";
const CHANGE_EVENT = "openbanners-festive-change";

export function isFestiveSeason(date = new Date()) {
  const month = date.getMonth();
  return month === 11 || (month === 0 && date.getDate() <= 6);
}

function readChoice() {
  try {
    const value = window.localStorage.getItem(FESTIVE_STORAGE_KEY);
    return value === "on" || value === "off" ? value : null;
  } catch {
    return null;
  }
}

// Whether the user wants it (default on); only shown in season.
export function isFestiveEnabled() {
  return readChoice() !== "off";
}

export function isFestiveActive(date = new Date()) {
  return isFestiveSeason(date) && isFestiveEnabled();
}

export function setFestiveEnabled(enabled) {
  try {
    window.localStorage.setItem(FESTIVE_STORAGE_KEY, enabled ? "on" : "off");
  } catch {}
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(callback) {
  const onStorage = (event) => {
    if (event.key === null || event.key === FESTIVE_STORAGE_KEY) {
      callback();
    }
  };
  window.addEventListener(CHANGE_EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

// { season, enabled, active }
export function useFestive() {
  const enabled = useSyncExternalStore(subscribe, isFestiveEnabled, () => true);
  const season = isFestiveSeason();
  return { season, enabled, active: season && enabled };
}
