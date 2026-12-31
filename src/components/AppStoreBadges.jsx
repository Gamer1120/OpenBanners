import React from "react";
import QrCode from "./QrCode";
import { NATIVE_APP_LINKS } from "../nativeApp";
import { t } from "../i18n";

// The official store badges (self-hosted in public/badges, see LICENSE.md
// there): Google Play's generic badge and F-Droid's "Get it on" badge. Both
// images are 646 × 250 with the same built-in clear space, so they line up at
// the same height. Used unchanged, as both projects' guidelines ask.
export const STORE_BADGES = [
  {
    key: "play",
    name: "Google Play",
    href: NATIVE_APP_LINKS.play,
    src: "/badges/google-play.png",
    alt: () => t("Get it on Google Play"),
  },
  {
    key: "fdroid",
    name: "F-Droid",
    href: NATIVE_APP_LINKS.fdroid,
    src: "/badges/f-droid.svg",
    alt: () => t("Get it on F-Droid"),
  },
];

export function StoreBadge({ badge, height = 64, onClick }) {
  return (
    <a className="ob-store-badge" href={badge.href} target="_blank" rel="noopener noreferrer" onClick={onClick}>
      <img src={badge.src} alt={badge.alt()} width={Math.round((height * 646) / 250)} height={height} />
    </a>
  );
}

// withQrCodes (desktop): a QR code next to each badge, scanned with the phone,
// drawn locally like the Overlay download dialog's.
export default function AppStoreBadges({ withQrCodes = false, height = 64 }) {
  if (!withQrCodes) {
    return (
      <div className="ob-store-badges">
        {STORE_BADGES.map((badge) => (
          <StoreBadge key={badge.key} badge={badge} height={height} />
        ))}
      </div>
    );
  }

  return (
    <>
      {STORE_BADGES.map((badge) => (
        <section key={badge.key} className="ob-dl-option has-qr ob-store-option" aria-label={badge.name}>
          <StoreBadge badge={badge} height={height} />
          <QrCode value={badge.href} label={t("QR code for {name}", { name: badge.name })} size={112} />
        </section>
      ))}
    </>
  );
}

export function PlayTrademarkNote() {
  return <p className="ob-store-legal">{t("Google Play and the Google Play logo are trademarks of Google LLC.")}</p>;
}
