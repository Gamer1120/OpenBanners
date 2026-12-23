// "Were these passphrases correct?" confirmations (server/passphrases.mjs):
// POST/DELETE /banners/:id/confirmation and the `confirmations` field of
// GET /banners/:id.
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerSetHash, createPassphraseService, openDatabase, verificationLevel } from "./passphrases.mjs";

const token = (sub) => `x.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.y`;
const as = (sub) => ({ authorization: `Bearer ${token(sub)}` });
const BANNER = "b1-aaaa";

// Bannergress stand-in that records every request: only /user (the login
// check) may be asked by the confirmation endpoint.
function setup() {
  const clock = { now: Date.UTC(2026, 11, 23, 12) };
  const requests = [];
  const fetchImpl = async (url, { headers = {} } = {}) => {
    requests.push(url);
    const sub = headers.Authorization ? JSON.parse(Buffer.from(headers.Authorization.split(".")[1], "base64url")).sub : null;
    if (url.endsWith("/user")) {
      // "maker" is the banner's author with a verified agent name; "stranger" a
      // verified agent who isn't an author; everyone else has no verified agent.
      const agent = { maker: "Maker", stranger: "Stranger" }[sub];
      return sub ? { ok: true, status: 200, json: async () => (agent ? { agent: { name: agent } } : {}) } : { ok: false, status: 401 };
    }
    return { ok: false, status: 500 };
  };
  const db = openDatabase(":memory:");
  const service = createPassphraseService({ db, fetchImpl, now: () => clock.now, i18nSource: { singular: [], plural: [], locales: {} } });
  db.prepare("INSERT INTO banner_authors (banner_id, agent) VALUES (?, 'maker')").run(BANNER);
  const addAnswer = (missionId, missionIndex, stepIndex, answer, source = "crowd", status = "live") =>
    db.prepare(`INSERT INTO answers (banner_id, mission_id, mission_index, step_index, kind, answer, normalized, source, status, submitted_by, submitted_at, visible_at, approved_at)
      VALUES (?, ?, ?, ?, 'text', ?, ?, ?, ?, 'someone', ?, ?, ?)`)
      .run(BANNER, missionId, missionIndex, stepIndex, answer, answer.toLowerCase(), source, status, clock.now, clock.now, status === "live" ? clock.now : null).lastInsertRowid;
  const read = (headers = {}) => service.handle("GET", `/banners/${BANNER}`, headers, null);
  const confirm = async (sub, answerSet) =>
    service.handle("POST", `/banners/${BANNER}/confirmation`, as(sub), { answerSet: answerSet ?? (await read()).confirmations.answerSet });
  return { db, service, clock, requests, addAnswer, read, confirm };
}

test("the public read says nobody confirmed yet, and has no set without answers", async () => {
  const { read, addAnswer } = setup();
  assert.deepEqual((await read()).confirmations, { answerSet: null, agents: 0, others: 0, author: false, level: "none", mine: false });
  addAnswer("m1", 0, 1, "Blue");
  const { confirmations } = await read();
  assert.match(confirmations.answerSet, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(confirmations.agents, 0);
  assert.equal(confirmations.author, false);
});

test("confirming needs a login and a valid banner id", async () => {
  const { service, addAnswer, requests } = setup();
  addAnswer("m1", 0, 1, "Blue");
  await assert.rejects(service.handle("POST", `/banners/${BANNER}/confirmation`, {}, { answerSet: "x".repeat(22) }), { status: 401 });
  await assert.rejects(service.handle("POST", "/banners/.env/confirmation", as("alice"), { answerSet: "x".repeat(22) }), { status: 400, code: "invalid_banner" });
  await assert.rejects(service.handle("DELETE", "/banners/wp-login.php/confirmation", as("alice"), null), { code: "invalid_banner" });
  // A bad id never reaches Bannergress, not even for the login check.
  assert.deepEqual(requests, []);
  await assert.rejects(service.handle("POST", `/banners/${BANNER}/confirmation`, as("alice"), { answerSet: 5 }), { code: "invalid_answer_set" });
});

test("one confirmation per account; confirming again only updates the time", async () => {
  const { db, addAnswer, confirm, read, clock } = setup();
  addAnswer("m1", 0, 1, "Blue");
  addAnswer("m2", 1, 0, "2");
  let result = await confirm("alice");
  assert.equal(result.confirmations.agents, 1);
  assert.equal(result.confirmations.mine, true);
  clock.now += 60_000;
  result = await confirm("alice");
  assert.equal(result.confirmations.agents, 1);
  assert.equal(db.prepare("SELECT confirmed_at FROM answer_confirmations WHERE user_id = 'alice'").get().confirmed_at, clock.now);
  await confirm("bob");
  const anonymous = (await read()).confirmations;
  assert.equal(anonymous.agents, 2);
  assert.equal(anonymous.mine, false);
  // The read API never names who confirmed.
  assert.ok(!JSON.stringify(await read()).includes("alice"));
});

test("confirmations go stale when the answers change", async () => {
  const { addAnswer, confirm, read, db, service } = setup();
  const first = addAnswer("m1", 0, 1, "Blue");
  const seen = (await read()).confirmations.answerSet;
  await confirm("alice", seen);
  assert.equal((await read()).confirmations.agents, 1);
  // A new answer goes live: the old confirmation no longer counts.
  addAnswer("m2", 1, 0, "Red");
  assert.equal((await read()).confirmations.agents, 0);
  // Confirming what you saw before the change is refused.
  await assert.rejects(confirm("bob", seen), { status: 409, code: "answers_changed" });
  // A pending answer doesn't change the set.
  const before = (await read()).confirmations.answerSet;
  addAnswer("m2", 1, 0, "Green", "crowd", "pending");
  assert.equal((await read()).confirmations.answerSet, before);
  // Removing an answer changes it again; restoring the same answers brings the old set back.
  db.prepare("DELETE FROM answers WHERE answer = 'Red'").run();
  assert.equal((await read()).confirmations.answerSet, seen);
  assert.equal((await read()).confirmations.agents, 1);
  assert.ok(first);
  // Without live answers there's nothing to confirm.
  db.prepare("DELETE FROM answers").run();
  await assert.rejects(service.handle("POST", `/banners/${BANNER}/confirmation`, as("alice"), { answerSet: seen }), { code: "no_answers" });
});

test("the author: their own answers, or their confirmation, count as confirmed by the author", async () => {
  const { addAnswer, confirm, read, db } = setup();
  addAnswer("m1", 0, 1, "Blue", "author");
  assert.equal((await read()).confirmations.author, true);
  addAnswer("m2", 1, 0, "Red", "crowd");
  assert.equal((await read()).confirmations.author, false);
  const result = await confirm("maker");
  assert.equal(result.confirmations.author, true);
  // The author isn't also counted as an agent.
  assert.equal(result.confirmations.agents, 0);
  await confirm("alice");
  assert.deepEqual(
    (({ agents, author }) => ({ agents, author }))((await read()).confirmations),
    { agents: 1, author: true }
  );
  assert.equal(db.prepare("SELECT is_author FROM answer_confirmations WHERE user_id = 'maker'").get().is_author, 1);
});

test("confirming asks Bannergress nothing but the login check", async () => {
  const { addAnswer, confirm, requests, service } = setup();
  addAnswer("m1", 0, 1, "Blue");
  requests.length = 0;
  await confirm("alice");
  await service.handle("DELETE", `/banners/${BANNER}/confirmation`, as("alice"), null);
  assert.ok(requests.length >= 1);
  assert.ok(requests.every((url) => url.endsWith("/user")), `unexpected requests: ${requests.join(", ")}`);
});

test("you can take your confirmation back", async () => {
  const { addAnswer, confirm, service } = setup();
  addAnswer("m1", 0, 1, "Blue");
  await confirm("alice");
  const result = await service.handle("DELETE", `/banners/${BANNER}/confirmation`, as("alice"), null);
  assert.equal(result.confirmations.agents, 0);
  assert.equal(result.confirmations.mine, false);
});

test("an author's objection deletes the confirmations with the answers", async () => {
  const { addAnswer, confirm, service, db } = setup();
  addAnswer("m1", 0, 1, "Blue");
  await confirm("alice");
  service.moderation.block("banner", BANNER, "test");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM answer_confirmations").get().n, 0);
  await assert.rejects(confirm("alice", "x".repeat(22)), { status: 403, code: "blocked" });
});

test("too many confirmations in a short time are refused", async () => {
  const { addAnswer, confirm } = setup();
  addAnswer("m1", 0, 1, "Blue");
  for (let i = 0; i < 30; i += 1) {
    await confirm("alice");
  }
  await assert.rejects(confirm("alice"), { status: 429, code: "too_many" });
});

test("the set hash doesn't depend on order", () => {
  const a = { mission_id: "m1", step_index: 1, normalized: "blue" };
  const b = { mission_id: "m2", step_index: 0, normalized: "2" };
  assert.equal(answerSetHash([a, b]), answerSetHash([b, a]));
  assert.notEqual(answerSetHash([a]), answerSetHash([a, b]));
  assert.equal(answerSetHash([]), null);
});


test("verification level: bronze at 1 other agent, silver at 3, gold for a verified author", async () => {
  const { addAnswer, confirm, read } = setup();
  addAnswer("m1", 0, 1, "Blue");
  addAnswer("m2", 1, 0, "Red");
  const level = async () => (({ level, others, agents, author }) => ({ level, others, agents, author }))((await read()).confirmations);
  assert.deepEqual(await level(), { level: "none", others: 0, agents: 0, author: false });
  await confirm("alice");
  assert.deepEqual(await level(), { level: "bronze", others: 1, agents: 1, author: false });
  await confirm("bob");
  assert.equal((await level()).level, "bronze");
  // A verified agent who isn't an author is just another agent.
  await confirm("stranger");
  assert.deepEqual(await level(), { level: "silver", others: 3, agents: 3, author: false });
  // The verified author: gold, and not counted among the other agents.
  await confirm("maker");
  assert.deepEqual(await level(), { level: "gold", others: 3, agents: 3, author: true });
});

test("the author's own confirmation alone is gold, never bronze", async () => {
  const { addAnswer, confirm, read } = setup();
  addAnswer("m1", 0, 1, "Blue");
  const { confirmations } = await confirm("maker");
  assert.equal(confirmations.level, "gold");
  assert.equal(confirmations.others, 0);
  assert.equal(confirmations.agents, 0);
  assert.equal((await read()).confirmations.level, "gold");
});

test("an author without a verified agent name counts like any other agent", async () => {
  // Bannergress only gives /user an agent name once it is verified; without one
  // nobody can be matched to the mission authors, so it's bronze, not gold.
  const { addAnswer, confirm, read } = setup();
  addAnswer("m1", 0, 1, "Blue");
  await confirm("unverified-maker");
  assert.deepEqual(
    (({ level, others, author }) => ({ level, others, author }))((await read()).confirmations),
    { level: "bronze", others: 1, author: false }
  );
});

test("whoever wrote a live answer isn't one of the other agents", async () => {
  const { addAnswer, confirm, read } = setup();
  addAnswer("m1", 0, 1, "Blue"); // submitted by "someone"
  await confirm("someone");
  let c = (await read()).confirmations;
  assert.deepEqual({ agents: c.agents, others: c.others, level: c.level, mine: false }, { agents: 1, others: 0, level: "none", mine: false });
  await confirm("alice");
  c = (await read()).confirmations;
  assert.deepEqual({ others: c.others, level: c.level }, { others: 1, level: "bronze" });
});

test("stale confirmations don't count for the level", async () => {
  const { addAnswer, confirm, read } = setup();
  addAnswer("m1", 0, 1, "Blue");
  for (const sub of ["a", "b", "c"]) {
    await confirm(sub);
  }
  await confirm("maker");
  assert.equal((await read()).confirmations.level, "gold");
  addAnswer("m2", 1, 0, "Red");
  assert.deepEqual(
    (({ level, others, agents, author }) => ({ level, others, agents, author }))((await read()).confirmations),
    { level: "none", others: 0, agents: 0, author: false }
  );
  await confirm("a");
  assert.equal((await read()).confirmations.level, "bronze");
});

test("answers all from the author are gold without anyone confirming", async () => {
  const { addAnswer, read } = setup();
  addAnswer("m1", 0, 1, "Blue", "author");
  assert.equal((await read()).confirmations.level, "gold");
});

test("per-answer votes are still accepted but change no level or order", async () => {
  const { addAnswer, service, read } = setup();
  const first = addAnswer("m1", 0, 1, "Blue");
  const second = addAnswer("m1", 0, 1, "Green");
  for (const sub of ["a", "b", "c", "d"]) {
    await service.handle("POST", `/answers/${second}/vote`, as(sub), { vote: "confirm" });
  }
  const result = await service.handle("POST", `/answers/${first}/vote`, as("e"), { vote: "wrong" });
  assert.deepEqual(result.confirmations.level, "none");
  assert.deepEqual(result.answers.map((answer) => answer.id), [Number(first), Number(second)]);
  const listed = (await read(as("a"))).answers.find((answer) => answer.id === Number(second));
  assert.deepEqual({ confirms: listed.confirms, myVote: listed.myVote }, { confirms: 4, myVote: "confirm" });
});

test("reading the level asks Bannergress nothing", async () => {
  const { addAnswer, confirm, read, requests } = setup();
  addAnswer("m1", 0, 1, "Blue");
  await confirm("alice");
  requests.length = 0;
  const { confirmations } = await read();
  assert.equal(confirmations.level, "bronze");
  assert.deepEqual(requests, []);
  assert.deepEqual(Object.keys(confirmations).sort(), ["agents", "answerSet", "author", "level", "mine", "others"]);
});

test("verificationLevel", () => {
  assert.equal(verificationLevel(false, 0), "none");
  assert.equal(verificationLevel(false, 1), "bronze");
  assert.equal(verificationLevel(false, 2), "bronze");
  assert.equal(verificationLevel(false, 3), "silver");
  assert.equal(verificationLevel(false, 10), "silver");
  assert.equal(verificationLevel(true, 0), "gold");
  assert.equal(verificationLevel(true, 5), "gold");
});
