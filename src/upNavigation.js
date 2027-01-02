import { useEffect, useSyncExternalStore } from "react";

// Back arrow in the top bar (2027-01-02, Michael: the installed web app is
// standalone, so without it there was no way back). Pages that have a parent
// (banner -> its place, place -> the place above it) register it here; the
// top bar goes back in the app's own history when there is any, otherwise up
// to that parent.
let upTarget = null;
const listeners = new Set();

function emit() {
  listeners.forEach((listener) => listener());
}

export function setUpTarget(path) {
  if (upTarget !== path) {
    upTarget = path;
    emit();
  }
}

export function getUpTarget() {
  return upTarget;
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUpTarget() {
  return useSyncExternalStore(subscribe, getUpTarget, getUpTarget);
}

// A page's parent while it is shown; null = the top bar's default for the view.
export function useRegisterUpTarget(path) {
  useEffect(() => {
    setUpTarget(path || null);
    return () => setUpTarget(null);
  }, [path]);
}

// React Router keeps its own index in history.state: above 0 there is an
// earlier page of this app to go back to (not another site or a new tab).
export function hasInAppHistory() {
  if (typeof window === "undefined") {
    return false;
  }
  const index = window.history.state?.idx;
  return typeof index === "number" && index > 0;
}

// Where Up goes when a page didn't register its parent.
export function getDefaultUpTarget(pathname) {
  if (pathname.startsWith("/browse/") && pathname.length > "/browse/".length) {
    return "/browse/";
  }
  if (pathname.startsWith("/planner/")) {
    return "/planner";
  }
  return "/";
}

// Views that show the back arrow: every page below a tab's root.
export function showsBackButton(pathname) {
  return (
    pathname.startsWith("/banner/") ||
    (pathname.startsWith("/browse/") && pathname.length > "/browse/".length) ||
    pathname.startsWith("/agent/") ||
    pathname.startsWith("/planner/")
  );
}
