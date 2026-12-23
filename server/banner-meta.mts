import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { isBannergressBannerId } from "./banner-id.mjs";
import { DEFAULT_IMAGE, isKnownPath, matchPage, SITE_ORIGIN as PAGE_ORIGIN, staticPreview } from "./page-meta.mjs";
import { createPlanImageRenderer, MAX_PREVIEW_BANNERS, PLAN_IMAGE_HEIGHT, PLAN_IMAGE_WIDTH } from "./plan-preview-image.mts";

const PLAN_ID = /^[A-Za-z0-9_-]{22}$/;
const PLAN_IMAGE_PREFIX = "/_openbanners/plan-preview/";
const PLAN_IMAGE_NAME = /^([A-Za-z0-9_-]{22})\.jpg$/;

export const SITE_ORIGIN = "https://openbanners.org";
const SITE_NAME = "OpenBanners";
const DEFAULT_TITLE = "OpenBanners";
const DEFAULT_DESCRIPTION = "An open-source front-end for banners";
// Mission Day plans live in the passphrase service next to this one.
const DEFAULT_PLANS_API = "http://127.0.0.1:8789/_openbanners/passphrases/v1";
const BANNERGRESS_API_ORIGIN = "https://api.bannergress.com";
const BANNERGRESS_IMAGE_ORIGIN = "https://api.bannergress.com";
const DEFAULT_INDEX_HTML_PATH = fileURLToPath(new URL("../dist/index.html", import.meta.url));
const DEFAULT_PORT = 8788;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 2_000;
const MAX_BANNER_ID_LENGTH = 200;
const FETCH_TIMEOUT_MS = 8_000;
// How long a page load waits for Bannergress (or the plan service) before
// it gets the page with the generic preview: people see the app at once (it
// loads the banner itself), link-preview bots wait longer since they only
// read the tags. The lookup carries on (FETCH_TIMEOUT_MS) and fills the cache.
export const BROWSER_WAIT_MS = 1_500;
export const BOT_WAIT_MS = 5_000;
// Link-preview fetchers and crawlers (not in-app browsers: LINE's or
// Telegram's own browser must not wait).
const PREVIEW_BOT_PATTERN = /TelegramBot|facebookexternalhit|facebookcatalog|meta-externalagent|Twitterbot|Discordbot|Slackbot|Slack-ImgProxy|^WhatsApp\/|LinkedInBot|SkypeUriPreview|Iframely|Embedly|Pinterest|redditbot|Mastodon|Bluesky|Cardyb|vkShare|Googlebot|Google-InspectionTool|bingbot|Applebot|DuckDuckBot|YandexBot|\bbot\b|crawler|spider/i;

export function isPreviewBot(userAgent: string | undefined): boolean {
  return typeof userAgent === "string" && PREVIEW_BOT_PATTERN.test(userAgent);
}

// Bannergress said 404: remembered this long (a new banner may appear later).
const MISSING_TTL_MS = 5 * 60 * 1000;

type Banner = Record<string, unknown> & { id: string };

type BannerMetadata = {
  title: string;
  description: string;
  url: string;
  // "" = no image: pages without a picture of their own get a text-only preview.
  image: string;
  imageDetails?: { width: number; height: number; alt: string; mimeType?: string };
  type?: "website" | "article";
  // Bannergress says the banner doesn't exist: status 404 and noindex.
  notFound?: boolean;
};

type CacheEntry = {
  banner: Banner;
  storedAt: number;
};

type JsonCacheEntry = {
  value: Record<string, unknown>;
  storedAt: number;
};

export type BannerMetaServerOptions = {
  indexHtmlPath?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  plansApi?: string;
  browserWaitMs?: number;
  botWaitMs?: number;
};

// Only what the previews need is kept in memory: a whole Bannergress banner
// (missions, steps, POIs) is ~30 kB, these few fields are well under 1 kB.
const MAX_CACHED_TEXT = 500;

function slimText(value: unknown): string | undefined {
  return typeof value === "string" ? value.slice(0, MAX_CACHED_TEXT) : undefined;
}

function slimNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function slimBanner(banner: Record<string, unknown>): Banner {
  return {
    id: slimText(banner.id),
    title: slimText(banner.title),
    picture: slimText(banner.picture),
    numberOfMissions: slimNumber(banner.numberOfMissions),
    lengthMeters: slimNumber(banner.lengthMeters),
    formattedAddress: slimText(banner.formattedAddress),
  } as Banner;
}

export function slimPlace(place: Record<string, unknown>): Record<string, unknown> {
  return {
    longName: slimText(place.longName),
    shortName: slimText(place.shortName),
    numberOfBanners: slimNumber(place.numberOfBanners),
    formattedAddress: slimText(place.formattedAddress),
  };
}

export function slimPlan(plan: Record<string, unknown>): Record<string, unknown> {
  const items = Array.isArray(plan.items) ? plan.items : [];
  const banners = Array.isArray(plan.banners) ? plan.banners : [];
  return {
    title: slimText(plan.title),
    readOnly: plan.readOnly === true,
    viewId: slimText(plan.viewId),
    // The preview only counts items and done items.
    items: items.map((item) => ({ done: isPlainObject(item) && item.done === true })),
    banners: banners.slice(0, MAX_PREVIEW_BANNERS).map(slimText),
    bannerCount: banners.length,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#039;");
}

function formatDocumentTitle(title: string): string {
  const normalizedTitle = normalizeText(title) || SITE_NAME;

  return normalizedTitle === SITE_NAME
    ? SITE_NAME
    : `${normalizedTitle} | ${SITE_NAME}`;
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function buildDescription(banner: Record<string, unknown>): string {
  const missionCount = toFiniteNumber(banner.numberOfMissions);
  const lengthMeters = toFiniteNumber(banner.lengthMeters);
  const missions = missionCount === null ? null : Math.trunc(missionCount);
  const formattedMissions = missions === null
    ? ""
    : `${missions} ${missions === 1 ? "Mission" : "Missions"}`;
  const formattedDistance = lengthMeters === null
    ? ""
    : `${Math.round((lengthMeters / 1000) * 10) / 10} km`;
  const formattedAddress = normalizeText(banner.formattedAddress);

  const description = [formattedMissions, formattedDistance, formattedAddress]
    .filter((part) => part !== "")
    .join(", ");

  return description || DEFAULT_DESCRIPTION;
}

function toAbsoluteImageUrl(value: unknown): string {
  const image = normalizeText(value);

  if (image === "") {
    return "";
  }

  if (/^https?:\/\//i.test(image)) {
    return image;
  }

  return `${BANNERGRESS_IMAGE_ORIGIN}/${image.replace(/^\/+/, "")}`;
}

export function bannerIdFromRequestUrl(requestUrl: string): string | null {
  const path = requestUrl.split(/[?#]/, 1)[0] ?? "";
  const match = /^\/banner\/([^/]+)$/.exec(path);

  if (match === null) {
    return null;
  }

  let bannerId: string;
  try {
    bannerId = decodeURIComponent(match[1]);
  } catch {
    return null;
  }

  return bannerId !== "" && bannerId.length <= MAX_BANNER_ID_LENGTH ? bannerId : null;
}

export function buildMetadata(banner: Banner, requestedBannerId: string): BannerMetadata {
  const canonicalBannerId = normalizeText(banner.id) || requestedBannerId;

  return {
    title: normalizeText(banner.title) || DEFAULT_TITLE,
    description: buildDescription(banner),
    url: `${SITE_ORIGIN}/banner/${encodeURIComponent(canonicalBannerId)}`,
    image: toAbsoluteImageUrl(banner.picture),
  };
}

export function injectMetadata(html: string, metadata: BannerMetadata): string {
  const title = escapeHtml(metadata.title);
  const description = escapeHtml(metadata.description);
  const url = escapeHtml(metadata.url);
  const image = escapeHtml(metadata.image);
  // Put the structured image tags immediately after their og:image.
  const details: BannerMetadata["imageDetails"] = metadata.imageDetails ?? (metadata.image === DEFAULT_IMAGE.url ? DEFAULT_IMAGE : undefined);
  const imageDetails = details
    ? `\n<meta property="og:image:width" content="${details.width}" />\n<meta property="og:image:height" content="${details.height}" />\n<meta property="og:image:alt" content="${escapeHtml(details.alt)}" />\n<meta name="twitter:image:alt" content="${escapeHtml(details.alt)}" />`
      + (details.mimeType ? `\n<meta property="og:image:type" content="${details.mimeType}" />` : "")
    : "";
  const afterUrl = (image
    ? `\n<meta property="og:image" content="${image}" />${imageDetails}\n<meta name="twitter:image" content="${image}" />`
    : "") + `\n<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}" />`;
  const cleaned = html.replace(
    /[ \t]*<meta\s+(?:property="og:image(?::[a-z]+)?"|name="twitter:(?:image(?::alt)?|card)")\s+content="[^"]*"\s*\/>\n?/gi,
    "",
  );
  const replacements: Array<[RegExp, string]> = [
    [/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(formatDocumentTitle(metadata.title))}</title>`],
    [/<meta\s+name="description"\s+content="[\s\S]*?"\s*\/>/i, `<meta name="description" content="${description}" />`],
    [/<meta\s+property="og:type"\s+content="[\s\S]*?"\s*\/>/i, `<meta property="og:type" content="${metadata.type ?? "article"}" />`],
    [/<meta\s+property="og:title"\s+content="[\s\S]*?"\s*\/>/i, `<meta property="og:title" content="${title}" />`],
    [/<meta\s+property="og:description"\s+content="[\s\S]*?"\s*\/>/i, `<meta property="og:description" content="${description}" />`],
    [/<meta\s+property="og:url"\s+content="[\s\S]*?"\s*\/>/i, `<meta property="og:url" content="${url}" />${afterUrl}`],
    [/<meta\s+name="twitter:title"\s+content="[\s\S]*?"\s*\/>/i, `<meta name="twitter:title" content="${title}" />`],
    [/<meta\s+name="twitter:description"\s+content="[\s\S]*?"\s*\/>/i, `<meta name="twitter:description" content="${description}" />`],
    [/<link\s+rel="canonical"\s+href="[\s\S]*?"\s*\/>/i, `<link rel="canonical" href="${url}" />`],
  ];

  // A replacer function keeps "$" sequences in banner titles from being read as patterns.
  return replacements.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, () => replacement),
    cleaned,
  );
}

export function notFoundHtml(html: string): string {
  return html.replace(/<head>/i, () => `<head>\n    <meta name="robots" content="noindex" />`);
}

function sendHtml(response: ServerResponse, request: IncomingMessage, html: string, statusCode = 200): void {
  const body = Buffer.from(html, "utf8");
  response.writeHead(statusCode, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": body.length,
  });
  response.end(request.method === "HEAD" ? undefined : body);
}

export function createBannerMetaServer(options: BannerMetaServerOptions = {}) {
  const indexHtmlPath = options.indexHtmlPath
    ?? (normalizeText(process.env.OPENBANNERS_INDEX_HTML) || DEFAULT_INDEX_HTML_PATH);
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const renderPlanImage = createPlanImageRenderer(fetchImpl, now);
  const cache = new Map<string, CacheEntry>();
  const jsonCache = new Map<string, JsonCacheEntry>();
  const plansApi = (options.plansApi ?? (normalizeText(process.env.OPENBANNERS_PLANS_API) || DEFAULT_PLANS_API)).replace(/\/+$/, "");
  const browserWaitMs = options.browserWaitMs ?? BROWSER_WAIT_MS;
  const botWaitMs = options.botWaitMs ?? BOT_WAIT_MS;
  const inFlight = new Map<string, Promise<Banner | null>>();
  // Banner ids Bannergress answered 404 for, with the time.
  const missing = new Map<string, number>();

  function isKnownMissing(bannerId: string): boolean {
    const storedAt = missing.get(bannerId);
    return storedAt !== undefined && now() - storedAt <= MISSING_TTL_MS;
  }
  let indexHtml: string | null = null;

  async function loadIndexHtml(): Promise<string | null> {
    if (indexHtml === null) {
      try {
        indexHtml = (await readFile(indexHtmlPath, "utf8")) || null;
      } catch {
        return null;
      }
    }

    return indexHtml;
  }

  function loadCachedBanner(bannerId: string, allowStale: boolean): Banner | null {
    const entry = cache.get(bannerId);

    if (entry === undefined) {
      return null;
    }

    return allowStale || now() - entry.storedAt <= CACHE_TTL_MS ? entry.banner : null;
  }

  function storeCachedBanner(bannerId: string, banner: Banner): void {
    cache.delete(bannerId);
    cache.set(bannerId, { banner, storedAt: now() });

    while (cache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      cache.delete(oldestKey);
    }
  }

  async function requestBanner(bannerId: string): Promise<Banner | null> {
    try {
      const apiResponse = await fetchImpl(`${BANNERGRESS_API_ORIGIN}/bnrs/${encodeURIComponent(bannerId)}`, {
        headers: { Accept: "application/json", "User-Agent": "OpenBannersMeta/2.0" },
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (apiResponse.status === 404 || apiResponse.status === 410) {
        cache.delete(bannerId);
        missing.delete(bannerId);
        missing.set(bannerId, now());
        while (missing.size > MAX_CACHE_ENTRIES) {
          const oldestKey = missing.keys().next().value;
          if (oldestKey === undefined) {
            break;
          }
          missing.delete(oldestKey);
        }
        return null;
      }

      if (apiResponse.status !== 200) {
        return loadCachedBanner(bannerId, true);
      }

      missing.delete(bannerId);

      const banner: unknown = await apiResponse.json();

      if (!isPlainObject(banner) || normalizeText(banner.id) === "") {
        return loadCachedBanner(bannerId, true);
      }

      const slim = slimBanner(banner);
      storeCachedBanner(bannerId, slim);
      return slim;
    } catch {
      return loadCachedBanner(bannerId, true);
    }
  }

  function fetchBanner(bannerId: string): Promise<Banner | null> {
    // Never ask Bannergress for something that isn't a banner id (see banner-id.mjs).
    if (!isBannergressBannerId(bannerId)) {
      return Promise.resolve(null);
    }

    const freshBanner = loadCachedBanner(bannerId, false);

    if (freshBanner !== null) {
      return Promise.resolve(freshBanner);
    }

    if (isKnownMissing(bannerId)) {
      return Promise.resolve(null);
    }

    let pending = inFlight.get(bannerId);
    if (pending === undefined) {
      pending = requestBanner(bannerId).finally(() => inFlight.delete(bannerId));
      inFlight.set(bannerId, pending);
    }

    // Stale while revalidate: an older copy answers now, the lookup above
    // refreshes it for the next visitor.
    const staleBanner = loadCachedBanner(bannerId, true);
    return staleBanner !== null ? Promise.resolve(staleBanner) : pending;
  }

  // Metadata lookups use route-specific TTLs. Only catalog data can be served stale.
  async function fetchJson(
    url: string,
    ttlMs: number,
    slim: (value: Record<string, unknown>) => Record<string, unknown>,
    allowStale = true,
  ): Promise<Record<string, unknown> | null> {
    const entry = jsonCache.get(url);
    if (entry !== undefined && now() - entry.storedAt <= ttlMs) {
      return entry.value;
    }
    try {
      const apiResponse = await fetchImpl(url, {
        headers: { Accept: "application/json", "User-Agent": "OpenBannersMeta/2.0" },
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!allowStale && (apiResponse.status === 404 || apiResponse.status === 410)) {
        jsonCache.delete(url);
        return null;
      }
      const raw: unknown = apiResponse.status === 200 ? await apiResponse.json() : null;
      if (!isPlainObject(raw)) {
        return allowStale ? entry?.value ?? null : null;
      }
      const value = slim(raw);
      jsonCache.delete(url);
      jsonCache.set(url, { value, storedAt: now() });
      while (jsonCache.size > MAX_CACHE_ENTRIES) {
        const oldestKey = jsonCache.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        jsonCache.delete(oldestKey);
      }
      return value;
    } catch {
      return allowStale ? entry?.value ?? null : null;
    }
  }

  async function loadPlanPreview(planId: string, requireReadOnly = false) {
    if (!PLAN_ID.test(planId)) return null;
    // A plan id is a capability, not public catalog data. Don't serve a stale
    // plan after the plan service stops returning it.
    const plan = await fetchJson(`${plansApi}/plans/${planId}`, 60_000, slimPlan, false);
    if (!plan || (requireReadOnly && plan.readOnly !== true)) return null;
    const bannerIds = Array.isArray(plan.banners) ? plan.banners.map(normalizeText).filter(Boolean) : [];
    const banners = (await Promise.all(bannerIds.map(fetchBanner))).filter((banner): banner is Banner => banner !== null);
    const pictures = banners.map((banner) => toAbsoluteImageUrl(banner.picture)).filter(Boolean);
    return { plan, banners, pictures };
  }

  async function sendPlanImage(planId: string, response: ServerResponse, request: IncomingMessage) {
    const data = await loadPlanPreview(planId, true);
    const image = data && await renderPlanImage(data.pictures);
    if (!image) {
      response.writeHead(404, { "Cache-Control": "no-store" });
      response.end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": "image/jpeg",
      "Content-Length": image.length,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    });
    response.end(request.method === "HEAD" ? undefined : image);
  }

  const withPrefix = (prefix: unknown, title: string) => (typeof prefix === "string" && prefix ? `${prefix}: ${title}` : title);

  // The preview for any page: its own text and our card, filled in from
  // Bannergress or the plan where there is something to look up.
  async function previewFor(requestUrl: string): Promise<BannerMetadata | null> {
    const match = matchPage(requestUrl);
    if (match === null) {
      return null;
    }
    const { page, params } = match;
    const fallback = staticPreview(match);
    const base: BannerMetadata = { ...fallback, type: "website" };

    if (page.kind === "banner") {
      const banner = await fetchBanner(params.bannerId);
      if (banner === null) {
        return isKnownMissing(params.bannerId) || !isBannergressBannerId(params.bannerId)
          ? { ...base, title: "Banner not found", description: "This banner doesn't exist (any more) on Bannergress.", notFound: true }
          : base;
      }
      const found = buildMetadata(banner, params.bannerId);
      // A banner without a picture keeps the site's card.
      const metadata = found.image ? found : { ...found, image: base.image };
      return page.path === "/banner/:bannerId"
        ? metadata
        : { ...metadata, title: withPrefix(page.prefix, metadata.title), url: `${PAGE_ORIGIN}${match.path}` };
    }

    if (page.kind === "place") {
      // Never ask Bannergress for something that isn't a place id (see banner-id.mjs).
      if (!isBannergressBannerId(params.placeId)) {
        return base;
      }
      const place = await fetchJson(`${BANNERGRESS_API_ORIGIN}/places/${encodeURIComponent(params.placeId)}`, 6 * 60 * 60 * 1000, slimPlace);
      const name = normalizeText(place?.longName) || normalizeText(place?.shortName);
      if (place === null || name === "") {
        return base;
      }
      const count = toFiniteNumber(place.numberOfBanners);
      const where = normalizeText(place.formattedAddress) || name;
      const description = page.prefix
        ? `${base.description} In ${where}.`
        : count === null
          ? `Ingress mission banners in ${where}.`
          : `${Math.trunc(count)} Ingress mission ${count === 1 ? "banner" : "banners"} in ${where}.`;
      return { ...base, title: page.prefix ? withPrefix(page.prefix, name) : `Banners in ${name}`, description };
    }

    if (page.kind === "plan") {
      const data = await loadPlanPreview(params.planId);
      if (data === null) return base;
      const { plan, banners, pictures } = data;
      const items = Array.isArray(plan.items) ? plan.items.filter(isPlainObject) : [];
      const done = items.filter((item) => item.done === true).length;
      const titles = banners.map((banner) => normalizeText(banner.title)).filter(Boolean);
      const parts = [
        `${items.length} ${items.length === 1 ? "mission" : "missions"} planned`,
        done ? `${done} done` : "",
        titles.length ? `from ${titles.join(", ")}${(toFiniteNumber(plan.bannerCount) ?? 0) > titles.length ? " and more" : ""}` : "",
      ].filter(Boolean);
      // Never put the edit capability in the subordinate image URL.
      const viewId = plan.readOnly === true ? params.planId : normalizeText(plan.viewId);
      const collage = PLAN_ID.test(viewId) && await renderPlanImage(pictures);
      return {
        ...base,
        title: normalizeText(plan.title) || base.title,
        description: `Mission Day plan: ${parts.join(", ")}.${plan.readOnly === true ? " View only." : ""}`,
        image: collage
          ? `${SITE_ORIGIN}${PLAN_IMAGE_PREFIX}${viewId}.jpg`
          : pictures[0] ?? base.image,
        imageDetails: collage ? {
          width: PLAN_IMAGE_WIDTH,
          height: PLAN_IMAGE_HEIGHT,
          alt: "Banner artwork from this Mission Day plan",
          mimeType: "image/jpeg",
        } : undefined,
      };
    }

    return base;
  }

  // The page's own title and our card, without any lookup.
  function genericPreview(requestUrl: string): BannerMetadata | null {
    const match = matchPage(requestUrl);
    return match === null ? null : { ...staticPreview(match), type: "website" };
  }

  async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" });
      response.end();
      return;
    }

    const path = (request.url ?? "").split("?", 1)[0];
    if (path.startsWith(PLAN_IMAGE_PREFIX)) {
      const imageMatch = PLAN_IMAGE_NAME.exec(path.slice(PLAN_IMAGE_PREFIX.length));
      if (imageMatch) {
        await sendPlanImage(imageMatch[1], response, request);
      } else {
        response.writeHead(404, { "Cache-Control": "no-store" });
        response.end();
      }
      return;
    }

    const html = await loadIndexHtml();

    if (html === null) {
      sendHtml(response, request, "OpenBanners shell not found.", 500);
      return;
    }

    // A path no page knows: still the SPA shell (it shows "Page not found"
    // with the menu), but with status 404 and noindex.
    if (!isKnownPath(request.url ?? "/")) {
      sendHtml(response, request, notFoundHtml(html), 404);
      return;
    }

    // Wait at most browserWaitMs (bots: botWaitMs) for the lookups, then send
    // the page's generic preview; the lookup goes on and fills the cache.
    const requestUrl = request.url ?? "/";
    const lookup = previewFor(requestUrl);
    lookup.catch(() => {});
    const waitMs = isPreviewBot(request.headers["user-agent"]) ? botWaitMs : browserWaitMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"timeout">((resolveDeadline) => {
      timer = setTimeout(() => resolveDeadline("timeout"), waitMs);
    });
    const outcome = await Promise.race([lookup, deadline]);
    clearTimeout(timer);
    const preview = outcome === "timeout" ? genericPreview(requestUrl) : outcome;
    if (preview?.notFound) {
      // The app shows "This banner doesn't exist"; search engines drop it.
      sendHtml(response, request, notFoundHtml(injectMetadata(html, preview)), 404);
      return;
    }
    sendHtml(response, request, preview === null ? html : injectMetadata(html, preview));
  }

  const server: Server = createServer((request, response) => {
    handleRequest(request, response).catch(() => {
      if (!response.headersSent) {
        response.writeHead(500);
      }
      response.end();
    });
  });

  return {
    server,
    async listen(port = DEFAULT_PORT, host = "127.0.0.1"): Promise<AddressInfo> {
      await new Promise<void>((resolveListen, reject) => {
        const onError = (error: Error) => reject(error);
        server.once("error", onError);
        server.listen(port, host, () => {
          server.off("error", onError);
          resolveListen();
        });
      });
      return server.address() as AddressInfo;
    },
    async close(): Promise<void> {
      if (!server.listening) {
        return;
      }
      await new Promise<void>((resolveClose, reject) => {
        server.close((error) => error ? reject(error) : resolveClose());
      });
    },
  };
}

const isMain = process.argv[1]
  && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const bannerMeta = createBannerMetaServer();
  await bannerMeta.listen(DEFAULT_PORT, "127.0.0.1");
  process.stdout.write(`Banner metadata listening on 127.0.0.1:${DEFAULT_PORT}\n`);

  const shutdown = async () => {
    await bannerMeta.close();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
