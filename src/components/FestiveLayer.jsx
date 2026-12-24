import React, { useEffect } from "react";
import { useFestive } from "../festive";

export const SNOWFLAKE_COUNT = 14;

// Snowfall overlay: a few CSS-animated dots (transform only), never in the
// way (pointer-events: none), hidden under prefers-reduced-motion (festive.css),
// paused while the tab is hidden. Also marks <html data-festive="on"> for the
// lights on the top bar and the logo hat.
export default function FestiveLayer() {
  const { active } = useFestive();

  useEffect(() => {
    const root = document.documentElement;
    if (!active) {
      delete root.dataset.festive;
      return undefined;
    }
    root.dataset.festive = "on";
    const onVisibility = () => {
      if (document.hidden) {
        root.dataset.festivePaused = "";
      } else {
        delete root.dataset.festivePaused;
      }
    };
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      delete root.dataset.festive;
      delete root.dataset.festivePaused;
    };
  }, [active]);

  if (!active) {
    return null;
  }
  return (
    <div className="ob-snow" aria-hidden="true" data-testid="festive-snow">
      {Array.from({ length: SNOWFLAKE_COUNT }, (_, index) => (
        <i key={index} />
      ))}
    </div>
  );
}
