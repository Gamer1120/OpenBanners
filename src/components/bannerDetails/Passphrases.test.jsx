import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const submit = vi.fn(async () => ({ ids: [7, 8], answers: [] }));
const withdraw = vi.fn(async () => ({ removed: 2, answers: [] }));
const saveSettings = vi.fn(async () => ({}));
const confirmAnswers = vi.fn(async () => ({ answers: [], confirmations: { answerSet: "s".repeat(22), agents: 1, author: false, mine: true } }));
const unconfirmAnswers = vi.fn(async () => ({ answers: [] }));
let askAfterDone = true;
vi.mock("../../passphraseApi", async (importOriginal) => ({
  ...(await importOriginal()),
  submitPassphrases: (...args) => submit(...args),
  useUserSettings: () => ({ status: "ready", settings: { askAfterDone }, loggedIn: true, save: saveSettings }),
  authorPassphraseAction: vi.fn(),
  withdrawPassphrases: (...args) => withdraw(...args),
  confirmPassphrases: (...args) => confirmAnswers(...args),
  unconfirmPassphrases: (...args) => unconfirmAnswers(...args),
  getPassphrases: vi.fn(async () => ({ answers: [] })),
}));

import { stepKey } from "../../passphraseApi";
import {
  isMissionNumberAnswer,
  passphraseAnswerSummary,
  passphraseSlots,
  PassphraseDonePrompt,
  passphraseLevel,
  passphraseMedalText,
  PassphrasePanel,
  WaypointAnswer,
} from "./Passphrases";
import { __setCatalogForTests } from "../../i18n";
import nlCatalog from "../../i18n/locales/nl.json";
import twdCatalog from "../../i18n/locales/twd.json";
import { MissionItem, PassphraseAlert } from "./shared";
import { getPassphraseMissions } from "../../bannerFacts";

const step = (objective, title) => ({ objective, poi: { title } });
const d = (passphrases = {}) => {
  const answers = passphrases.data?.answers ?? [];
  const byStep = new Map();
  for (const answer of answers) {
    const key = stepKey(answer.missionId, answer.stepIndex);
    byStep.set(key, [...(byStep.get(key) ?? []), answer]);
  }
  return {
    isLoading: false,
    bannerId: "b",
    items: { id: "b" },
    showPassphrases: vi.fn(),
    missions: [
      { id: "m1", title: "One", steps: [step("hack", "A"), step("enterPassphrase", "Sign")] },
      { id: "m2", title: "Two", steps: [step("enterPassphrase", "Plaque")] },
    ],
    passphraseMissions: [
      { index: 0, steps: [1] },
      { index: 1, steps: [0] },
    ],
    passphrases: {
      status: "ready",
      data: { answers },
      loggedIn: true,
      blocked: null,
      isAuthor: false,
      pendingDays: 30,
      apply: vi.fn(),
      ...passphrases,
      byStep,
    },
  };
};
const live = { id: 1, missionId: "m1", missionIndex: 0, stepIndex: 1, kind: "number", status: "live", answer: "1", confirms: 2, wrongs: 0 };

beforeEach(() => {
  submit.mockClear();
  saveSettings.mockClear();
  askAfterDone = true;
});

describe("the notice's answer counts", () => {
  // n passphrase waypoints; "n" = live mission-number answer, "t" = live typed
  // answer, "p" = only a pending one, "-" = none.
  const slots = (pattern) =>
    [...pattern].map((c) => ({ live: c === "n" || c === "t", pending: c === "p", missionNumber: c === "n" }));

  it("says how many are known and how many are the mission number", () => {
    expect(passphraseAnswerSummary(slots("nnntp-"))).toBe("4 of 6 answers known · 3 are the mission number");
    expect(passphraseAnswerSummary(slots("nt--"))).toBe("2 of 4 answers known · 1 is the mission number");
    expect(passphraseAnswerSummary(slots("n---"))).toBe("1 of 4 answers known · it’s the mission number");
    expect(passphraseAnswerSummary(slots("nn--"))).toBe("2 of 4 answers known · all are the mission number");
    expect(passphraseAnswerSummary(slots("tt-"))).toBe("2 of 3 answers known");
  });

  it("covers all known, none known and a single waypoint", () => {
    expect(passphraseAnswerSummary(slots("nnn"))).toBe("All 3 answers known · all are the mission number");
    expect(passphraseAnswerSummary(slots("ntt"))).toBe("All 3 answers known · 1 is the mission number");
    expect(passphraseAnswerSummary(slots("tt"))).toBe("All 2 answers known");
    expect(passphraseAnswerSummary(slots("p-"))).toBe("No answers known yet");
    expect(passphraseAnswerSummary(slots("-"))).toBe("No answer known yet");
    expect(passphraseAnswerSummary(slots("n"))).toBe("Answer known · it’s the mission number");
    expect(passphraseAnswerSummary(slots("t"))).toBe("Answer known");
    expect(passphraseAnswerSummary([])).toBe("");
  });

  it("counts a typed answer that is exactly the mission number, not other numbers", () => {
    expect(isMissionNumberAnswer({ kind: "number", answer: "3" }, 2)).toBe(true);
    expect(isMissionNumberAnswer({ kind: "text", answer: " 3 " }, 2)).toBe(true);
    expect(isMissionNumberAnswer({ kind: "text", answer: "03" }, 2)).toBe(false);
    expect(isMissionNumberAnswer({ kind: "text", answer: "2" }, 2)).toBe(false);
    expect(isMissionNumberAnswer({ kind: "text", answer: null }, 2)).toBe(false);
  });

  it("uses the best live answer per waypoint and ignores pending ones", () => {
    const typed = { id: 2, missionId: "m2", missionIndex: 1, stepIndex: 0, kind: "text", status: "live", answer: "Owl", confirms: 4 };
    const number2 = { ...typed, id: 3, kind: "number", answer: "2", confirms: 1 };
    const pending = { ...live, id: 4, status: "pending", missionId: "m2", stepIndex: 0, answer: null };
    // Server order: most confirmed first, so "Owl" is the answer people see first.
    expect(passphraseSlots(d({ data: { answers: [live, typed, number2] } })).map((s) => [s.live, s.missionNumber])).toEqual([
      [true, true],
      [true, false],
    ]);
    expect(passphraseAnswerSummary(passphraseSlots(d({ data: { answers: [live, pending] } })))).toBe(
      "1 of 2 answers known · it’s the mission number"
    );
  });
});

describe("passphrase notice on the overview", () => {
  const notice = (passphrases) => {
    render(<PassphraseAlert d={d(passphrases)} />);
    return screen.getByRole("note");
  };

  it("adds the counts under the title once the answers are loaded", () => {
    // Known answers nobody confirmed yet: the no-medal badge follows the counts.
    expect(notice({ data: { answers: [live] } })).toHaveTextContent(
      /^Every mission asks for a passphrase1 of 2 answers known · it’s the mission number⚪No medal yet: nobody has confirmed these answersWhat do the medals mean\?/
    );
  });

  it("shows only the title while the answers load", () => {
    expect(notice({ status: "loading", data: null })).toHaveTextContent(/^Every mission asks for a passphrase$/);
  });

  it("shows only the title when the answers couldn't be loaded", () => {
    expect(notice({ status: "error", data: null })).toHaveTextContent(/^Every mission asks for a passphrase$/);
  });

  it("says when the author asked not to publish answers", () => {
    expect(notice({ blocked: "banner" })).toHaveTextContent("The author asked not to publish passphrases for this banner.");
  });
});

describe("passphrase card", () => {
  it("asks once whether every answer is the mission number", async () => {
    const user = userEvent.setup();
    render(<PassphrasePanel d={d()} />);
    expect(screen.getByText("0 of 2 answers known")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yes, use the mission numbers" }));
    expect(submit).toHaveBeenCalledWith("b", [
      { missionId: "m1", stepIndex: 1, kind: "number" },
      { missionId: "m2", stepIndex: 0, kind: "number" },
    ]);
  });

  it("stops asking once answers exist and points to the open waypoints", () => {
    const banner = d({ data: { answers: [live] } });
    render(<PassphrasePanel d={banner} />);
    expect(screen.queryByRole("button", { name: /fill them in/ })).toBeNull();
    screen.getByRole("button", { name: "Show the 1 without an answer" }).click();
    expect(banner.showPassphrases).toHaveBeenCalled();
  });

  it("says when the author objected and offers no way to add", () => {
    render(<PassphrasePanel d={d({ blocked: "banner" })} />);
    expect(screen.getByText("The author asked not to publish passphrases for this banner.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /fill/i })).toBeNull();
  });

  it("gives authors the publish and object controls", () => {
    render(
      <PassphrasePanel
        d={d({
          isAuthor: true,
          data: { answers: [{ id: 7, missionId: "m1", missionIndex: 0, stepIndex: 1, status: "pending", answer: "Blue", visibleAt: "2026-11-21T00:00:00Z" }] },
        })}
      />
    );
    expect(screen.getByRole("button", { name: "Publish" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Don’t publish for any of my banners" })).toBeInTheDocument();
  });
});

describe("taking back and suggesting while in review", () => {
  const mineNumber = { id: 7, missionId: "m1", missionIndex: 0, stepIndex: 1, kind: "number", status: "pending", answer: "1",
    visibleAt: "2026-10-25T00:00:00Z", mine: true, withdrawable: true };

  it("offers Undo for your own mission-number answers in the panel", async () => {
    const user = userEvent.setup();
    render(<PassphrasePanel d={d({ data: { answers: [mineNumber] } })} />);
    expect(screen.getByText(/You said 1 answer is its mission/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(withdraw).toHaveBeenCalledWith("b", [7]);
  });

  it("lets you take back your answer and suggest another one while it's in review", async () => {
    const user = userEvent.setup();
    render(<WaypointAnswer d={d({ data: { answers: [mineNumber] } })} missionId="m1" missionIndex={0} stepIndex={1} />);
    expect(screen.getByText(/mission number, in review/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Suggest a different answer" }));
    await user.type(screen.getByRole("textbox", { name: "Different answer for mission 1, waypoint 2" }), "Blue door{Enter}");
    expect(submit).toHaveBeenCalledWith("b", [{ missionId: "m1", stepIndex: 1, kind: "text", text: "Blue door" }]);
    await user.click(screen.getByRole("button", { name: "Take back" }));
    expect(withdraw).toHaveBeenCalledWith("b", [7]);
  });
});

describe("answer at the waypoint", () => {
  it("saves a typed answer for that waypoint only", async () => {
    const user = userEvent.setup();
    render(<WaypointAnswer d={d()} missionId="m2" missionIndex={1} stepIndex={0} />);
    await user.click(screen.getByRole("button", { name: "Add answer" }));
    await user.type(screen.getByRole("textbox", { name: "Answer for mission 2, waypoint 1" }), "Blue door{Enter}");
    expect(submit).toHaveBeenCalledWith("b", [{ missionId: "m2", stepIndex: 0, kind: "text", text: "Blue door" }]);
  });

  it("treats the mission number as such and offers to fill in the rest", async () => {
    const user = userEvent.setup();
    render(<WaypointAnswer d={d()} missionId="m2" missionIndex={1} stepIndex={0} />);
    await user.click(screen.getByRole("button", { name: "Add answer" }));
    await user.type(screen.getByRole("textbox"), "2{Enter}");
    expect(submit).toHaveBeenCalledWith("b", [{ missionId: "m2", stepIndex: 0, kind: "number" }]);
    expect(await screen.findByText(/That’s the mission number/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Yes, fill in the other \d/ })).toBeInTheDocument();
  });

  it("hides a known answer until asked", async () => {
    const user = userEvent.setup();
    render(<WaypointAnswer d={d({ data: { answers: [live] } })} missionId="m1" missionIndex={0} stepIndex={1} />);
    expect(screen.queryByText("1")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.getByText("1")).toBeInTheDocument();
    // Per-answer votes (confirms: 2) aren't shown any more.
    expect(screen.queryByText(/confirmed/)).toBeNull();
  });

  it("asks to log in first", async () => {
    const login = vi.fn();
    const { BANNERGRESS_AUTH_REQUEST_EVENT } = await import("../../bannergressSync");
    window.addEventListener(BANNERGRESS_AUTH_REQUEST_EVENT, login);
    render(<WaypointAnswer d={d({ loggedIn: false })} missionId="m2" missionIndex={1} stepIndex={0} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Add answer" }));
    expect(login).toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("passphrase on a deleted portal", () => {
  // Like mission 23 of Malaysia Mission Hunt - KLCC: its only passphrase is on
  // a portal Bannergress marks "unavailable" (struck through), which Ingress skips.
  const gone = (title) => ({ objective: "enterPassphrase", poi: { type: "unavailable", title } });
  const banner = (passphrases = {}) => {
    const base = d(passphrases);
    const missions = [
      { id: "m1", title: "One", steps: [step("hack", "A"), step("enterPassphrase", "Sign")] },
      { id: "m2", title: "Two", steps: [gone("Big Chilis"), step("hack", "B")] },
      { id: "m3", title: "Three", steps: [step("enterPassphrase", "Plaque"), gone("Mural")] },
    ];
    return { ...base, missions, passphraseMissions: getPassphraseMissions(missions) };
  };

  it("counts only the passphrases still asked for", () => {
    const view = banner();
    expect(view.passphraseMissions).toEqual([
      { index: 0, steps: [1] },
      { index: 2, steps: [0] },
    ]);
    expect(passphraseSlots(view).map((slot) => [slot.missionIndex, slot.stepIndex])).toEqual([
      [0, 1],
      [2, 0],
    ]);
    render(<PassphraseAlert d={view} />);
    expect(screen.getByRole("note")).toHaveTextContent(/^Missions 1 and 3 ask for a passphraseNo answers known yet$/);
  });

  it("all answers known when only the deleted one is missing", () => {
    const answers = [
      { ...live, id: 11, missionId: "m1", stepIndex: 1 },
      { ...live, id: 12, missionId: "m3", missionIndex: 2, stepIndex: 0, kind: "text", answer: "Owl" },
    ];
    render(<PassphrasePanel d={banner({ data: { answers } })} />);
    expect(screen.getByText(/2 of 2 answers known/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /without an answer/ })).toBeNull();
  });

  it("keeps an answer given before the portal went away, but asks for no new one", async () => {
    const user = userEvent.setup();
    const old = { id: 13, missionId: "m2", missionIndex: 1, stepIndex: 0, kind: "text", status: "live", answer: "Chili", confirms: 1 };
    const { unmount } = render(<WaypointAnswer d={banner({ data: { answers: [old] } })} missionId="m2" missionIndex={1} stepIndex={0} deleted />);
    await user.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.getByText("Chili")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Suggest a different answer|Add answer/ })).toBeNull();
    unmount();
    const empty = render(<WaypointAnswer d={banner()} missionId="m2" missionIndex={1} stepIndex={0} deleted />);
    expect(empty.container).toBeEmptyDOMElement();
  });

  it("shows no Passphrase badge on a mission whose only passphrase is on a deleted portal", () => {
    const item = (mission) =>
      render(
        <ol>
          <MissionItem mission={mission} index={0} color="#888" selected={false} expanded={false} onToggle={() => {}} itemRef={() => {}} />
        </ol>
      );
    const onlyGone = item({ id: "m2", title: "Two", steps: [gone("Big Chilis"), step("hack", "B")] });
    expect(onlyGone.container.querySelector(".chip.warn")).toBeNull();
    onlyGone.unmount();
    const mixed = item({ id: "m3", title: "Three", steps: [step("enterPassphrase", "Plaque"), gone("Mural"), step("enterPassphrase", "Gate")] });
    expect(mixed.container.querySelector(".chip.warn")).toHaveTextContent("2 passphrases");
    mixed.unmount();
    const none = item({ id: "m4", title: "Four", steps: [step("enterPassphrase", "Plaque")] });
    expect(none.container.querySelector(".chip.warn")).toHaveTextContent("Passphrase");
  });
});

describe("after marking the banner done", () => {
  const banner = (listType, extra) => ({ ...d(extra), effectiveListType: listType });

  it("asks once it becomes done, and fills in the mission numbers", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<PassphraseDonePrompt d={banner("todo")} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<PassphraseDonePrompt d={banner("done")} />);
    expect(screen.getByRole("dialog", { name: "Nice, banner done!" })).toHaveTextContent("It asked for 2 passphrases.");
    await user.click(screen.getByRole("button", { name: "Yes, use the mission numbers" }));
    expect(submit).toHaveBeenCalledWith("b", [
      { missionId: "m1", stepIndex: 1, kind: "number" },
      { missionId: "m2", stepIndex: 0, kind: "number" },
    ]);
    // Said yes by mistake? Undo takes them back.
    expect(screen.getByRole("dialog", { name: "Thanks!" })).toHaveTextContent("2 answers are filled in");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(withdraw).toHaveBeenCalledWith("b", [7, 8]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the waypoints, closes with Escape, and can stop asking", async () => {
    const user = userEvent.setup();
    const first = banner("todo");
    const { rerender } = render(<PassphraseDonePrompt d={first} />);
    const done = banner("done");
    rerender(<PassphraseDonePrompt d={done} />);
    await user.click(screen.getByRole("button", { name: "No, enter them one by one" }));
    expect(done.showPassphrases).toHaveBeenCalled();

    rerender(<PassphraseDonePrompt d={banner("todo")} />);
    rerender(<PassphraseDonePrompt d={banner("done")} />);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();

    rerender(<PassphraseDonePrompt d={banner("todo")} />);
    rerender(<PassphraseDonePrompt d={banner("done")} />);
    await user.click(screen.getByRole("button", { name: "Don’t ask again" }));
    expect(saveSettings).toHaveBeenCalledWith({ askAfterDone: false });
  });

  it("doesn't ask when already done on arrival, when all is known, or when switched off", () => {
    const { rerender } = render(<PassphraseDonePrompt d={banner("done")} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<PassphraseDonePrompt d={banner("todo", { data: { answers: [live, { ...live, id: 2, missionId: "m2", stepIndex: 0 }] } })} />);
    rerender(<PassphraseDonePrompt d={banner("done", { data: { answers: [live, { ...live, id: 2, missionId: "m2", stepIndex: 0 }] } })} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    askAfterDone = false;
    rerender(<PassphraseDonePrompt d={banner("todo")} />);
    rerender(<PassphraseDonePrompt d={banner("done")} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a known answer that's wrong", () => {
  it("has no right/wrong vote buttons any more, only Suggest a different answer", async () => {
    const user = userEvent.setup();
    render(<WaypointAnswer d={d({ data: { answers: [{ ...live, kind: "text", answer: "Blue", confirms: 4, wrongs: 2, myVote: "confirm" }] } })} missionId="m1" missionIndex={0} stepIndex={1} />);
    await user.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.queryByRole("button", { name: /This answer is (right|wrong)/ })).toBeNull();
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    // Per-answer votes no longer show anywhere.
    expect(screen.queryByText(/confirmed|say it’s wrong/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Suggest a different answer" }));
    await user.type(screen.getByRole("textbox", { name: "Different answer for mission 1, waypoint 2" }), "Red door{Enter}");
    expect(submit).toHaveBeenCalledWith("b", [{ missionId: "m1", stepIndex: 1, kind: "text", text: "Red door" }]);
    expect(await screen.findByText("Thanks! Your answer is in review.")).toBeInTheDocument();
  });
});

describe("after marking the banner done, with answers known", () => {
  const answerSet = "A".repeat(22);
  const second = { ...live, id: 2, missionId: "m2", missionIndex: 1, stepIndex: 0, kind: "text", answer: "Blue door" };
  const banner = (listType, { answers = [live, second], confirmations = { answerSet, agents: 2, author: false, mine: false }, ...extra } = {}) => ({
    ...d({ data: { answers, confirmations }, confirmations, ...extra }),
    effectiveListType: listType,
  });
  const markDone = (props) => {
    const view = render(<PassphraseDonePrompt d={banner("todo", props)} />);
    const done = banner("done", props);
    view.rerender(<PassphraseDonePrompt d={done} />);
    return { ...view, done };
  };

  beforeEach(() => {
    confirmAnswers.mockClear();
    unconfirmAnswers.mockClear();
  });

  it("asks whether they were correct, with the answers folded away", () => {
    markDone();
    const dialog = screen.getByRole("dialog", { name: "Nice, banner done!" });
    expect(dialog).toHaveTextContent("Were these passphrases correct?");
    expect(dialog).not.toHaveTextContent("mission number (1 for mission 1");
    expect(dialog.querySelector(".pp-medal")).toHaveTextContent("Bronze: confirmed by 2 agents");
    const details = dialog.querySelector("details.pp-known");
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")).toHaveTextContent("Show all 2 answers");
    const rows = [...details.querySelectorAll("li")].map((row) => row.textContent);
    expect(rows).toEqual(["Mission 1, waypoint 21", "Mission 2, waypoint 1Blue door"]);
  });

  it("opens the list on request", async () => {
    const user = userEvent.setup();
    markDone();
    await user.click(screen.getByText("Show all 2 answers"));
    expect(screen.getByRole("dialog").querySelector("details.pp-known").open).toBe(true);
  });

  it("Yes confirms exactly the answers shown, and can be undone", async () => {
    const user = userEvent.setup();
    const { done } = markDone();
    await user.click(screen.getByRole("button", { name: "Yes, they were correct" }));
    expect(confirmAnswers).toHaveBeenCalledWith("b", answerSet);
    expect(done.passphrases.apply).toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Thanks!" })).toHaveTextContent("Other agents now see that these answers were confirmed.");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(unconfirmAnswers).toHaveBeenCalledWith("b");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("No confirms nothing and opens the waypoints to mark or correct an answer", async () => {
    const user = userEvent.setup();
    const { done } = markDone();
    await user.click(screen.getByRole("button", { name: "No, something was wrong" }));
    expect(confirmAnswers).not.toHaveBeenCalled();
    expect(done.showPassphrases).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says how many are still unknown when only some are known", () => {
    markDone({ answers: [live] });
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Were these passphrases correct? 1 answer isn’t known yet.");
    expect(dialog.querySelector("summary")).toHaveTextContent("Show 1 answer");
  });

  it("doesn't ask again once you confirmed these answers, or when switched off", () => {
    markDone({ confirmations: { answerSet, agents: 1, author: false, mine: true } });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("still asks about mission numbers when no answer is known", () => {
    markDone({ answers: [], confirmations: { answerSet: null, agents: 0, author: false, mine: false } });
    expect(screen.getByRole("dialog")).toHaveTextContent("Was each passphrase just the mission number");
    expect(screen.queryByText("Were these passphrases correct?")).toBeNull();
  });
});

describe("the bronze/silver/gold medal", () => {
  afterEach(() => __setCatalogForTests("en", {}));
  const set = "A".repeat(22);

  it("names the level in English", () => {
    expect(passphraseMedalText(null)).toBe("No medal yet: nobody has confirmed these answers");
    expect(passphraseMedalText({ level: "none", agents: 0, others: 0, author: false })).toBe("No medal yet: nobody has confirmed these answers");
    expect(passphraseMedalText({ level: "bronze", agents: 1, others: 1, author: false })).toBe("Bronze: confirmed by 1 agent");
    expect(passphraseMedalText({ level: "bronze", agents: 3, others: 2, author: false })).toBe("Bronze: confirmed by 2 agents");
    expect(passphraseMedalText({ level: "silver", agents: 3, others: 3, author: false })).toBe("Silver: confirmed by 3 agents");
    expect(passphraseMedalText({ level: "gold", agents: 0, others: 0, author: true })).toBe("Gold: confirmed by the author");
    expect(passphraseMedalText({ level: "gold", agents: 2, others: 2, author: true })).toBe("Gold: confirmed by the author and 2 agents");
  });

  it("follows the server's level, and works it out for older servers", () => {
    // The server's level wins (e.g. agents who added the answers don't count).
    expect(passphraseLevel({ level: "none", agents: 2, others: 0, author: false })).toBe("none");
    expect(passphraseLevel({ agents: 1, author: false })).toBe("bronze");
    expect(passphraseLevel({ agents: 3, author: false })).toBe("silver");
    expect(passphraseLevel({ agents: 0, author: true })).toBe("gold");
    expect(passphraseLevel({ agents: 0, author: false })).toBe("none");
  });

  it("names the level in Dutch and Twents", () => {
    __setCatalogForTests("nl", nlCatalog);
    expect(passphraseMedalText({ level: "bronze", others: 1 })).toBe("Brons: bevestigd door 1 agent");
    expect(passphraseMedalText({ level: "silver", others: 3 })).toBe("Zilver: bevestigd door 3 agents");
    expect(passphraseMedalText({ level: "gold", others: 0, author: true })).toBe("Goud: bevestigd door de maker");
    expect(passphraseMedalText({ level: "gold", others: 2, author: true })).toBe("Goud: bevestigd door de maker en 2 agents");
    expect(passphraseMedalText({ level: "none", others: 0 })).toBe("Nog geen medaille: niemand heeft deze antwoorden bevestigd");
    __setCatalogForTests("twd", twdCatalog);
    expect(passphraseMedalText({ level: "silver", others: 3 })).toBe("Zilver: bevestigd duur 3 agents");
  });

  it("shows on the overview notice and the passphrase card, with an explanation", () => {
    const banner = d({ data: { answers: [live] }, confirmations: { answerSet: set, agents: 3, others: 3, author: true, level: "gold", mine: false } });
    const notice = render(<PassphraseAlert d={banner} />);
    const medal = notice.container.querySelector(".pp-medal");
    expect(medal).toHaveTextContent("🥇Gold: confirmed by the author and 3 agents");
    expect(medal.dataset.level).toBe("gold");
    // The emoji is decoration; the text says the level.
    expect(medal.querySelector(".pp-medal-icon").getAttribute("aria-hidden")).toBe("true");
    const info = notice.container.querySelector("details.pp-medal-info");
    expect(info.querySelector("summary")).toHaveTextContent("What do the medals mean?");
    expect(info.querySelector("li")).toHaveTextContent("No medal: nobody has confirmed the answers yet.");
    expect(info).toHaveTextContent("Bronze: at least 1 agent who didn’t add the answers confirmed them after doing the banner.");
    expect(info).toHaveTextContent("Silver: at least 3 such agents confirmed them.");
    expect(info).toHaveTextContent("Gold: the banner’s author confirmed them, with an agent name verified on Bannergress.");
    notice.unmount();
    const card = render(<PassphrasePanel d={banner} />);
    expect(card.container.querySelector(".pp-medal")).toHaveTextContent("Gold: confirmed by the author and 3 agents");
    card.unmount();
    // Known answers nobody (counted) confirmed yet: the neutral no-medal badge.
    const none = d({ data: { answers: [live] }, confirmations: { answerSet: set, agents: 1, others: 0, author: false, level: "none", mine: false } });
    const noneNotice = render(<PassphraseAlert d={none} />);
    const noMedal = noneNotice.container.querySelector(".pp-medal");
    expect(noMedal).toHaveTextContent("⚪No medal yet: nobody has confirmed these answers");
    expect(noMedal.dataset.level).toBe("none");
    expect(noMedal.querySelector(".pp-medal-icon").getAttribute("aria-hidden")).toBe("true");
    expect(noneNotice.container.querySelector("details.pp-medal-info")).not.toBeNull();
    noneNotice.unmount();
    const noneCard = render(<PassphrasePanel d={none} />);
    expect(noneCard.container.querySelector(".pp-medal")).toHaveTextContent("No medal yet: nobody has confirmed these answers");
    noneCard.unmount();
    // No answers known: nothing at all.
    const empty = d({ data: { answers: [] }, confirmations: { answerSet: null, agents: 0, others: 0, author: false, level: "none", mine: false } });
    expect(render(<PassphraseAlert d={empty} />).container.querySelector(".pp-medal")).toBeNull();
    expect(render(<PassphrasePanel d={empty} />).container.querySelector(".pp-medal")).toBeNull();
  });

  it("shows in Dutch on the notice", () => {
    __setCatalogForTests("nl", nlCatalog);
    const banner = d({ data: { answers: [live] }, confirmations: { answerSet: set, agents: 2, others: 2, author: false, level: "bronze", mine: false } });
    const { container } = render(<PassphraseAlert d={banner} />);
    expect(container.querySelector(".pp-medal")).toHaveTextContent("Brons: bevestigd door 2 agents");
    expect(container.querySelector("details.pp-medal-info summary")).toHaveTextContent("Wat betekenen de medailles?");
    expect(container.querySelector("details.pp-medal-info li")).toHaveTextContent("Geen medaille: nog niemand heeft de antwoorden bevestigd.");
  });

  it("shows the no-medal badge in Dutch when answers are known", () => {
    __setCatalogForTests("nl", nlCatalog);
    const banner = d({ data: { answers: [live] }, confirmations: { answerSet: set, agents: 0, others: 0, author: false, level: "none", mine: false } });
    const { container } = render(<PassphraseAlert d={banner} />);
    expect(container.querySelector(".pp-medal")).toHaveTextContent("⚪Nog geen medaille: niemand heeft deze antwoorden bevestigd");
  });
});

describe("a verified author verifies the answers", () => {
  const set = "A".repeat(22);
  const crowd = { ...live, source: "crowd" };
  const author = (extra = {}, answers = [crowd]) =>
    d({ data: { answers }, isAuthor: true, confirmations: { answerSet: set, agents: 1, others: 1, author: false, level: "bronze", mine: false }, ...extra });

  beforeEach(() => {
    confirmAnswers.mockClear();
    unconfirmAnswers.mockClear();
  });

  it("gets a Verify button on the passphrase card that confirms the current answers", async () => {
    const user = userEvent.setup();
    const banner = author();
    render(<PassphrasePanel d={banner} />);
    await user.click(screen.getByRole("button", { name: "Verify these answers as the author" }));
    expect(confirmAnswers).toHaveBeenCalledWith("b", set);
    expect(banner.passphrases.apply).toHaveBeenCalled();
  });

  it("can take it back once verified", async () => {
    const user = userEvent.setup();
    render(<PassphrasePanel d={author({ confirmations: { answerSet: set, agents: 1, others: 1, author: true, level: "gold", mine: true } })} />);
    expect(screen.getByText("You verified these answers as the author.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Verify these answers as the author" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(unconfirmAnswers).toHaveBeenCalledWith("b");
  });

  it("isn't offered to other agents, without answers, or when every answer is the author's", () => {
    const other = render(<PassphrasePanel d={author({ isAuthor: false })} />);
    expect(screen.queryByRole("button", { name: "Verify these answers as the author" })).toBeNull();
    other.unmount();
    const empty = render(<PassphrasePanel d={author({ confirmations: { answerSet: null, agents: 0, others: 0, author: false, level: "none", mine: false } }, [])} />);
    expect(screen.queryByRole("button", { name: "Verify these answers as the author" })).toBeNull();
    empty.unmount();
    render(<PassphrasePanel d={author({}, [{ ...live, source: "author" }])} />);
    expect(screen.queryByRole("button", { name: "Verify these answers as the author" })).toBeNull();
  });

  it("is in Dutch too", () => {
    __setCatalogForTests("nl", nlCatalog);
    render(<PassphrasePanel d={author()} />);
    expect(screen.getByRole("button", { name: "Bevestig deze antwoorden als maker" })).toBeInTheDocument();
    __setCatalogForTests("en", {});
  });
});

describe("passphrase policy cutover (2027-01-01 00:00 Amsterdam)", () => {
  const typed = { id: 9, missionId: "m2", missionIndex: 1, stepIndex: 0, kind: "text", status: "pending", answer: null, reviewed: false, visibleAt: "2027-01-20T10:00:00.000Z" };
  afterEach(() => vi.restoreAllMocks());

  it("2026-12-31 23:59: a typed answer in review still shows its earliest date", () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-31T23:59:00+01:00"));
    render(<WaypointAnswer d={d({ data: { answers: [typed] } })} missionId="m2" missionIndex={1} stepIndex={0} />);
    expect(screen.getByText(/in review, visible from/)).toBeInTheDocument();
  });

  it("2027-01-01 00:00: a typed answer in review says only that, no date", () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-01T00:00:00+01:00"));
    render(<WaypointAnswer d={d({ data: { answers: [typed, { ...typed, id: 10, missionId: "m1", missionIndex: 0, stepIndex: 1, reviewed: true }] } })} missionId="m2" missionIndex={1} stepIndex={0} />);
    expect(screen.getByText(/in review/)).toBeInTheDocument();
    expect(screen.queryByText(/visible from|unless the author objects/)).toBeNull();
  });
});

