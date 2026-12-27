import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Key } from "@mui/icons-material";
import { useBannergressAuth } from "../bannergressSync";
import { getMyPassphraseNotices } from "../passphraseApi";
import { getFormatLanguage, t, tn } from "../i18n";
import { passphraseNoWait } from "../passphrasePolicy";

// Tells a logged-in, verified author that passphrase answers were suggested
// for their banners, so they can publish or object before they show.
// From 2027-01-01 (passphrasePolicy.js) authors aren't asked any more: no notice.
export default function AuthorPassphraseNotice() {
  const auth = useBannergressAuth();
  const loggedIn = Boolean(auth?.accessToken || auth?.refreshToken);
  const [pending, setPending] = useState([]);

  useEffect(() => {
    if (!loggedIn) {
      setPending([]);
      return undefined;
    }
    let cancelled = false;
    getMyPassphraseNotices().then(
      (data) => !cancelled && setPending(Array.isArray(data?.pending) ? data.pending : []),
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, [loggedIn]);

  if (!pending.length || passphraseNoWait()) {
    return null;
  }

  return (
    <div className="ob-alert warn ob-author-notice" role="note">
      <Key />
      <div className="grow">
        <b>
          {tn(
            "Passphrase answers were suggested for one of your banners",
            "Passphrase answers were suggested for {count} of your banners",
            pending.length
          )}
        </b>
        <span className="small">
          {t("They show after 30 days unless you object. Open the banner’s Missions tab to publish or stop them.")}
        </span>
        <ul className="ob-author-list">
          {pending.map((item) => (
            <li key={item.bannerId}>
              <Link to={`/banner/${encodeURIComponent(item.bannerId)}`}>{item.title || item.bannerId}</Link>
              <span className="small">
                {" "}
                ·{" "}
                {tn("{count} answer, from {date}", "{count} answers, from {date}", item.count, {
                  date: new Date(item.visibleAt).toLocaleDateString(getFormatLanguage(), { day: "numeric", month: "long" }),
                })}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
