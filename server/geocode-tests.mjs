import assert from "node:assert/strict";
import { test } from "node:test";
import { createGeocoder, MIN_INTERVAL_MS, normalizeGeocodeQuery, USER_AGENT } from "./geocode.mjs";
import { createPassphraseService } from "./passphrases.mjs";
import { DatabaseSync } from "node:sqlite";

function fakeClock() {
  let time = 1_000_000;
  const waits = [];
  return {
    now: () => time,
    sleep: async (ms) => {
      waits.push(ms);
      time += ms;
    },
    advance: (ms) => {
      time += ms;
    },
    waits,
  };
}

function fakeNominatim(answers = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const q = new URL(url).searchParams.get("q");
    calls.push({ url: String(url), q, headers: options.headers });
    const answer = answers[q] ?? [];
    return { ok: true, status: 200, json: async () => answer };
  };
  return { fetchImpl, calls };
}

const NEW_YORK = [{ lat: "40.71", lon: "-74.00", name: "New York", display_name: "New York, United States", addresstype: "city" }];

test("normalizes the search text", () => {
  assert.equal(normalizeGeocodeQuery("  São   Paulo "), "são paulo");
});

test("asks Nominatim with an identifying User-Agent and returns one result", async () => {
  const clock = fakeClock();
  const { fetchImpl, calls } = fakeNominatim({ nyc: NEW_YORK });
  const geocoder = createGeocoder({ fetchImpl, now: clock.now, sleep: clock.sleep });
  const { result } = await geocoder.lookup("NYC");
  assert.deepEqual(result, { name: "New York", displayName: "New York, United States", kind: "city", latitude: 40.71, longitude: -74 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers["User-Agent"], USER_AGENT);
  assert.match(calls[0].url, /format=jsonv2/);
  assert.match(calls[0].url, /limit=1/);
});

test("caches answers, also when nothing was found", async () => {
  const clock = fakeClock();
  const { fetchImpl, calls } = fakeNominatim({ nyc: NEW_YORK });
  const geocoder = createGeocoder({ fetchImpl, now: clock.now, sleep: clock.sleep });
  await geocoder.lookup("nyc");
  await geocoder.lookup(" NYC ");
  assert.deepEqual(await geocoder.lookup("qqqxx"), { result: null });
  assert.deepEqual(await geocoder.lookup("qqqxx"), { result: null });
  assert.equal(calls.length, 2);
});

test("never sends more than one request per second for the whole site", async () => {
  const clock = fakeClock();
  const { fetchImpl, calls } = fakeNominatim({});
  const geocoder = createGeocoder({ fetchImpl, now: clock.now, sleep: clock.sleep });
  await Promise.all(["aaa", "bbb", "ccc"].map((q) => geocoder.lookup(q)));
  assert.equal(calls.length, 3);
  assert.deepEqual(clock.waits, [MIN_INTERVAL_MS, MIN_INTERVAL_MS]);
});

test("one request for the same text looked up at the same time", async () => {
  const clock = fakeClock();
  const { fetchImpl, calls } = fakeNominatim({ nyc: NEW_YORK });
  const geocoder = createGeocoder({ fetchImpl, now: clock.now, sleep: clock.sleep });
  await Promise.all([geocoder.lookup("nyc"), geocoder.lookup("nyc")]);
  assert.equal(calls.length, 1);
});

test("refuses too short or too long texts and too many waiting lookups", async () => {
  const geocoder = createGeocoder({ fetchImpl: async () => new Promise(() => {}), sleep: async () => {} });
  await assert.rejects(geocoder.lookup("ab"), { status: 400 });
  await assert.rejects(geocoder.lookup("x".repeat(101)), { status: 400 });
  for (let index = 0; index < 20; index += 1) {
    geocoder.lookup(`query ${index}`).catch(() => {});
  }
  await assert.rejects(geocoder.lookup("one more"), { status: 503 });
});

test("the passphrase service answers GET /geocode/<text>", async () => {
  const clock = fakeClock();
  const { fetchImpl } = fakeNominatim({ "den haag": NEW_YORK });
  const geocoder = createGeocoder({ fetchImpl, now: clock.now, sleep: clock.sleep });
  const service = createPassphraseService({ db: new DatabaseSync(":memory:"), geocoder, i18nSource: { keys: { singular: [], plural: [] }, locales: {} } });
  const answer = await service.handle("GET", "/geocode/den%20haag", {}, null);
  assert.equal(answer.result.name, "New York");
  await assert.rejects(service.handle("GET", "/geocode/ab", {}, null), { status: 400 });
});
