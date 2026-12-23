import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import { isBannergressBannerId } from "./banner-id.mjs";

import {
  bannerIdFromRequestUrl,
  BOT_WAIT_MS,
  BROWSER_WAIT_MS,
  buildDescription,
  createBannerMetaServer,
  escapeHtml,
  isPreviewBot,
  slimBanner,
  slimPlan,
} from "./banner-meta.mts";

const shellHtml = [
  "<!DOCTYPE html>",
  "<html><head>",
  "<title>OpenBanners</title>",
  "<meta name=\"description\" content=\"An open-source front-end for banners\" />",
  "<meta property=\"og:type\" content=\"website\" />",
  "<meta property=\"og:title\" content=\"OpenBanners\" />",
  "<meta property=\"og:description\" content=\"An open-source front-end for banners\" />",
  "<meta property=\"og:url\" content=\"https://openbanners.org/\" />",
  "<meta property=\"og:image\" content=\"https://openbanners.org/logo512.png\" />",
  "<meta name=\"twitter:title\" content=\"OpenBanners\" />",
  "<meta name=\"twitter:description\" content=\"An open-source front-end for banners\" />",
  "<meta name=\"twitter:image\" content=\"https://openbanners.org/logo512.png\" />",
  "<link rel=\"canonical\" href=\"https://openbanners.org/\" />",
  "</head><body><div id=\"root\"></div></body></html>",
].join("\n");

const exampleBanner = {
  id: "nice-banner-1234",
  title: "Rock & Roll <Tour> $& 'quoted'",
  numberOfMissions: 18,
  lengthMeters: 4567,
  formattedAddress: "Enschede, Netherlands",
  picture: "/bnrs/pictures/abc",
};

async function startServer(
  t: test.TestContext,
  fetchImpl: typeof fetch,
  now?: () => number,
  waits: { browserWaitMs?: number; botWaitMs?: number } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), "banner-meta-"));
  const indexHtmlPath = join(directory, "index.html");
  await writeFile(indexHtmlPath, shellHtml);
  const bannerMeta = createBannerMetaServer({ indexHtmlPath, fetchImpl, now, ...waits });
  const address = await bannerMeta.listen(0);
  t.after(() => bannerMeta.close());
  return `http://127.0.0.1:${address.port}`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("parses banner ids like the PHP renderer did", () => {
  assert.equal(bannerIdFromRequestUrl("/banner/abc-123"), "abc-123");
  assert.equal(bannerIdFromRequestUrl("/banner/abc%20def?x=1#y"), "abc def");
  assert.equal(bannerIdFromRequestUrl("/banner/"), null);
  assert.equal(bannerIdFromRequestUrl("/banner/a/b"), null);
  assert.equal(bannerIdFromRequestUrl("/other/abc"), null);
  assert.equal(bannerIdFromRequestUrl("/banner/%E0%A4%A"), null);
  assert.equal(bannerIdFromRequestUrl(`/banner/${"a".repeat(201)}`), null);
});

test("builds descriptions from missions, distance and address", () => {
  assert.equal(buildDescription(exampleBanner), "18 Missions, 4.6 km, Enschede, Netherlands");
  assert.equal(buildDescription({ numberOfMissions: 1, lengthMeters: 1000 }), "1 Mission, 1 km");
  assert.equal(buildDescription({}), "An open-source front-end for banners");
});

test("escapes HTML the same way as htmlspecialchars with ENT_QUOTES", () => {
  assert.equal(escapeHtml("<a href=\"x\">'&'</a>"), "&lt;a href=&quot;x&quot;&gt;&#039;&amp;&#039;&lt;/a&gt;");
});

test("injects escaped banner metadata into the SPA shell", async (t) => {
  const requestedUrls: string[] = [];
  const baseUrl = await startServer(t, async (url) => {
    requestedUrls.push(String(url));
    return jsonResponse(exampleBanner);
  });

  const response = await fetch(`${baseUrl}/banner/nice-banner-1234`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.deepEqual(requestedUrls, ["https://api.bannergress.com/bnrs/nice-banner-1234"]);
  assert.match(html, /<title>Rock &amp; Roll &lt;Tour&gt; \$&amp; &#039;quoted&#039; \| OpenBanners<\/title>/);
  assert.match(html, /<meta property="og:type" content="article" \/>/);
  assert.match(html, /<meta property="og:url" content="https:\/\/openbanners.org\/banner\/nice-banner-1234" \/>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/openbanners.org\/banner\/nice-banner-1234" \/>/);
  assert.match(html, /<meta name="twitter:image" content="https:\/\/api.bannergress.com\/bnrs\/pictures\/abc" \/>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/api.bannergress.com\/bnrs\/pictures\/abc" \/>/);
  assert.equal(html.match(/og:image"/g)?.length, 1);
  assert.doesNotMatch(html, /logo512/);
  assert.match(html, /<meta name="description" content="18 Missions, 4.6 km, Enschede, Netherlands" \/>/);
  assert.match(html, /<div id="root"><\/div>/);
});

test("falls back to the card when the banner is unavailable, and the plain shell for unknown pages", async (t) => {
  const baseUrl = await startServer(t, async () => jsonResponse({ error: "busy" }, 503));

  const unavailableResponse = await fetch(`${baseUrl}/banner/missing-a0b0`);
  assert.equal(unavailableResponse.status, 200);
  const missing = await unavailableResponse.text();
  assert.doesNotMatch(missing, /noindex/);
  assert.match(missing, /<meta property="og:type" content="website" \/>/);
  assert.match(missing, /<meta property="og:image" content="https:\/\/openbanners.org\/og-image.png" \/>/);
  assert.doesNotMatch(missing, /logo512/);
  assert.match(missing, /<meta name="twitter:card" content="summary_large_image" \/>/);

  // Unknown pages: the plain shell (the app shows "Page not found"), 404, noindex.
  for (const path of ["/not-a-page", "/no/such/page", "/banner/x/extra"]) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 404, path);
    const html = await response.text();
    assert.match(html, /<meta name="robots" content="noindex" \/>/, path);
    assert.equal(html.replace(/\n\s*<meta name="robots" content="noindex" \/>/, ""), shellHtml, path);
  }
  // Known pages in any letter case stay 200, like React Router's routes.
  assert.equal((await fetch(`${baseUrl}/Map`)).status, 200);
});

test("a banner Bannergress doesn't know gets 404 and noindex (remembered for a few minutes)", async (t) => {
  let currentTime = 0;
  let calls = 0;
  const baseUrl = await startServer(t, async () => {
    calls += 1;
    return new Response("", { status: 404 });
  }, () => currentTime);

  for (let i = 0; i < 2; i++) {
    const response = await fetch(`${baseUrl}/banner/this-does-not-exist-dead`);
    assert.equal(response.status, 404);
    const html = await response.text();
    assert.match(html, /<meta name="robots" content="noindex" \/>/);
    assert.match(html, /<title>Banner not found \| OpenBanners<\/title>/);
    assert.match(html, /<meta property="og:image" content="https:\/\/openbanners.org\/og-image.png" \/>/);
  }
  assert.equal(calls, 1);
  currentTime = 6 * 60 * 1000;
  assert.equal((await fetch(`${baseUrl}/banner/this-does-not-exist-dead`)).status, 404);
  assert.equal(calls, 2);
});

test("scanner paths never reach Bannergress (its fail2ban blocked us for /bnrs/.env)", async (t) => {
  const requested: string[] = [];
  const baseUrl = await startServer(t, async (input) => {
    requested.push(String(input));
    return jsonResponse({ id: "x" });
  });

  for (const path of [
    "/banner/.env", "/banner/.env.production", "/banner/%2Eenv", "/banner/.git%2Fconfig", "/banner/phpinfo.php",
    "/banner/docker-compose.yml", "/banner/2027-..", "/banner/wp-login.php", "/browse/.env", "/together/.env",
    "/lists/together/phpinfo.php", "/bannerguiderwithoutlocation/.env",
  ]) {
    const response = await fetch(`${baseUrl}${path}`, { headers: { "User-Agent": "Googlebot/2.1" } });
    await response.text();
    if (path.startsWith("/banner/")) {
      assert.equal(response.status, 404, path);
    }
  }
  assert.deepEqual(requested, []);
});

test("isBannergressBannerId accepts real ids in any script and rejects scanner paths", () => {
  for (const id of ["nice-banner-1234", "鸡架-e631", "frog-wall-borås-400-år-2802", "2%-x-0000".replace("%", ""), "たんたんタヌキの-ea19", "13magnus-reawakens-ljubljana-c724", "-abcd", "ⓐⓑ-1234"]) {
    assert.ok(isBannergressBannerId(id), id);
  }
  for (const id of [".env", ".env.production", "api/.env", ".git/config", "phpinfo.php", "2027-..", "wp-login.php", "Dockerfile", "info", "banner-ABCD", "a--b-1234", "-x-1234", "x-1234 ", "--abcd", "-abc", "-abcde", "abcd", "x²-1234", "", "x".repeat(200) + "-1234", null, 42]) {
    assert.equal(isBannergressBannerId(id as string), false, String(id));
  }
});

test("a banner whose title is only emoji (empty slug prefix, id \"-abcd\") still gets its preview", async (t) => {
  const requested: string[] = [];
  const baseUrl = await startServer(t, async (input) => {
    requested.push(String(input));
    return jsonResponse({ id: "-abcd", title: "🎉", picture: "/bnrs/pictures/party" });
  });

  const response = await fetch(`${baseUrl}/banner/-abcd`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.doesNotMatch(html, /noindex/);
  assert.match(html, /<meta property="og:url" content="https:\/\/openbanners.org\/banner\/-abcd" \/>/);
  assert.deepEqual(requested, ["https://api.bannergress.com/bnrs/-abcd"]);
});

test("every page gets its own title and the site's 1200x630 card, never the old logo", async (t) => {
  const baseUrl = await startServer(t, async () => jsonResponse({ error: "nope" }, 404));
  for (const [path, title] of [
    ["/", "OpenBanners"],
    ["/planner", "Mission Day planner | OpenBanners"],
    ["/agent/Some%20Agent", "Banners by Some Agent | OpenBanners"],
    ["/search/caf%C3%A9", "“café” – banner search | OpenBanners"],
    ["/map", "Banner map | OpenBanners"],
  ]) {
    const html = await fetch(`${baseUrl}${path}`).then((response) => response.text());
    assert.match(html, new RegExp(`<title>${title}</title>`), path);
    assert.doesNotMatch(html, /logo512/, path);
    assert.equal(html.match(/property="og:image"/g)?.length, 1, path);
    assert.match(html, /<meta property="og:image" content="https:\/\/openbanners.org\/og-image.png" \/>/, path);
    assert.match(html, /<meta property="og:image:width" content="1200" \/>/, path);
    assert.match(html, /<meta property="og:image:height" content="630" \/>/, path);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image" \/>/, path);
    assert.match(html, /<meta property="og:type" content="website" \/>/, path);
  }
});

test("places and plans are looked up for their preview", async (t) => {
  const requested: string[] = [];
  const baseUrl = await startServer(t, async (url) => {
    requested.push(String(url));
    if (String(url).endsWith("/places/amsterdam-ae67")) {
      return jsonResponse({ id: "amsterdam-ae67", longName: "Amsterdam", formattedAddress: "Amsterdam, Netherlands", numberOfBanners: 127 });
    }
    if (String(url).endsWith("/plans/PlanPlanPlanPlanPlan12")) {
      return jsonResponse({ id: "PlanPlanPlanPlanPlan12", title: "MD Paris", banners: ["nice-banner-1234"], items: [{ done: true }, { done: false }, {}], readOnly: true });
    }
    return jsonResponse(exampleBanner);
  });

  const place = await fetch(`${baseUrl}/browse/amsterdam-ae67`).then((response) => response.text());
  assert.match(place, /<title>Banners in Amsterdam \| OpenBanners<\/title>/);
  assert.match(place, /content="127 Ingress mission banners in Amsterdam, Netherlands."/);

  const together = await fetch(`${baseUrl}/together/amsterdam-ae67`).then((response) => response.text());
  assert.match(together, /<title>Banner Together: Amsterdam \| OpenBanners<\/title>/);

  const plan = await fetch(`${baseUrl}/planner/PlanPlanPlanPlanPlan12`).then((response) => response.text());
  assert.match(plan, /<title>MD Paris \| OpenBanners<\/title>/);
  assert.match(plan, /Mission Day plan: 3 missions planned, 1 done, from Rock &amp; Roll &lt;Tour&gt; \$&amp; &#039;quoted&#039;. View only./);
  // The banner's picture, without our card's size.
  assert.match(plan, /og:image" content="https:\/\/api.bannergress.com\/bnrs\/pictures\/abc"/);
  assert.doesNotMatch(plan, /og:image:width/);
  assert.ok(requested.includes("http://127.0.0.1:8789/_openbanners/passphrases/v1/plans/PlanPlanPlanPlanPlan12"));

  const guider = await fetch(`${baseUrl}/bannerguiderwithoutlocation/nice-banner-1234`).then((response) => response.text());
  assert.match(guider, /<title>BannerGuider: Rock/);
  assert.match(guider, /og:url" content="https:\/\/openbanners.org\/bannerguiderwithoutlocation\/nice-banner-1234"/);
});

test("serves fresh cache, then stale cache when Bannergress fails", async (t) => {
  let currentTime = 0;
  let calls = 0;
  const baseUrl = await startServer(t, async () => {
    calls += 1;
    if (calls === 1) {
      return jsonResponse(exampleBanner);
    }
    throw new Error("network down");
  }, () => currentTime);

  await fetch(`${baseUrl}/banner/nice-banner-1234`).then((response) => response.text());
  currentTime = 60 * 1000;
  const cached = await fetch(`${baseUrl}/banner/nice-banner-1234`).then((response) => response.text());
  assert.equal(calls, 1);
  assert.match(cached, /og:type" content="article"/);

  currentTime = 16 * 60 * 1000;
  const stale = await fetch(`${baseUrl}/banner/nice-banner-1234`).then((response) => response.text());
  assert.equal(calls, 2);
  assert.match(stale, /og:type" content="article"/);
});

test("answers HEAD without a body and rejects other methods", async (t) => {
  const baseUrl = await startServer(t, async () => jsonResponse(exampleBanner));

  const head = await fetch(`${baseUrl}/banner/nice-banner-1234`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");

  const post = await fetch(`${baseUrl}/banner/nice-banner-1234`, { method: "POST" });
  assert.equal(post.status, 405);
});

const TELEGRAM_BOT_UA = "TelegramBot (like TwitterBot)";
const TELEGRAM_ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UQ1A.240205.004; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.6723.107 Mobile Safari/537.36 Telegram-Android/11.4.2 (Google Pixel 7; Android 14; SDK 34; AVERAGE)";
const sleep = (ms: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

test("link-preview bots are recognised, people's browsers (also in-app ones) are not", () => {
  assert.equal(BROWSER_WAIT_MS, 1_500);
  assert.equal(BOT_WAIT_MS, 5_000);
  for (const ua of [
    TELEGRAM_BOT_UA,
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "Twitterbot/1.0",
    "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    "WhatsApp/2.23.20.0 A",
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)",
  ]) {
    assert.equal(isPreviewBot(ua), true, ua);
  }
  for (const ua of [
    TELEGRAM_ANDROID_UA,
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
    "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36 Line/14.1.0",
    undefined,
  ]) {
    assert.equal(isPreviewBot(ua), false, String(ua));
  }
});

test("slow Bannergress: browsers get the page after the short wait, bots wait for the banner, the lookup fills the cache", async (t) => {
  let calls = 0;
  const baseUrl = await startServer(t, async () => {
    calls += 1;
    await sleep(400);
    return jsonResponse(exampleBanner);
  }, undefined, { browserWaitMs: 100, botWaitMs: 2_000 });

  let started = Date.now();
  const quick = await fetch(`${baseUrl}/banner/nice-banner-1234`, { headers: { "User-Agent": TELEGRAM_ANDROID_UA } });
  const quickHtml = await quick.text();
  const quickMs = Date.now() - started;
  assert.equal(quick.status, 200);
  assert.ok(quickMs < 350, `browser waited ${quickMs} ms`);
  assert.match(quickHtml, /og:image" content="https:\/\/openbanners.org\/og-image.png"/);
  assert.match(quickHtml, /og:type" content="website"/);

  // A bot asking at the same time shares the lookup and gets the banner.
  started = Date.now();
  const botHtml = await fetch(`${baseUrl}/banner/nice-banner-1234`, { headers: { "User-Agent": TELEGRAM_BOT_UA } }).then((response) => response.text());
  assert.ok(Date.now() - started < 1_000);
  assert.match(botHtml, /og:image" content="https:\/\/api.bannergress.com\/bnrs\/pictures\/abc"/);
  assert.match(botHtml, /og:type" content="article"/);
  assert.equal(calls, 1);

  // The next visitor gets the banner's preview straight from the cache.
  const cachedHtml = await fetch(`${baseUrl}/banner/nice-banner-1234`).then((response) => response.text());
  assert.match(cachedHtml, /og:type" content="article"/);
  assert.equal(calls, 1);
});

test("a bot gets the generic preview when Bannergress takes longer than the bot wait", async (t) => {
  const baseUrl = await startServer(t, async (_url, init) => {
    await sleep(1_000);
    if (init?.signal?.aborted) {
      throw new Error("aborted");
    }
    return jsonResponse(exampleBanner);
  }, undefined, { browserWaitMs: 50, botWaitMs: 200 });

  const started = Date.now();
  const response = await fetch(`${baseUrl}/banner/nice-banner-1234`, { headers: { "User-Agent": TELEGRAM_BOT_UA } });
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.ok(Date.now() - started < 700);
  assert.match(html, /og:image" content="https:\/\/openbanners.org\/og-image.png"/);
});

test("stale while revalidate: an expired copy answers at once while Bannergress hangs", async (t) => {
  let currentTime = 0;
  let calls = 0;
  const baseUrl = await startServer(t, async () => {
    calls += 1;
    if (calls === 1) {
      return jsonResponse(exampleBanner);
    }
    await sleep(2_000);
    return jsonResponse({ ...exampleBanner, title: "Renamed" });
  }, () => currentTime, { browserWaitMs: 1_000, botWaitMs: 1_000 });

  await fetch(`${baseUrl}/banner/nice-banner-1234`).then((response) => response.text());
  currentTime = 16 * 60 * 1000;
  const started = Date.now();
  const stale = await fetch(`${baseUrl}/banner/nice-banner-1234`, { headers: { "User-Agent": TELEGRAM_BOT_UA } }).then((response) => response.text());
  assert.ok(Date.now() - started < 500);
  assert.match(stale, /og:type" content="article"/);
  assert.match(stale, /Rock &amp; Roll/);
  assert.equal(calls, 2);
});

test("the preview cache keeps only the preview fields of a banner", () => {
  const missions = Array.from({ length: 300 }, (_, index) => ({
    id: `m${index}`,
    title: `Mission ${index}`,
    steps: Array.from({ length: 6 }, () => ({ poi: { title: "A portal with a long name", latitude: 52.1, longitude: 5.1 } })),
  }));
  const full = {
    id: "big-1234",
    title: "x".repeat(2000),
    picture: "https://lh3.googleusercontent.com/abc",
    numberOfMissions: 300,
    lengthMeters: 12345,
    formattedAddress: "Utrecht, Netherlands",
    missions,
  };
  const slim = slimBanner(full);
  assert.deepEqual(Object.keys(slim).sort(), ["formattedAddress", "id", "lengthMeters", "numberOfMissions", "picture", "title"]);
  assert.equal((slim.title as string).length, 500);
  assert.ok(JSON.stringify(full).length > 50_000);
  assert.ok(JSON.stringify(slim).length < 1_000);
  assert.equal(buildDescription(slim), "300 Missions, 12.3 km, Utrecht, Netherlands");
});

test("the preview cache keeps only what a plan preview counts", () => {
  const slim = slimPlan({
    title: "Day out",
    readOnly: true,
    viewId: "mock-view",
    secret: "should not be kept",
    items: [{ done: true, notes: "n".repeat(5000) }, { done: false }, "junk"],
    banners: ["a", "b", "c", "d", "e"],
  });
  assert.deepEqual(slim, {
    title: "Day out",
    readOnly: true,
    viewId: "mock-view",
    items: [{ done: true }, { done: false }, { done: false }],
    banners: ["a", "b", "c"],
    bannerCount: 5,
  });
});

const previewAgents = ["TelegramBot (like TwitterBot)", "WhatsApp/2.24.1"];
const viewId = "SyntheticPlanView00001";
const editId = "SyntheticPlanEdit00001";
const singleId = "SyntheticPlanView00002";
const imagePath = `/_openbanners/plan-preview/${viewId}.jpg`;

async function createArtwork(background: string) {
  return sharp({ create: { width: 480, height: 240, channels: 3, background } }).png().toBuffer();
}

function imageUrl(html: string) {
  const matches = [...html.matchAll(/<meta property="og:image" content="([^"]+)"/g)];
  assert.equal(matches.length, 1);
  return new URL(matches[0][1]);
}

test("Telegram and WhatsApp get an ordered raster collage for edit and read-only plan links", async (t) => {
  const red = await createArtwork("red");
  const blue = await createArtwork("blue");
  const green = await createArtwork("lime");
  let now = 0;
  let pictureRequests = 0;
  let deleted = false;
  const base = await startServer(t, async (url, options) => {
    const { pathname } = new URL(String(url));
    switch (pathname.split("/").at(-1)) {
      case viewId:
      case editId:
        return deleted ? jsonResponse({}, 404) : jsonResponse({
          title: "Synthetic walk", viewId, readOnly: pathname.endsWith(viewId),
          banners: ["mock-red-a001", "mock-blue-a002", "mock-green-a003", "outside-preview-budget-a004"], items: [{ done: true }, {}],
        });
      case "mock-red-a001":
      case "mock-blue-a002":
      case "mock-green-a003": {
        const id = pathname.split("/").at(-1)!;
        return jsonResponse({ id, title: id, picture: `/bnrs/pictures/art-${id}` });
      }
      case "art-mock-red-a001":
      case "art-mock-blue-a002":
      case "art-mock-green-a003": {
        assert.equal(options?.redirect, "error");
        pictureRequests++;
        return new Response(pathname.includes("-red-") ? red : pathname.includes("-blue-") ? blue : green);
      }
      default:
        assert.fail(`Unexpected upstream request: ${url}`);
    }
  }, () => now);

  for (const agent of previewAgents) {
    const headers = { "User-Agent": agent };
    for (const id of [viewId, editId]) {
      const response = await fetch(`${base}/planner/${id}`, { headers });
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.match(html, /og:title" content="Synthetic walk"/);
      assert.match(html, /2 missions planned, 1 done, from mock-red-a001, mock-blue-a002, mock-green-a003 and more\./);
      assert.equal(html.includes("View only."), id === viewId);
      assert.match(html, new RegExp(`og:url" content="https://openbanners.org/planner/${id}"`));
      assert.match(html, /og:image:width" content="1200"/);
      assert.match(html, /og:image:height" content="630"/);
      assert.match(html, /og:image:type" content="image\/jpeg"/);
      const url = imageUrl(html);
      assert.equal(url.href, `https://openbanners.org${imagePath}`);
      assert.ok(html.includes(`name="twitter:image" content="${url.href}"`));

      const image = await fetch(`${base}${url.pathname}`, { headers });
      assert.equal(image.status, 200);
      assert.equal(image.headers.get("content-type"), "image/jpeg");
      assert.equal(image.headers.get("cache-control"), "private, no-store");
      const bytes = Buffer.from(await image.arrayBuffer());
      assert.equal(Number(image.headers.get("content-length")), bytes.length);
      assert.ok(bytes.length < 280_000);
      const { format, width, height } = await sharp(bytes).metadata();
      assert.deepEqual({ format, width, height }, { format: "jpeg", width: 1200, height: 630 });
      const pixels = await sharp(bytes).removeAlpha().raw().toBuffer();
      for (const [x, channel] of [[210, 0], [600, 2], [990, 1]]) {
        const rgb = pixels.subarray((315 * width! + x) * 3, (315 * width! + x) * 3 + 3);
        assert.ok(rgb[channel] > 235 && [...rgb].every((value, i) => i === channel || value < 20));
      }
      const head = await fetch(`${base}${url.pathname}`, { method: "HEAD", headers });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get("content-length"), String(bytes.length));
      assert.equal((await head.arrayBuffer()).byteLength, 0);
    }
  }
  assert.equal(pictureRequests, 3, "both crawlers reuse the same cached collage");
  assert.equal((await fetch(`${base}/_openbanners/plan-preview/${editId}.jpg`)).status, 404);
  deleted = true;
  now += 60_001;
  assert.equal((await fetch(`${base}${imagePath}`)).status, 404, "deleted plans no longer serve a cached image");
});

test("Telegram and WhatsApp retain the original single-banner image", async (t) => {
  const red = await createArtwork("red");
  let artworkFetches = 0;
  const base = await startServer(t, async (url) => {
    const { pathname } = new URL(String(url));
    if (pathname.endsWith(`/plans/${singleId}`)) return jsonResponse({ title: "Synthetic single", banners: ["mock-red-a001"], items: [], readOnly: true });
    if (pathname === "/bnrs/mock-red-a001") return jsonResponse({ id: "mock-red-a001", title: "Scarlet banner", picture: "/bnrs/pictures/art-red" });
    artworkFetches++;
    return new Response(red, { headers: { "Content-Type": "image/png" } });
  });
  for (const agent of previewAgents) {
    const response = await fetch(`${base}/planner/${singleId}`, { headers: { "User-Agent": agent } });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /og:title" content="Synthetic single"/);
    assert.doesNotMatch(html, /og:image:width/);
    assert.equal(imageUrl(html).href, "https://api.bannergress.com/bnrs/pictures/art-red");
  }
  assert.equal(artworkFetches, 0, "the original single image is fetched directly by chat clients, not recomposed");
});

test("a failed picture falls back to existing artwork, and an unknown image is not the SPA shell", async (t) => {
  const red = await createArtwork("red");
  const base = await startServer(t, async (url) => {
    const { pathname } = new URL(String(url));
    if (pathname.endsWith(`/plans/${viewId}`)) return jsonResponse({ banners: ["mock-red-a001", "mock-missing-a005", "mock-other-a006"], readOnly: true });
    if (pathname === "/bnrs/mock-red-a001") return jsonResponse({ id: "mock-red-a001", picture: "/bnrs/pictures/art-red" });
    if (pathname === "/bnrs/mock-missing-a005") return jsonResponse({ id: "mock-missing-a005", picture: "/bnrs/pictures/art-missing" });
    if (pathname === "/bnrs/mock-other-a006") return jsonResponse({ id: "mock-other-a006", picture: "https://unapproved.example/photo.png" });
    if (pathname === "/bnrs/pictures/art-red") return new Response(red);
    return jsonResponse({}, 404);
  });
  const html = await fetch(`${base}/planner/${viewId}`, { headers: { "User-Agent": previewAgents[0] } }).then((r) => r.text());
  assert.equal(imageUrl(html).href, "https://api.bannergress.com/bnrs/pictures/art-red");
  for (const path of [imagePath, "/_openbanners/plan-preview/invalid.jpg"]) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 404);
    assert.equal(await response.text(), "");
  }
});
