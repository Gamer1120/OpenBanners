import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createPassphraseService, NO_WAIT_FROM, noWaitPolicy, openDatabase, PENDING_DAYS } from "./passphrases.mjs";

const DAY = 24 * 60 * 60 * 1000;
const token = (sub) => `x.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.y`;

// Bannergress stand-in: two users, one of them the verified author "Maker";
// mission authors are only sent with a login, as on Bannergress.
function setup({ verified = { alice: null, maker: "Maker" }, unlimitedAgents = [], start = Date.UTC(2026, 9, 22) } = {}) {
  let clock = start;
  const banner = (auth) => ({
    id: "b1-aaaa",
    title: "Banner One",
    missions: {
      0: { id: "m1", author: auth ? { name: "Maker" } : undefined, steps: [{ objective: "hack", poi: { id: "p1" } }, { objective: "enterPassphrase", poi: { id: "p2" } }] },
      1: { id: "m2", author: auth ? { name: "Maker" } : undefined, steps: [{ objective: "enterPassphrase", poi: { id: "p3" } }] },
    },
  });
  const fetchImpl = async (url, { headers = {} } = {}) => {
    const sub = headers.Authorization ? JSON.parse(Buffer.from(headers.Authorization.split(".")[1], "base64url")).sub : null;
    if (url.endsWith("/user")) {
      return sub ? { ok: true, status: 200, json: async () => (verified[sub] ? { agent: { name: verified[sub] } } : {}) } : { ok: false, status: 401 };
    }
    if (url.endsWith("/bnrs/b1-aaaa")) {
      return { ok: true, status: 200, json: async () => banner(Boolean(sub)) };
    }
    return { ok: false, status: 404 };
  };
  const db = openDatabase(":memory:");
  const service = createPassphraseService({ db, fetchImpl, now: () => clock, unlimitedAgents });
  const as = (sub) => ({ authorization: `Bearer ${token(sub)}` });
  return { service, as, db, advance: (ms) => (clock += ms), setClock: (ms) => (clock = ms) };
}

test("reading is public, writing needs a login", async () => {
  const { service } = setup();
  assert.deepEqual((await service.handle("GET", "/banners/b1-aaaa", {}, null)).answers, []);
  await assert.rejects(service.handle("POST", "/banners/b1-aaaa/answers", {}, { answers: [] }), { status: 401 });
});

test("mission-number answers show as soon as a moderator approves, and can be confirmed", async () => {
  const { service, as } = setup();
  const result = await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), {
    answers: [{ missionId: "m2", stepIndex: 0, kind: "number" }],
  });
  assert.equal(result.answers[0].answer, "2");
  assert.equal(result.answers[0].status, "pending");
  assert.equal((await service.handle("GET", "/banners/b1-aaaa", {}, null)).answers[0].answer, null);
  assert.equal(service.moderation.decide(result.answers[0].id, "approve").status, "live");
  const voted = await service.handle("POST", `/answers/${result.answers[0].id}/vote`, as("bob"), { vote: "confirm" });
  assert.equal(voted.answers[0].confirms, 1);
  assert.equal(voted.answers[0].myVote, "confirm");
});

test("you can take back your own answers until someone else votes on them", async () => {
  const { service, as } = setup();
  const filled = await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), {
    answers: [{ missionId: "m1", stepIndex: 1, kind: "number" }, { missionId: "m2", stepIndex: 0, kind: "number" }],
  });
  const [first, second] = filled.ids;
  assert.ok(filled.answers.every((answer) => answer.withdrawable));
  service.moderation.decide(second, "approve");
  await service.handle("POST", `/answers/${second}/vote`, as("bob"), { vote: "confirm" });
  // bob can't take back alice's answer
  assert.equal((await service.handle("POST", "/banners/b1-aaaa/withdraw", as("bob"), { answerIds: [first] })).removed, 0);
  const after = await service.handle("POST", "/banners/b1-aaaa/withdraw", as("alice"), { answerIds: [first, second] });
  assert.equal(after.removed, 1);
  assert.deepEqual(after.answers.map((answer) => answer.id), [second]);
  assert.equal(after.answers[0].withdrawable, false);
  await assert.rejects(service.handle("POST", "/banners/b1-aaaa/withdraw", as("alice"), { answerIds: [] }), { code: "invalid_answers" });
});

test("a waypoint in review still takes other suggestions", async () => {
  const { service, as } = setup();
  await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), { answers: [{ missionId: "m1", stepIndex: 1, kind: "number" }] });
  const next = await service.handle("POST", "/banners/b1-aaaa/answers", as("bob"), {
    answers: [{ missionId: "m1", stepIndex: 1, kind: "text", text: "Blue door" }],
  });
  assert.equal(next.answers.filter((answer) => answer.status === "pending").length, 2);
});

test("other answers stay hidden for 30 days, then go live", async () => {
  const { service, as, advance } = setup();
  await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), {
    answers: [{ missionId: "m1", stepIndex: 1, kind: "text", text: "Blue door" }],
  });
  const anon = await service.handle("GET", "/banners/b1-aaaa", {}, null);
  assert.equal(anon.answers[0].status, "pending");
  assert.equal(anon.answers[0].answer, null);
  assert.equal((await service.handle("GET", "/banners/b1-aaaa", as("alice"), null)).answers[0].answer, "Blue door");
  advance(PENDING_DAYS * DAY);
  // 30 days alone isn't enough: a moderator has to approve it too.
  assert.equal((await service.handle("GET", "/banners/b1-aaaa", {}, null)).answers[0].status, "pending");
  const [waiting] = service.moderation.awaitingReview();
  assert.equal(waiting.answer, "Blue door");
  service.moderation.decide(waiting.id, "approve");
  const later = await service.handle("GET", "/banners/b1-aaaa", {}, null);
  assert.equal(later.answers[0].status, "live");
  assert.equal(later.answers[0].answer, "Blue door");
});

test("moderation: approve waits out the 30 days, publish shows now, reject deletes", async () => {
  const { service, as, advance } = setup();
  let notified = 0;
  const text = (stepIndex, missionId, value) => ({ missionId, stepIndex, kind: "text", text: value });
  await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), { answers: [text(1, "m1", "Blue"), text(0, "m2", "Red")] });
  const [first, second] = service.moderation.unnotified();
  assert.equal(service.moderation.unnotified().length, 2);
  service.moderation.markNotified(first.id);
  assert.equal(service.moderation.unnotified().length, 1);

  assert.equal(service.moderation.decide(first.id, "approve").status, "pending");
  assert.equal(service.moderation.decide(second.id, "publish").status, "live");
  advance(PENDING_DAYS * DAY);
  assert.equal(service.moderation.get(first.id).status, "pending");
  await service.handle("GET", "/banners/b1-aaaa", {}, null);
  assert.equal(service.moderation.get(first.id).status, "live");

  await service.handle("POST", "/banners/b1-aaaa/answers", as("bob"), { answers: [text(1, "m1", "Green")] });
  const [third] = service.moderation.awaitingReview();
  assert.equal(service.moderation.decide(third.id, "reject").decided, "reject");
  assert.equal(service.moderation.get(third.id), null);
  assert.equal(notified, 0);
});

test("authors' answers need no moderation, mission numbers do", async () => {
  const { service, as } = setup();
  await service.handle("POST", "/banners/b1-aaaa/answers", as("maker"), { answers: [{ missionId: "m1", stepIndex: 1, kind: "text", text: "x" }] });
  assert.deepEqual(service.moderation.awaitingReview(), []);
  await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), { answers: [{ missionId: "m2", stepIndex: 0, kind: "number" }] });
  assert.deepEqual(service.moderation.awaitingReview().map((row) => row.kind), ["number"]);
});

test("only steps that ask for a passphrase are accepted", async () => {
  const { service, as } = setup();
  await assert.rejects(
    service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), { answers: [{ missionId: "m1", stepIndex: 0, kind: "number" }] }),
    { code: "not_a_passphrase" }
  );
});

test("the same answer again counts as a confirmation", async () => {
  const { service, as } = setup();
  const answer = { missionId: "m1", stepIndex: 1, kind: "text", text: "Blue door" };
  await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), { answers: [answer] });
  const again = await service.handle("POST", "/banners/b1-aaaa/answers", as("bob"), { answers: [{ ...answer, text: " blue  DOOR " }] });
  assert.equal(again.answers.length, 1);
  assert.equal(again.answers[0].confirms, 1);
});

test("a verified author sees pending answers and can approve them", async () => {
  const { service, as } = setup();
  const { answers } = await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), {
    answers: [{ missionId: "m1", stepIndex: 1, kind: "text", text: "Blue door" }],
  });
  const view = await service.handle("GET", "/banners/b1-aaaa", as("maker"), null);
  assert.equal(view.viewer.isAuthor, true);
  assert.equal(view.answers[0].answer, "Blue door");
  const me = await service.handle("GET", "/me", as("maker"), null);
  assert.equal(me.pending[0].bannerId, "b1-aaaa");
  const approved = await service.handle("POST", "/banners/b1-aaaa/author", as("maker"), { action: "approve", answerId: answers[0].id });
  assert.equal(approved.answers[0].status, "live");
  assert.equal((await service.handle("GET", "/banners/b1-aaaa", {}, null)).answers[0].answer, "Blue door");
});

test("an author's own answers go live at once", async () => {
  const { service, as } = setup();
  const result = await service.handle("POST", "/banners/b1-aaaa/answers", as("maker"), {
    answers: [{ missionId: "m1", stepIndex: 1, kind: "text", text: "Red" }],
  });
  assert.equal(result.answers[0].status, "live");
  assert.equal(result.answers[0].source, "author");
});

test("someone who isn't a verified author can't act as one", async () => {
  const { service, as } = setup({ verified: { alice: "Somebody", maker: "Maker" } });
  await assert.rejects(service.handle("POST", "/banners/b1-aaaa/author", as("alice"), { action: "object", scope: "banner" }), { status: 403 });
});

test("an objection deletes the answers and blocks new ones", async () => {
  const { service, as } = setup();
  await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), {
    answers: [{ missionId: "m2", stepIndex: 0, kind: "number" }, { missionId: "m1", stepIndex: 1, kind: "text", text: "x" }],
  });
  const after = await service.handle("POST", "/banners/b1-aaaa/author", as("maker"), { action: "object", scope: "banner" });
  assert.deepEqual(after.answers, []);
  assert.equal(after.blocked, "banner");
  await assert.rejects(
    service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), { answers: [{ missionId: "m2", stepIndex: 0, kind: "number" }] }),
    { code: "blocked" }
  );
});

test("objecting for all banners blocks by author", async () => {
  const { service, as } = setup();
  await service.handle("POST", "/banners/b1-aaaa/author", as("maker"), { action: "object", scope: "all" });
  assert.equal((await service.handle("GET", "/banners/b1-aaaa", {}, null)).blocked, "author");
  assert.equal((await service.handle("GET", "/me", as("maker"), null)).blockedAll, true);
});

test("settings: ask after done, and never allow for my banners", async () => {
  const { service, as } = setup({ verified: { alice: null, maker: "Maker" } });
  assert.equal((await service.handle("GET", "/settings", as("alice"), null)).askAfterDone, true);
  assert.equal((await service.handle("POST", "/settings", as("alice"), { askAfterDone: false })).askAfterDone, false);
  assert.equal((await service.handle("GET", "/settings", as("alice"), null)).canBlockMyBanners, false);
  await assert.rejects(service.handle("POST", "/settings", as("alice"), { blockMyBanners: true }), { code: "not_verified" });

  await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), { answers: [{ missionId: "m2", stepIndex: 0, kind: "number" }] });
  const blocked = await service.handle("POST", "/settings", as("maker"), { blockMyBanners: true });
  assert.equal(blocked.blockMyBanners, true);
  const banner = await service.handle("GET", "/banners/b1-aaaa", {}, null);
  assert.deepEqual(banner.answers, []);
  assert.equal(banner.blocked, "author");
  assert.equal((await service.handle("POST", "/settings", as("maker"), { blockMyBanners: false })).blockMyBanners, false);
});

test("the daily answer limit doesn't apply to unlimited agents, whose answers still need review", async () => {
  const { service, as } = setup({ verified: { alice: null, mod: "Mod" }, unlimitedAgents: ["mod"] });
  const batch = (from, count) => ({
    answers: Array.from({ length: count }, (_, i) => ({ missionId: "m1", stepIndex: 1, kind: "text", text: `answer ${from + i}` })),
  });
  await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), batch(0, 400));
  await assert.rejects(service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), batch(400, 200)), { status: 429 });
  await service.handle("POST", "/banners/b1-aaaa/answers", as("mod"), batch(1000, 400));
  const result = await service.handle("POST", "/banners/b1-aaaa/answers", as("mod"), batch(1400, 200));
  assert.ok(result.answers.filter((answer) => answer.mine).every((answer) => answer.status === "pending"));
});

test("notes: private per account", async () => {
  const { service, as } = setup();
  await assert.rejects(service.handle("GET", "/notes/banners/b1-aaaa", {}, null), { status: 401 });
  assert.deepEqual(await service.handle("GET", "/notes/banners/b1-aaaa", as("alice"), null), { note: null });
  assert.equal((await service.handle("POST", "/notes/banners/b1-aaaa", as("alice"), { text: "Code is under the bench" })).note.text, "Code is under the bench");
  assert.equal((await service.handle("GET", "/notes/banners/b1-aaaa", as("alice"), null)).note.text, "Code is under the bench");
  assert.deepEqual(await service.handle("GET", "/notes/banners/b1-aaaa", as("maker"), null), { note: null });
  await assert.rejects(service.handle("POST", "/notes/banners/b1-aaaa", as("alice"), { text: "x".repeat(10001) }), { code: "invalid_note" });
  assert.equal((await service.handle("POST", "/notes/banners/b1-aaaa", as("alice"), { text: "  " })).note, null);
});

test("plans: made with a login, edited by anyone with the link, one change at a time", async () => {
  const { service, as } = setup();
  await assert.rejects(service.handle("POST", "/plans", {}, { banners: ["b1-aaaa"] }), { status: 401 });
  const plan = await service.handle("POST", "/plans", as("alice"), { banners: ["b1-aaaa"], title: "  MD   Paris " });
  assert.match(plan.id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(plan.title, "MD Paris");
  assert.deepEqual(plan.banners, ["b1-aaaa"]);
  const path = `/plans/${plan.id}`;
  // No login needed to edit with the link.
  let next = await service.handle("POST", path, {}, { ops: [
    { op: "add", bannerId: "b1-aaaa", missionId: "m1" },
    { op: "add", bannerId: "b1-aaaa", missionId: "m2" },
    { op: "add", bannerId: "b2-bbbb", missionId: "m9", index: 0 },
    { op: "add", bannerId: "b1-aaaa", missionId: "m1" },
  ] });
  assert.deepEqual(next.items.map((item) => item.missionId), ["m9", "m1", "m2"]);
  assert.deepEqual(next.banners, ["b1-aaaa", "b2-bbbb"]);
  next = await service.handle("POST", path, {}, { ops: [{ op: "move", missionId: "m9", index: 2 }, { op: "done", missionId: "m1", done: true }] });
  assert.deepEqual(next.items.map((item) => `${item.missionId}${item.done ? "!" : ""}`), ["m1!", "m2", "m9"]);
  next = await service.handle("POST", path, {}, { ops: [{ op: "reverse", missionId: "m2", reversed: true }] });
  assert.deepEqual(next.items.map((item) => Boolean(item.reversed)), [false, true, false]);
  next = await service.handle("POST", path, {}, { ops: [{ op: "reverse", missionId: "m2", reversed: false }] });
  assert.equal("reversed" in next.items[1], false);
  next = await service.handle("POST", path, {}, { ops: [{ op: "removeBanner", bannerId: "b2-bbbb" }, { op: "remove", missionId: "m1" }] });
  assert.deepEqual(next.items.map((item) => item.missionId), ["m2"]);
  assert.equal(next.version, 6);
  // A bad change applies nothing.
  await assert.rejects(service.handle("POST", path, {}, { ops: [{ op: "remove", missionId: "m2" }, { op: "explode" }] }), { code: "invalid_ops" });
  assert.deepEqual((await service.handle("GET", path, {}, null)).items.map((item) => item.missionId), ["m2"]);
  await assert.rejects(service.handle("GET", "/plans/nope", {}, null), { status: 404 });
});

test("plans: only the maker deletes a plan, with the edit link, and it's really gone", async () => {
  const { service, as } = setup();
  const plan = await service.handle("POST", "/plans", as("alice"), { banners: ["b1-aaaa"] });
  const path = `/plans/${plan.id}`;
  await assert.rejects(service.handle("DELETE", path, {}, null), { status: 401 });
  await assert.rejects(service.handle("DELETE", path, as("bob"), null), { status: 403, code: "not_owner" });
  await assert.rejects(service.handle("DELETE", `/plans/${plan.viewId}`, as("alice"), null), { status: 403, code: "read_only" });
  await assert.rejects(service.handle("DELETE", "/plans/nope", as("alice"), null), { status: 404 });
  assert.deepEqual(await service.handle("DELETE", path, as("alice"), null), { deleted: true });
  await assert.rejects(service.handle("GET", path, {}, null), { status: 404, code: "plan_not_found" });
  await assert.rejects(service.handle("GET", `/plans/${plan.viewId}`, {}, null), { status: 404 });
  await assert.rejects(service.handle("POST", path, {}, { ops: [{ op: "title", title: "x" }] }), { status: 404 });
});

test("plans: the read-only link shows the plan but can't change it or reveal the edit link", async () => {
  const { service, as } = setup();
  const plan = await service.handle("POST", "/plans", as("alice"), { banners: ["b1-aaaa"] });
  assert.match(plan.viewId, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(plan.viewId, plan.id);
  assert.equal(plan.readOnly, false);
  await service.handle("POST", `/plans/${plan.id}`, {}, { ops: [{ op: "add", bannerId: "b1-aaaa", missionId: "m1" }] });
  const viewed = await service.handle("GET", `/plans/${plan.viewId}`, {}, null);
  assert.equal(viewed.readOnly, true);
  assert.equal(viewed.id, plan.viewId);
  assert.ok(!JSON.stringify(viewed).includes(plan.id));
  assert.deepEqual(viewed.items.map((item) => item.missionId), ["m1"]);
  await assert.rejects(service.handle("POST", `/plans/${plan.viewId}`, {}, { ops: [{ op: "remove", missionId: "m1" }] }), { status: 403, code: "read_only" });
});

test("review messages from before /approved get kind 'review'", () => {
  const dir = mkdtempSync(join(tmpdir(), "ob-pp-"));
  try {
    const file = join(dir, "old.sqlite");
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE reviews (id INTEGER PRIMARY KEY, banner_id TEXT NOT NULL, chat_id TEXT NOT NULL, message_id INTEGER,
      items TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'banner', closed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
    old.prepare("INSERT INTO reviews (banner_id, chat_id, items, created_at) VALUES ('b1-aaaa', '42', '[]', 1)").run();
    old.close();
    const service = createPassphraseService({ db: openDatabase(file), fetchImpl: async () => ({ ok: false, status: 500 }), now: () => 1 });
    assert.equal(service.moderation.reviews.openFor("b1-aaaa", "42").length, 1);
    assert.equal(service.moderation.reviews.openFor("b1-aaaa", "42", "approved").length, 0);
    const id = service.moderation.reviews.create("b1-aaaa", "42", [], "approved");
    assert.equal(service.moderation.reviews.get(id).kind, "approved");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Policy change 2027-01-01 00:00 Europe/Amsterdam: no author approval, no 30-day wait.
const MINUTE = 60 * 1000;
const LAST_OLD_MINUTE = Date.parse("2026-12-31T23:59:00+01:00");
const typed = (missionId, stepIndex, text) => ({ answers: [{ missionId, stepIndex, kind: "text", text }] });

test("the cutover is 2027-01-01 00:00 in Amsterdam", () => {
  assert.equal(new Date(NO_WAIT_FROM).toISOString(), "2026-12-31T23:00:00.000Z");
  assert.equal(noWaitPolicy(LAST_OLD_MINUTE), false);
  assert.equal(noWaitPolicy(NO_WAIT_FROM - 1), false);
  assert.equal(noWaitPolicy(NO_WAIT_FROM), true);
});

test("2026-12-31 23:59: an approved typed answer still waits its 30 days", async () => {
  const { service, as } = setup({ start: LAST_OLD_MINUTE - DAY });
  const { ids } = await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), typed("m2", 0, "Blue"));
  const row = service.moderation.decide(ids[0], "approve");
  assert.equal(row.status, "pending");
  assert.equal(row.visible_at, LAST_OLD_MINUTE - DAY + PENDING_DAYS * DAY);
  assert.equal((await service.handle("GET", "/banners/b1-aaaa", {}, null)).pendingDays, PENDING_DAYS);
});

test("from 2027-01-01 00:00 an approved typed answer is live at once, and pendingDays is 0", async () => {
  const { service, as } = setup({ start: NO_WAIT_FROM });
  const { ids } = await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), typed("m2", 0, "Blue"));
  const listed = await service.handle("GET", "/banners/b1-aaaa", {}, null);
  assert.equal(listed.answers[0].status, "pending", "still needs the review");
  assert.equal(listed.answers[0].answer, null);
  assert.equal(listed.pendingDays, 0);
  const row = service.moderation.decide(ids[0], "approve");
  assert.equal(row.status, "live");
  assert.equal((await service.handle("GET", "/banners/b1-aaaa", {}, null)).answers[0].answer, "Blue");
});

test("answers waiting at the cutover go live at 00:00, unless the author opted out", async () => {
  const { service, as, setClock } = setup({ start: NO_WAIT_FROM - 10 * DAY });
  const waiting = await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), typed("m2", 0, "Blue"));
  service.moderation.decide(waiting.ids[0], "approve");
  const unreviewed = await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), typed("m1", 1, "Red"));
  setClock(LAST_OLD_MINUTE);
  assert.equal(service.promote(), 0);
  assert.equal(service.moderation.get(waiting.ids[0]).status, "pending");
  setClock(NO_WAIT_FROM);
  assert.equal(service.promote(), 1);
  const live = service.moderation.get(waiting.ids[0]);
  assert.equal(live.status, "live");
  assert.equal(live.visible_at, NO_WAIT_FROM, "went live at the cutover, so /live lists it");
  assert.equal(service.moderation.get(unreviewed.ids[0]).status, "pending", "unreviewed answers still need a moderator");
  assert.equal(service.moderation.decide(unreviewed.ids[0], "approve").status, "live");
});

test("after the cutover opt-outs still stop publishing (checked when publishing)", async () => {
  const { service, as, setClock, db } = setup({ start: NO_WAIT_FROM - DAY });
  // alice's login teaches the service that Maker is the banner's author.
  const { ids } = await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), typed("m2", 0, "Blue"));
  service.moderation.decide(ids[0], "approve");
  // An author-wide opt-out whose answers weren't deleted (only the block row).
  db.prepare("INSERT INTO blocks (scope, key, via, at) VALUES ('author', 'maker', 'test', 0)").run();
  setClock(NO_WAIT_FROM + MINUTE);
  assert.equal(service.promote(), 0);
  assert.equal(service.moderation.decide(ids[0], "publish").status, "pending", "Publish now doesn't override an opt-out");
  db.prepare("DELETE FROM blocks").run();
  // Same for a per-banner opt-out.
  db.prepare("INSERT INTO blocks (scope, key, via, at) VALUES ('banner', 'b1-aaaa', 'test', 0)").run();
  assert.equal(service.promote(), 0);
  db.prepare("DELETE FROM blocks").run();
  assert.equal(service.promote(), 1);
  // A normal objection deletes the answers and refuses new ones, after the cutover too.
  service.moderation.block("banner", "b1-aaaa", "telegram");
  assert.equal(service.moderation.get(ids[0]), null);
  await assert.rejects(service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), typed("m2", 0, "Green")), { code: "blocked" });
});

test("after the cutover authors get no notice any more", async () => {
  const { service, as, setClock } = setup({ start: NO_WAIT_FROM - DAY });
  await service.handle("POST", "/banners/b1-aaaa/answers", as("alice"), typed("m2", 0, "Blue"));
  assert.equal((await service.handle("GET", "/me", as("maker"), null)).pending.length, 1);
  setClock(NO_WAIT_FROM);
  assert.deepEqual((await service.handle("GET", "/me", as("maker"), null)).pending, []);
});
