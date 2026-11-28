import sharp from "sharp";

export const PLAN_IMAGE_WIDTH = 1200;
export const PLAN_IMAGE_HEIGHT = 630;
export const MAX_PREVIEW_BANNERS = 3;
const MAX_OUTPUT_BYTES = 280_000;
const MAX_INPUT_BYTES = 5 * 1024 * 1024;
const MAX_INPUT_PIXELS = 16_000_000;
const MAX_CACHED_IMAGES = 64;
const MAX_ACTIVE_IMAGES = 4;
const PICTURE_TIMEOUT_MS = 2_500;
const MARGIN = 32;
const GAP = 16;

// Only Bannergress-hosted banner artwork (or its known Google image host).
// Never follow redirects or decode a non-raster input in this server process.
function allowedPicture(value: string): boolean {
  try {
    const url = new URL(value);
    return !url.username && !url.password && (
      (url.origin === "https://api.bannergress.com" && url.pathname.startsWith("/bnrs/pictures/"))
      || url.origin === "https://lh3.googleusercontent.com"
    );
  } catch {
    return false;
  }
}

function isRaster(bytes: Buffer): boolean {
  return (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    || bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
    || (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP");
}

async function loadPicture(url: string, fetchImpl: typeof fetch): Promise<Buffer | null> {
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: "image/jpeg, image/png, image/webp", "User-Agent": "OpenBannersMeta/2.0" },
      redirect: "error",
      signal: AbortSignal.timeout(PICTURE_TIMEOUT_MS),
    });
    if (response.body === null) {
      return null;
    }
    const reader = response.body.getReader();
    try {
      if (response.status !== 200 || Number(response.headers.get("content-length")) > MAX_INPUT_BYTES) {
        return null;
      }
      const chunks: Uint8Array[] = [];
      let length = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > MAX_INPUT_BYTES) return null;
        chunks.push(value);
      }
      const bytes = Buffer.concat(chunks, length);
      return isRaster(bytes) ? bytes : null;
    } finally {
      await reader.cancel().catch(() => {});
    }
  } catch {
    return null;
  }
}

async function renderCollage(urls: string[], fetchImpl: typeof fetch) {
  const sources = await Promise.all(urls.map((url) => loadPicture(url, fetchImpl)));
  const tiles: Buffer[] = [];
  for (const bytes of sources) {
    if (!bytes) continue;
    try {
      tiles.push(await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS })
        .autoOrient()
        .resize(PLAN_IMAGE_WIDTH, PLAN_IMAGE_HEIGHT, { fit: "inside", withoutEnlargement: true })
        .png()
        .toBuffer());
    } catch {
      // One broken or oversized picture need not hide the other banners.
    }
  }
  if (tiles.length < 2) return null;

  const width = Math.floor((PLAN_IMAGE_WIDTH - 2 * MARGIN - (tiles.length - 1) * GAP) / tiles.length);
  const height = PLAN_IMAGE_HEIGHT - 2 * MARGIN;
  const panels = await Promise.all(tiles.map(async (tile, index) => ({
    input: await sharp(tile).resize(width, height, { fit: "contain", background: "#262632" }).png().toBuffer(),
    left: MARGIN + index * (width + GAP),
    top: MARGIN,
  })));
  const card = sharp({ create: { width: PLAN_IMAGE_WIDTH, height: PLAN_IMAGE_HEIGHT, channels: 3, background: "#16161c" } })
    .composite(panels);
  // Keep the payload small enough for chat preview fetchers even with busy art.
  for (const quality of [82, 60, 40]) {
    const image = await card.clone().jpeg({ quality, mozjpeg: true }).toBuffer();
    if (image.length <= MAX_OUTPUT_BYTES) return { image, complete: tiles.length === urls.length };
  }
  return null;
}

export function createPlanImageRenderer(fetchImpl: typeof fetch, now: () => number) {
  const cache = new Map<string, { image: Buffer; validUntil: number }>();
  const inFlight = new Map<string, Promise<Buffer | null>>();

  return async (pictures: string[]): Promise<Buffer | null> => {
    const urls = [...new Set(pictures.filter(allowedPicture))].slice(0, MAX_PREVIEW_BANNERS);
    if (urls.length < 2) return null;
    // Only public artwork URLs go in this cache, never plan ids or content.
    const key = JSON.stringify(urls);
    const cached = cache.get(key);
    if (cached && cached.validUntil > now()) return cached.image;
    const pending = inFlight.get(key);
    if (pending) return pending;
    if (inFlight.size >= MAX_ACTIVE_IMAGES) return null;

    const render = renderCollage(urls, fetchImpl).then((result) => {
      if (result) {
        cache.delete(key);
        // Keep a partial collage long enough for the image GET that follows the
        // HTML request, but retry a failed source sooner than a complete render.
        cache.set(key, { image: result.image, validUntil: now() + (result.complete ? 15 * 60_000 : 30_000) });
        while (cache.size > MAX_CACHED_IMAGES) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined) break;
          cache.delete(oldest);
        }
      }
      return result?.image ?? null;
    }).catch(() => null).finally(() => inFlight.delete(key));
    inFlight.set(key, render);
    return render;
  };
}
