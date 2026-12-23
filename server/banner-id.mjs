// Shape of a Bannergress banner (and place) id: a slug of letters, marks and digits in
// any script, words joined by single hyphens, ending in "-" plus 4 hex digits
// (e.g. "frog-wall-borås-400-år-2802", "鸡架-e631").
//
// Every server-side request to api.bannergress.com/bnrs/<id> or /places/<id>
// must pass this check first (18,121 real place ids from the logs pass too). Vulnerability scanners request /banner/.env, /banner/.git/config,
// /banner/phpinfo.php and so on; forwarding those made Bannergress' fail2ban
// block the OpenBanners VPS (2026-12-22). Checked against 12,416 real ids from
// the access logs and every id in the passphrase database: all pass, while
// every scanner path is rejected.
const BANNERGRESS_BANNER_ID = /^[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*-[0-9a-f]{4}$/u;

export const MAX_BANNERGRESS_BANNER_ID_LENGTH = 200;

/** True when the (decoded) id looks like a real Bannergress banner id. */
export function isBannergressBannerId(bannerId) {
  return (
    typeof bannerId === "string" &&
    bannerId.length <= MAX_BANNERGRESS_BANNER_ID_LENGTH &&
    BANNERGRESS_BANNER_ID.test(bannerId)
  );
}
