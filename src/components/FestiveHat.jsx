import React from "react";

// Small Santa hat drawn over the top-left of the brand (the logo on phones,
// the "O" of OpenBanners from 840 px). Only visible with html[data-festive].
export default function FestiveHat() {
  return (
    <svg className="ob-festive-hat" viewBox="0 0 24 20" aria-hidden="true" focusable="false">
      <path d="M3 15 C6 7 11 2 17 3 C20 3.5 21.5 6 21 9 L18 8 C17 6.5 15 6.5 13.5 8 C11 10.5 10 13 10 15 Z" fill="#d6283a" />
      <rect x="2" y="13.5" width="10" height="4.5" rx="2.25" fill="#f4f6fb" />
      <circle cx="20.2" cy="10" r="2.6" fill="#f4f6fb" />
    </svg>
  );
}
