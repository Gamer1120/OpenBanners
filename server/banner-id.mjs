// Shape of a Bannergress banner (and place) id, mirroring Bannergress'
// SlugGenerator (backend src/main/java/com/bannergress/backend/utils/SlugGenerator.java):
// the title is lowercased, every run of characters that isn't \p{Alnum} (Java
// with UNICODE_CHARACTER_CLASS: Alphabetic or decimal digit) becomes one "-",
// hyphens are trimmed from both ends, then "-" plus 4 hex digits (2 random
// bytes, SlugConfiguration) is appended. The prefix can be empty: a title made
// only of emoji gives an id like "-abcd".
// Examples: "frog-wall-borås-400-år-2802", "鸡架-e631", "-abcd".
//
// Every server-side request to api.bannergress.com/bnrs/<id> or /places/<id>
// must pass this check first. Vulnerability scanners request /banner/.env,
// /banner/.git/config, /banner/phpinfo.php and so on; forwarding those made
// Bannergress' fail2ban block the OpenBanners VPS (2026-12-22). Checked against
// 12,416 real banner ids and 18,121 real place ids from the access logs: all
// pass, while every scanner path is rejected.
const BANNERGRESS_BANNER_ID = /^(?:[\p{Alphabetic}\p{Nd}]+(?:-[\p{Alphabetic}\p{Nd}]+)*)?-[0-9a-f]{4}$/u;

export const MAX_BANNERGRESS_BANNER_ID_LENGTH = 200;

/** True when the (decoded) id has the shape Bannergress generates. */
export function isBannergressBannerId(bannerId) {
  return (
    typeof bannerId === "string" &&
    bannerId.length <= MAX_BANNERGRESS_BANNER_ID_LENGTH &&
    BANNERGRESS_BANNER_ID.test(bannerId)
  );
}
