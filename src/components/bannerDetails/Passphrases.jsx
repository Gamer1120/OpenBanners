import React, { useEffect, useRef, useState } from "react";
import { Add, Close, Key, Visibility } from "@mui/icons-material";
import { BANNERGRESS_AUTH_REQUEST_EVENT } from "../../bannergressSync";
import {
  authorPassphraseAction,
  confirmPassphrases,
  getPassphrases,
  stepKey,
  unconfirmPassphrases,
  submitPassphrases,
  useUserSettings,
  withdrawPassphrases,
} from "../../passphraseApi";
import ObModal from "../ObModal";
import { getFormatLanguage, t, tn } from "../../i18n";
import { passphraseNoWait } from "../../passphrasePolicy";

// Flow: answers live at their own waypoint (see, confirm, add one, save as you
// go). The Missions tab card only says how many are known and asks the one
// banner-wide question that saves typing: are they all the mission number?
// Typing the mission number at a waypoint asks the same question.

const longDate = (iso) =>
  new Date(iso).toLocaleDateString(getFormatLanguage(), { day: "numeric", month: "long", year: "numeric" });

const requestLogin = () => window.dispatchEvent(new Event(BANNERGRESS_AUTH_REQUEST_EVENT));

// A "mission number" answer: sent as one (kind "number", the server stores
// mission index + 1), or typed text that is exactly that number.
export const isMissionNumberAnswer = (answer, missionIndex) =>
  answer?.kind === "number" || (typeof answer?.answer === "string" && answer.answer.trim() === String(missionIndex + 1));

// Every passphrase waypoint of the banner, with whether an answer is live or
// waiting, and whether the best live answer (the server lists the most
// confirmed first) is just the mission number.
export function passphraseSlots(d) {
  const byStep = d.passphrases?.byStep ?? new Map();
  return (d.passphraseMissions ?? []).flatMap((entry) => {
    const mission = d.missions[entry.index];
    if (!mission?.id) {
      return [];
    }
    return entry.steps.map((stepIndex) => {
      const answers = byStep.get(stepKey(mission.id, stepIndex)) ?? [];
      const best = answers.find((answer) => answer.status === "live");
      return {
        missionId: mission.id,
        missionIndex: entry.index,
        stepIndex,
        live: Boolean(best),
        pending: answers.some((answer) => answer.status === "pending"),
        missionNumber: Boolean(best) && isMissionNumberAnswer(best, entry.index),
      };
    });
  });
}

// The banner page's passphrase notice: how many answers are known and how
// many of those are just the mission number. One count per passphrase
// waypoint, like the Missions tab card. "" while nothing can be said.
export function passphraseAnswerSummary(slots) {
  const count = slots.length;
  if (!count) {
    return "";
  }
  const known = slots.filter((slot) => slot.live).length;
  const numbers = slots.filter((slot) => slot.live && slot.missionNumber).length;
  if (!known) {
    return count === 1 ? t("No answer known yet") : t("No answers known yet");
  }
  const knownText =
    known < count
      ? tn("{known} of {count} answer known", "{known} of {count} answers known", count, { known: String(known) })
      : count === 1
        ? t("Answer known")
        : tn("All {count} answer known", "All {count} answers known", count);
  if (!numbers) {
    return knownText;
  }
  const numberText =
    numbers < known
      ? tn("{count} is the mission number", "{count} are the mission number", numbers)
      : known === 1
        ? t("it’s the mission number")
        : t("all are the mission number");
  return `${knownText} · ${numberText}`;
}

// Whole-banner verification of the current live answers (Michael 2026-12-23),
// computed by the server (confirmations.level): bronze once 1 other agent
// confirmed them, silver at 3, gold when the banner's verified author did (or
// wrote every answer). "Other" agents leave out the author and whoever added
// the answers (confirmations.others). Older servers send no level: worked out
// from agents/author the same way.
// "none" (known answers nobody counted has confirmed yet) gets a neutral
// no-medal badge (Michael 2026-12-23: "show a no-medal medal").
const MEDALS = { gold: "🥇", silver: "🥈", bronze: "🥉", none: "⚪" };

export function passphraseLevel(confirmations) {
  if (!confirmations) {
    return "none";
  }
  if (MEDALS[confirmations.level]) {
    return confirmations.level;
  }
  const others = Number(confirmations.others ?? confirmations.agents) || 0;
  return confirmations.author ? "gold" : others >= 3 ? "silver" : others >= 1 ? "bronze" : "none";
}

// "Bronze: confirmed by 1 agent", "Silver: confirmed by 3 agents", "Gold:
// confirmed by the author (and 2 agents)", "No medal yet: nobody has
// confirmed these answers". Callers show it only when answers are known.
export function passphraseMedalText(confirmations) {
  const level = passphraseLevel(confirmations);
  const others = Number(confirmations?.others ?? confirmations?.agents) || 0;
  if (level === "gold") {
    return others
      ? tn("Gold: confirmed by the author and {count} agent", "Gold: confirmed by the author and {count} agents", others)
      : t("Gold: confirmed by the author");
  }
  if (level === "silver") {
    return tn("Silver: confirmed by {count} agent", "Silver: confirmed by {count} agents", others);
  }
  if (level === "bronze") {
    return tn("Bronze: confirmed by {count} agent", "Bronze: confirmed by {count} agents", others);
  }
  return t("No medal yet: nobody has confirmed these answers");
}

// The medal badge: emoji + text (the text names the level, so colour is never
// the only signal). `explain` adds a folded explanation of the levels.
// `hideNone` leaves out the no-medal badge (e.g. right after you confirmed).
export function PassphraseMedal({ confirmations, explain = false, hideNone = false, as: Tag = "div" }) {
  const level = passphraseLevel(confirmations);
  const text = passphraseMedalText(confirmations);
  if (!text || (hideNone && level === "none")) {
    return null;
  }
  return (
    <Tag className={`pp-medal-wrap${explain ? " explain" : ""}`}>
      <span className={`pp-medal ${level}`} data-level={level}>
        <span className="pp-medal-icon" aria-hidden="true">
          {MEDALS[level]}
        </span>
        <span className="pp-medal-text">{text}</span>
      </span>
      {explain ? <MedalExplanation /> : null}
    </Tag>
  );
}

export function MedalExplanation() {
  return (
    <details className="pp-medal-info">
      <summary>{t("What do the medals mean?")}</summary>
      <ul>
        <li>
          <span aria-hidden="true">⚪ </span>
          {t("No medal: nobody has confirmed the answers yet.")}
        </li>
        <li>
          <span aria-hidden="true">🥉 </span>
          {t("Bronze: at least 1 agent who didn’t add the answers confirmed them after doing the banner.")}
        </li>
        <li>
          <span aria-hidden="true">🥈 </span>
          {t("Silver: at least 3 such agents confirmed them.")}
        </li>
        <li>
          <span aria-hidden="true">🥇 </span>
          {t("Gold: the banner’s author confirmed them, with an agent name verified on Bannergress.")}
        </li>
      </ul>
      <p>{t("Only confirmations of the answers as they are now count. When an answer changes, the medal starts over.")}</p>
    </details>
  );
}

// The live answers per waypoint in banner order: [{ missionIndex, stepIndex, answers: [text] }].
export function knownAnswerList(pass) {
  const groups = new Map();
  for (const answer of pass?.data?.answers ?? []) {
    if (answer.status !== "live" || answer.answer === null || answer.answer === undefined) {
      continue;
    }
    const key = stepKey(answer.missionId, answer.stepIndex);
    if (!groups.has(key)) {
      groups.set(key, { key, missionIndex: answer.missionIndex, stepIndex: answer.stepIndex, answers: [] });
    }
    groups.get(key).answers.push(answer.answer);
  }
  return [...groups.values()].sort((a, b) => a.missionIndex - b.missionIndex || a.stepIndex - b.stepIndex);
}

function fillMissionNumbers(d, slots) {
  return submitPassphrases(
    d.items.id ?? d.bannerId,
    slots.map((slot) => ({ missionId: slot.missionId, stepIndex: slot.stepIndex, kind: "number" }))
  ).then((data) => {
    d.passphrases.apply(data);
    return data;
  });
}

// Your own mission-number answers you can still take back (nobody else voted yet).
const takeBackable = (pass) =>
  (pass.data?.answers ?? []).filter((answer) => answer.mine && answer.kind === "number" && answer.withdrawable);

const takeBack = (d, ids) => withdrawPassphrases(d.items.id ?? d.bannerId, ids).then(d.passphrases.apply);

function LiveAnswers({ d, answers, missionId, missionIndex, stepIndex, deleted = false }) {
  const pass = d.passphrases;
  const [shown, setShown] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  // No per-answer right/wrong votes any more (2026-12-23): the banner's answers
  // are confirmed as a whole (after Done, or the author's Verify), and a wrong
  // one is corrected with "Suggest a different answer".

  if (!shown) {
    return (
      <button type="button" className="btn text sl wp-act" onClick={() => setShown(true)}>
        <Visibility fontSize="small" />
        {answers.length > 1 ? t("Show answers") : t("Show answer")}
      </button>
    );
  }
  return (
    <>
      {answers.map((answer) => (
        <div className="wp-ans" key={answer.id}>
          <span className="wp-ans-text">{answer.answer}</span>
          <span className="wp-ans-meta">
            {answer.source === "author" ? t("From the author") : answer.kind === "number" ? t("Mission number") : t("Suggested")}
          </span>
        </div>
      ))}
      {deleted ? null : (
        <AddAnswer
          d={d}
          missionId={missionId}
          missionIndex={missionIndex}
          stepIndex={stepIndex}
          suggest
          open={suggesting}
          setOpen={setSuggesting}
        />
      )}
    </>
  );
}

// "+ Add answer" -> one field with Save. The mission number goes live at once
// and offers to fill in the rest the same way; anything else waits.
// `suggest`: there is already an answer and this one is a different one, so it
// never offers to fill in the rest. `open`/`setOpen` let the caller open it.
function AddAnswer({ d, missionId, missionIndex, stepIndex, suggest = false, open: openProp, setOpen: setOpenProp }) {
  const pass = d.passphrases;
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = setOpenProp ?? setOpenState;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [askRest, setAskRest] = useState(false);
  const [sent, setSent] = useState("");
  const [filledIds, setFilledIds] = useState(null);
  const place = { mission: missionIndex + 1, waypoint: stepIndex + 1 };
  const label = suggest
    ? t("Different answer for mission {mission}, waypoint {waypoint}", place)
    : t("Answer for mission {mission}, waypoint {waypoint}", place);

  if (filledIds?.length) {
    return (
      <div className="wp-ans-note">
        {t("Filled in {count} more as the mission number.", { count: filledIds.length })}{" "}
        <button
          type="button"
          className="btn text sl sm pp-undo"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            takeBack(d, filledIds).then(
              () => {
                setFilledIds(null);
                setBusy(false);
              },
              (e) => {
                setError(e.message);
                setBusy(false);
              }
            );
          }}
        >
          {t("Undo")}
        </button>
        {error ? <span className="pp-error" role="alert"> {error}</span> : null}
      </div>
    );
  }

  if (sent && !open) {
    return <div className="wp-ans-note">{sent}</div>;
  }

  if (askRest) {
    const rest = passphraseSlots(d).filter((slot) => !slot.live && !slot.pending);
    if (!rest.length) {
      return null;
    }
    return (
      <div className="wp-ask" role="group" aria-label={t("Fill in the rest")}>
        <span className="wp-ans-note">{t("That’s the mission number. Are the other passphrases also just their mission number?")}</span>
        <span className="pp-actions">
          <button
            type="button"
            className="btn tonal sl"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              fillMissionNumbers(d, rest).then(
                (data) => {
                  setAskRest(false);
                  setBusy(false);
                  setFilledIds(data?.ids ?? null);
                },
                (e) => {
                  setError(e.message);
                  setBusy(false);
                }
              );
            }}
          >
            {t("Yes, fill in the other {count}", { count: rest.length })}
          </button>
          <button type="button" className="btn text sl" onClick={() => setAskRest(false)}>
            {t("No")}
          </button>
        </span>
        {error ? <span className="wp-ans-note" role="alert">{error}</span> : null}
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        className="btn text sl wp-act"
        onClick={() => (pass.loggedIn ? setOpen(true) : requestLogin())}
      >
        <Add fontSize="small" />
        {suggest ? t("Suggest a different answer") : t("Add answer")}
      </button>
    );
  }

  const save = (event) => {
    event.preventDefault();
    const answer = text.trim();
    if (!answer) {
      return;
    }
    const isNumber = answer === String(missionIndex + 1);
    setBusy(true);
    setError("");
    submitPassphrases(d.items.id ?? d.bannerId, [
      { missionId, stepIndex, kind: isNumber ? "number" : "text", ...(isNumber ? {} : { text: answer }) },
    ]).then(
      (data) => {
        pass.apply(data);
        setBusy(false);
        setOpen(false);
        setText("");
        setAskRest(isNumber && !suggest);
        setSent(suggest ? (pass.isAuthor ? t("Thanks! Your answer is visible now.") : t("Thanks! Your answer is in review.")) : "");
      },
      (e) => {
        setError(e.message);
        setBusy(false);
      }
    );
  };

  return (
    <form className="pp-line" onSubmit={save}>
      <input
        className="pp-input"
        type="text"
        maxLength={200}
        autoComplete="off"
        autoFocus
        aria-label={label}
        placeholder={suggest ? t("The right answer") : t("The answer")}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <button type="submit" className="btn tonal sl" disabled={busy || !text.trim()}>
        {t("Save")}
      </button>
      <button
        type="button"
        className="icon-btn sl sm"
        aria-label={t("Cancel")}
        title={t("Cancel")}
        onClick={() => {
          setOpen(false);
          setText("");
        }}
      >
        <Close />
      </button>
      {error ? <span className="wp-ans-note pp-error" role="alert">{error}</span> : null}
    </form>
  );
}

// Under each passphrase waypoint. `deleted`: the waypoint's portal is gone
// from Ingress, which skips it, so answers given before still show but no new
// ones are asked for (and it isn't counted in passphraseSlots).
export function WaypointAnswer({ d, missionId, missionIndex, stepIndex, deleted = false }) {
  const pass = d.passphrases;
  if (!pass || pass.status !== "ready" || pass.blocked) {
    return null;
  }
  const answers = pass.byStep.get(stepKey(missionId, stepIndex)) ?? [];
  const live = answers.filter((answer) => answer.status === "live" && answer.answer !== null);
  const pending = answers.filter((answer) => answer.status === "pending");
  if (deleted && !live.length && !pending.length) {
    return null;
  }

  return (
    <div className="wp-answer">
      {live.length ? (
        <LiveAnswers
          d={d}
          answers={live}
          missionId={missionId}
          missionIndex={missionIndex}
          stepIndex={stepIndex}
          deleted={deleted}
        />
      ) : null}
      {pending.map((answer) => (
        <div className="wp-ans-note" key={answer.id}>
          {answer.answer !== null ? <b>{answer.answer}</b> : t("Answer suggested")}
          {" · "}
          {pass.isAuthor
            ? t("waiting for you to publish it")
            : answer.kind === "number"
              ? t("mission number, in review")
              : passphraseNoWait()
              ? t("in review")
              : answer.reviewed
              ? t("visible from {date}, unless the author objects", { date: longDate(answer.visibleAt) })
              : t("in review, visible from {date} at the earliest", { date: longDate(answer.visibleAt) })}
          {answer.mine && answer.withdrawable ? (
            <>
              {" · "}
              <button type="button" className="btn text sl sm pp-undo" onClick={() => takeBack(d, [answer.id])}>
                {t("Take back")}
              </button>
            </>
          ) : null}
        </div>
      ))}
      {!deleted && !live.length && !pending.length ? (
        <AddAnswer d={d} missionId={missionId} missionIndex={missionIndex} stepIndex={stepIndex} />
      ) : null}
      {!deleted && !live.length && pending.length ? (
        <AddAnswer d={d} missionId={missionId} missionIndex={missionIndex} stepIndex={stepIndex} suggest />
      ) : null}
    </div>
  );
}

function AuthorTools({ d }) {
  const pass = d.passphrases;
  const [confirming, setConfirming] = useState("");
  const [error, setError] = useState("");
  const bannerId = d.items.id ?? d.bannerId;
  const pending = (pass.data?.answers ?? []).filter((answer) => answer.status === "pending");
  const act = (action) => {
    setError("");
    authorPassphraseAction(bannerId, action).then(
      (data) => {
        pass.apply(data);
        setConfirming("");
      },
      (e) => setError(e.message)
    );
  };
  const where = (answer) =>
    t("Mission {mission}, waypoint {waypoint}", { mission: answer.missionIndex + 1, waypoint: answer.stepIndex + 1 });

  return (
    <div className="pp-author">
      <b>{t("You’re an author of this banner")}</b>
      <AuthorVerify d={d} />
      {pending.length ? (
        <ul className="pp-pending">
          {pending.map((answer) => (
            <li key={answer.id}>
              <span className="grow">
                <span className="small muted">{where(answer)}</span>
                <br />
                {answer.answer}
                <span className="small muted">
                  {" · "}
                  {passphraseNoWait() ? t("in review") : t("shows on {date}", { date: longDate(answer.visibleAt) })}
                </span>
              </span>
              <button type="button" className="btn tonal sl" onClick={() => act({ action: "approve", answerId: answer.id })}>
                {t("Publish")}
              </button>
              <button type="button" className="btn text sl" onClick={() => act({ action: "delete", answerId: answer.id })}>
                {t("Delete")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {confirming ? (
        <div className="pp-confirm" role="alertdialog" aria-label={t("Don't publish passphrases")}>
          <p className="small">
            {confirming === "all"
              ? t("This deletes the answers on all your banners for good, and nobody can add new ones.")
              : t("This deletes the answers on this banner for good, and nobody can add new ones.")}
          </p>
          <div className="pp-actions">
            <button type="button" className="btn filled sl pp-danger" onClick={() => act({ action: "object", scope: confirming })}>
              {t("Delete and block")}
            </button>
            <button type="button" className="btn text sl" onClick={() => setConfirming("")}>
              {t("Cancel")}
            </button>
          </div>
        </div>
      ) : (
        <div className="pp-actions">
          <button type="button" className="btn outlined sl" onClick={() => setConfirming("banner")}>
            {t("Don’t publish for this banner")}
          </button>
          <button type="button" className="btn outlined sl" onClick={() => setConfirming("all")}>
            {t("Don’t publish for any of my banners")}
          </button>
        </div>
      )}
      {error ? <p className="small pp-error" role="alert">{error}</p> : null}
    </div>
  );
}

// A verified author may not walk their own banner, so they get gold without the
// after-Done prompt: "Verify these answers as the author" confirms the current
// live answer set like Yes does (POST /confirmation; the server sees it's an
// author). Not shown when there's nothing to verify or every answer is theirs.
function AuthorVerify({ d }) {
  const pass = d.passphrases;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bannerId = d.items.id ?? d.bannerId;
  const confirmations = pass.confirmations;
  const answers = (pass.data?.answers ?? []).filter((answer) => answer.status === "live");
  if (!confirmations?.answerSet || !answers.length || answers.every((answer) => answer.source === "author")) {
    return null;
  }
  const run = (request) => {
    setBusy(true);
    setError("");
    request().then(
      (data) => {
        pass.apply(data);
        setBusy(false);
      },
      (e) => {
        setBusy(false);
        if (e.code === "answers_changed") {
          setError(t("The answers changed in the meantime. Have a look at them again."));
          getPassphrases(bannerId).then(pass.apply, () => {});
        } else {
          setError(e.message);
        }
      }
    );
  };
  return (
    <div className="pp-author-verify">
      {confirmations.mine ? (
        <div className="pp-actions">
          <span className="small">{t("You verified these answers as the author.")}</span>
          <button type="button" className="btn text sl" disabled={busy} onClick={() => run(() => unconfirmPassphrases(bannerId))}>
            {t("Undo")}
          </button>
        </div>
      ) : (
        <>
          <p className="small muted">
            {t("Check the answers at the waypoints below. When they are all correct, verify them: the banner gets the gold medal.")}
          </p>
          <div className="pp-actions">
            <button
              type="button"
              className="btn tonal sl"
              disabled={busy}
              onClick={() => run(() => confirmPassphrases(bannerId, confirmations.answerSet))}
            >
              <span aria-hidden="true">🥇 </span>
              {t("Verify these answers as the author")}
            </button>
          </div>
        </>
      )}
      {error ? <p className="small pp-error" role="alert">{error}</p> : null}
    </div>
  );
}

// In the Missions tab, under the header.
export function PassphrasePanel({ d }) {
  const pass = d.passphrases;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (d.isLoading || !d.passphraseMissions?.length || !pass || pass.status === "idle") {
    return null;
  }

  const slots = passphraseSlots(d);
  const known = slots.filter((slot) => slot.live).length;
  const waiting = slots.filter((slot) => !slot.live && slot.pending).length;
  const open = slots.filter((slot) => !slot.live && !slot.pending);
  const fresh = !known && !waiting;

  if (pass.blocked) {
    return (
      <section className="pp-panel" aria-label={t("Passphrases")}>
        <Key />
        <div className="grow small">
          {pass.blocked === "author"
            ? t("The author asked not to publish passphrases for their banners.")
            : t("The author asked not to publish passphrases for this banner.")}
          {pass.isAuthor ? (
            <button
              type="button"
              className="btn text sl"
              onClick={() =>
                authorPassphraseAction(d.items.id ?? d.bannerId, {
                  action: "unblock",
                  scope: pass.blocked === "author" ? "all" : "banner",
                }).then(pass.apply)
              }
            >
              {t("Allow answers again")}
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  const fill = () => {
    if (!pass.loggedIn) {
      requestLogin();
      return;
    }
    setBusy(true);
    setError("");
    fillMissionNumbers(d, open).then(
      () => setBusy(false),
      (e) => {
        setError(e.message);
        setBusy(false);
      }
    );
  };

  return (
    <section className="pp-panel" aria-label={t("Passphrases")}>
      <Key />
      <div className="grow">
        <b>{t("Passphrases")}</b>
        <div className="small muted">
          {pass.status === "error"
            ? t("Couldn’t load the answers.")
            : pass.status === "loading" && !pass.data
              ? t("Loading…")
              : `${tn("{known} of {count} answer known", "{known} of {count} answers known", slots.length, { known: String(known) })}${
                  waiting ? ` · ${t("{count} waiting", { count: waiting })}` : ""
                }`}
        </div>
        {pass.status === "ready" && known ? <PassphraseMedal confirmations={pass.confirmations} explain /> : null}
        {pass.status === "ready" && fresh && open.length ? (
          <div className="pp-ask">
            <span className="small">
              {t("On many banners the passphrase is just the mission number: 1 for mission 1, 2 for mission 2, and so on. Is that the case here?")}
            </span>
            <div className="pp-actions">
              <button type="button" className="btn tonal sl" disabled={busy} onClick={fill}>
                {t("Yes, use the mission numbers")}
              </button>
              <button type="button" className="btn text sl" onClick={d.showPassphrases}>
                {t("No, enter them one by one")}
              </button>
            </div>
          </div>
        ) : pass.status === "ready" && open.length ? (
          <div className="pp-actions">
            <button type="button" className="btn text sl pp-show" onClick={d.showPassphrases}>
              {t("Show the {count} without an answer", { count: open.length })}
            </button>
          </div>
        ) : null}
        {pass.status === "ready" && takeBackable(pass).length ? (
          <div className="pp-actions pp-undo-row">
            <span className="small muted">
              {tn(
                "You said {count} answer is its mission number.",
                "You said {count} answers are their mission number.",
                takeBackable(pass).length
              )}
            </span>
            <button
              type="button"
              className="btn text sl"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setError("");
                takeBack(d, takeBackable(pass).map((answer) => answer.id)).then(
                  () => setBusy(false),
                  (e) => {
                    setError(e.message);
                    setBusy(false);
                  }
                );
              }}
            >
              {t("Undo")}
            </button>
          </div>
        ) : null}
        {error ? <p className="small pp-error" role="alert">{error}</p> : null}
        {pass.isAuthor ? <AuthorTools d={d} /> : null}
      </div>
    </section>
  );
}

// Right after the banner becomes Done here (the Done button, or the Overlay's
// mark-as-done link). Easy to close; "Don't ask again" is an account setting
// (Settings in the ⋮ menu).
// - No answers known: were the passphrases just the mission numbers? (fills
//   in the missing ones).
// - Answers known: were these passphrases correct? The answers are in a folded
//   list. Yes confirms exactly this answer set for the whole banner (once per
//   account; it counts towards the bronze/silver/gold medal); No opens the
//   passphrase waypoints on the Missions tab, where a different answer can be
//   suggested. Not asked again when you already confirmed the current answers.
export function PassphraseDonePrompt({ d }) {
  const pass = d.passphrases;
  const hasPassphrases = Boolean(d.passphraseMissions?.length);
  const settings = useUserSettings(hasPassphrases);
  // null, "fill" (no answers known) or "confirm" (answers known)
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [filledIds, setFilledIds] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const previous = useRef(undefined);
  const listType = d.isLoading ? undefined : d.effectiveListType ?? null;
  const bannerId = d.items.id ?? d.bannerId;

  useEffect(() => {
    if (listType === undefined) {
      return;
    }
    const before = previous.current;
    previous.current = listType;
    if (before === undefined || before === "done" || listType !== "done") {
      return;
    }
    if (!hasPassphrases || pass?.status !== "ready" || pass.blocked || settings.settings?.askAfterDone === false) {
      return;
    }
    const known = knownAnswerList(pass).length > 0;
    const missing = passphraseSlots(d).some((slot) => !slot.live && !slot.pending);
    if (known && pass.confirmations?.answerSet) {
      if (!pass.confirmations.mine) {
        setOpen("confirm");
      }
    } else if (missing && !pass.isAuthor) {
      setOpen("fill");
    }
    // Only the transition matters; the rest is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listType]);

  if (!open) {
    return null;
  }

  const close = () => {
    setOpen(null);
    setError("");
    setFilledIds(null);
    setConfirmed(false);
  };
  const foot = (
    <div className="ob-modal-foot">
      <button
        type="button"
        className="btn text sl"
        onClick={() => {
          settings.save({ askAfterDone: false }).catch(() => {});
          close();
        }}
      >
        {t("Don’t ask again")}
      </button>
      <button type="button" className="btn text sl" onClick={close}>
        {t("Not now")}
      </button>
    </div>
  );
  const errorLine = error ? <p className="small pp-error" role="alert">{error}</p> : null;
  const slots = passphraseSlots(d);
  const missing = slots.filter((slot) => !slot.live && !slot.pending);

  if (open === "confirm" && confirmed) {
    return (
      <ObModal title={t("Thanks!")} onClose={close} labelId="pp-done-title">
        <p>{t("Other agents now see that these answers were confirmed.")}</p>
        <PassphraseMedal confirmations={pass.confirmations} explain hideNone />
        <div className="ob-modal-actions">
          <button type="button" className="btn filled sl" onClick={close}>
            {t("Done")}
          </button>
          <button
            type="button"
            className="btn tonal sl"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError("");
              unconfirmPassphrases(bannerId).then(
                (data) => {
                  pass.apply(data);
                  setBusy(false);
                  close();
                },
                (e) => {
                  setBusy(false);
                  setError(e.message);
                }
              );
            }}
          >
            {t("Undo")}
          </button>
        </div>
        {errorLine}
      </ObModal>
    );
  }

  if (open === "confirm") {
    const groups = knownAnswerList(pass);
    return (
      <ObModal title={t("Nice, banner done!")} onClose={close} labelId="pp-done-title">
        <p>
          {t("Were these passphrases correct?")}
          {missing.length
            ? " " + tn("{count} answer isn’t known yet.", "{count} answers aren’t known yet.", missing.length)
            : ""}
        </p>
        <PassphraseMedal confirmations={pass.confirmations} />
        <details className="pp-known">
          <summary>{tn("Show {count} answer", "Show all {count} answers", groups.length)}</summary>
          <ul className="pp-known-list">
            {groups.map((group) => (
              <li key={group.key}>
                <span className="muted">
                  {t("Mission {mission}, waypoint {waypoint}", { mission: group.missionIndex + 1, waypoint: group.stepIndex + 1 })}
                </span>
                <b>{group.answers.join(" / ")}</b>
              </li>
            ))}
          </ul>
        </details>
        <div className="ob-modal-actions">
          <button
            type="button"
            className="btn filled sl"
            disabled={busy}
            onClick={() => {
              if (!pass.loggedIn) {
                requestLogin();
                return;
              }
              setBusy(true);
              setError("");
              confirmPassphrases(bannerId, pass.confirmations.answerSet).then(
                (data) => {
                  pass.apply(data);
                  setBusy(false);
                  setConfirmed(true);
                },
                (e) => {
                  setBusy(false);
                  if (e.code === "answers_changed") {
                    setError(t("The answers changed in the meantime. Have a look at them again."));
                    getPassphrases(bannerId).then(pass.apply, () => {});
                  } else {
                    setError(e.message);
                  }
                }
              );
            }}
          >
            {t("Yes, they were correct")}
          </button>
          <button
            type="button"
            className="btn tonal sl"
            onClick={() => {
              close();
              d.showPassphrases();
            }}
          >
            {t("No, something was wrong")}
          </button>
        </div>
        {errorLine}
        {foot}
      </ObModal>
    );
  }

  if (filledIds) {
    return (
      <ObModal title={t("Thanks!")} onClose={close} labelId="pp-done-title">
        <p>
          {tn(
            "{count} answer is filled in as the mission number. A moderator checks it before it shows.",
            "{count} answers are filled in as the mission number. A moderator checks them before they show.",
            filledIds.length
          )}
        </p>
        <div className="ob-modal-actions">
          <button type="button" className="btn filled sl" onClick={close}>
            {t("Done")}
          </button>
          <button
            type="button"
            className="btn tonal sl"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError("");
              takeBack(d, filledIds).then(
                () => {
                  setBusy(false);
                  close();
                },
                (e) => {
                  setBusy(false);
                  setError(e.message);
                }
              );
            }}
          >
            {t("Undo")}
          </button>
        </div>
        {errorLine}
      </ObModal>
    );
  }

  return (
    <ObModal title={t("Nice, banner done!")} onClose={close} labelId="pp-done-title">
      <p>
        {slots.length === 1
          ? t("It asked for a passphrase.")
          : missing.length < slots.length
            ? tn(
                "It asked for {total} passphrases, and {count} answer isn’t known yet.",
                "It asked for {total} passphrases, and {count} answers aren’t known yet.",
                missing.length,
                { total: slots.length }
              )
            : t("It asked for {count} passphrases.", { count: slots.length })}{" "}
        {t("Was each passphrase just the mission number (1 for mission 1, 2 for mission 2, …)?")}
      </p>
      <div className="ob-modal-actions">
        <button
          type="button"
          className="btn filled sl"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError("");
            fillMissionNumbers(d, missing).then(
              (data) => {
                setBusy(false);
                setFilledIds(data?.ids ?? []);
              },
              (e) => {
                setBusy(false);
                setError(e.message);
              }
            );
          }}
        >
          {t("Yes, use the mission numbers")}
        </button>
        <button
          type="button"
          className="btn tonal sl"
          onClick={() => {
            close();
            d.showPassphrases();
          }}
        >
          {t("No, enter them one by one")}
        </button>
      </div>
      {errorLine}
      {foot}
    </ObModal>
  );
}
