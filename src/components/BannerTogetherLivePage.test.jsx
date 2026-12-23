import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, test, vi } from "vitest";
import BannerTogetherLivePage from "./BannerTogetherLivePage";
import { saveBannergressAuthData } from "../bannergressSync";
import {
  BANNER_TOGETHER_LIVE_VERSION,
  createBannerTogetherLiveInviteHash,
  loadBannerTogetherLiveAccess,
  saveBannerTogetherLiveAccess,
} from "../bannerTogetherLiveCrypto";

const mocks = vi.hoisted(() => ({
  createRoom: vi.fn(),
  joinRoom: vi.fn(),
  fetchMembership: vi.fn(),
  fetchCatalog: vi.fn(),
  loadCatalogCache: vi.fn(),
  saveCatalogCache: vi.fn(),
  loadMembershipCache: vi.fn(),
  saveMembershipCache: vi.fn(),
  createSecrets: vi.fn(),
  createParticipantIdentity: vi.fn(),
  encryptSnapshot: vi.fn(),
  decryptSnapshot: vi.fn(),
  createSession: vi.fn(),
}));

vi.mock("../bannerTogetherLiveApi", () => ({
  createBannerTogetherLiveRoom: mocks.createRoom,
  joinBannerTogetherLiveRoom: mocks.joinRoom,
}));

vi.mock("../bannerTogetherData", () => ({
  fetchBannerTogetherMembership: mocks.fetchMembership,
  fetchBannerTogetherCatalog: mocks.fetchCatalog,
  loadBannerTogetherCatalogCache: mocks.loadCatalogCache,
  loadBannerTogetherMembershipCache: mocks.loadMembershipCache,
  saveBannerTogetherCatalogCache: mocks.saveCatalogCache,
  saveBannerTogetherMembershipCache: mocks.saveMembershipCache,
}));

vi.mock("../bannerTogetherLiveCrypto", async (importOriginal) => {
  const actual = await importOriginal();

  return {
    ...actual,
    createBannerTogetherLiveSecrets: mocks.createSecrets,
    createBannerTogetherLiveParticipantIdentity:
      mocks.createParticipantIdentity,
    encryptBannerTogetherLiveSnapshot: mocks.encryptSnapshot,
    decryptBannerTogetherLiveSnapshot: mocks.decryptSnapshot,
  };
});

vi.mock("../bannerTogetherPeerMesh", () => ({
  createBannerTogetherPeerMeshSession: mocks.createSession,
}));

const theme = createTheme({ palette: { mode: "dark" } });
const PLACE_ID = "enschede-place";
const ROOM_ID = "Q".repeat(22);
const ROOM_SECRET = "M".repeat(43);
const ROOM_VERIFIER = "E".repeat(43);
const LOCAL_PARTICIPANT_ID = "A".repeat(22);
const LOCAL_PARTICIPANT_VERIFIER = "U".repeat(43);
const LOCAL_PARTICIPANT_TOKEN = "I".repeat(43);
const GUEST_PARTICIPANT_ID = "g".repeat(22);
const GUEST_PARTICIPANT_VERIFIER = "U".repeat(43);
const PEER_ONE_ID = "Q".repeat(22);
const PEER_TWO_ID = "g".repeat(22);
const EXPIRES_AT = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
const ENVELOPE = {
  version: 1,
  algorithm: "AES-256-GCM",
  iv: "A".repeat(16),
  ciphertext: "A".repeat(64),
};

let sessionOptions;
let session;

function createJwt(payload) {
  const encodedPayload = window
    .btoa(JSON.stringify(payload))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `header.${encodedPayload}.signature`;
}

// Bannergress /user reply for the signed-in account (where the agent name
// comes from; the sign-in tokens carry none). A function may return a promise
// to make the name arrive late.
let userReply;

function userResponse(body) {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function authenticate(agentName = null) {
  userReply = { agent: agentName ? { name: agentName } : null };
  saveBannergressAuthData({
    accessToken: "live-page-access-token",
    idToken: createJwt({ iss: "https://login.example", sub: "live-page-user" }),
    refreshToken: "live-page-refresh-token",
    accessExpiresAt: Date.now() + 5 * 60 * 1000,
    refreshExpiresAt: Date.now() + 30 * 60 * 1000,
    updatedAt: Date.now(),
  });
}

function membership(lists) {
  return {
    capturedAt: new Date().toISOString(),
    lists: {
      todo: lists.todo ?? [],
      done: lists.done ?? [],
      blacklist: lists.blacklist ?? [],
    },
  };
}

function roomResponse({ participantId = LOCAL_PARTICIPANT_ID, peers = [] } = {}) {
  return {
    version: 3,
    roomId: ROOM_ID,
    participantToken:
      participantId === LOCAL_PARTICIPANT_ID
        ? LOCAL_PARTICIPANT_TOKEN
        : "Y".repeat(43),
    expiresAt: EXPIRES_AT,
    peers,
  };
}

function renderPage({ roomId = null, hash = "" } = {}) {
  return render(
    <ThemeProvider theme={theme}>
      <MemoryRouter useTransitions={false}
        initialEntries={[
          `/together/${PLACE_ID}${
            roomId ? `/live/${roomId}` : ""
          }${hash}`,
        ]}
      >
        <BannerTogetherLivePage placeId={PLACE_ID} roomId={roomId} />
      </MemoryRouter>
    </ThemeProvider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  userReply = { agent: null };
  global.fetch = vi.fn((url) => {
    if (String(url) === "https://api.bannergress.com/user") {
      return Promise.resolve(
        typeof userReply === "function" ? userReply() : userReply
      ).then(userResponse);
    }

    return Promise.resolve({
      ok: true,
      json: () =>
        Promise.resolve({
          id: PLACE_ID,
          formattedAddress: "Enschede, Netherlands",
        }),
    });
  });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  mocks.createSecrets.mockResolvedValue({
    roomSecret: ROOM_SECRET,
    roomVerifier: ROOM_VERIFIER,
    participantId: LOCAL_PARTICIPANT_ID,
    participantVerifier: LOCAL_PARTICIPANT_VERIFIER,
  });
  mocks.createParticipantIdentity.mockReturnValue({
    participantId: GUEST_PARTICIPANT_ID,
    participantVerifier: GUEST_PARTICIPANT_VERIFIER,
  });
  mocks.createRoom.mockResolvedValue(roomResponse());
  mocks.joinRoom.mockResolvedValue(
    roomResponse({ participantId: GUEST_PARTICIPANT_ID })
  );
  mocks.encryptSnapshot.mockResolvedValue(ENVELOPE);
  mocks.loadCatalogCache.mockReturnValue(null);
  mocks.saveCatalogCache.mockImplementation((_placeId, banners) => ({
    capturedAt: new Date().toISOString(),
    banners,
  }));
  mocks.loadMembershipCache.mockResolvedValue(null);
  mocks.saveMembershipCache.mockImplementation((_placeId, snapshot) =>
    Promise.resolve(snapshot)
  );
  mocks.fetchCatalog.mockImplementation(async (_placeId, { onPage }) => {
    const catalog = [
      { id: "shared", title: "Shared Banner" },
      { id: "mine-only", title: "Mine Only Banner" },
      { id: "peer-hidden", title: "Peer Hidden Banner" },
    ];
    onPage(catalog);
    return catalog;
  });
  session = {
    start: vi.fn(function start() {
      return this;
    }),
    publishSnapshot: vi.fn().mockResolvedValue({ sentTo: [] }),
    clearPublishedSnapshot: vi.fn().mockResolvedValue({ sentTo: [] }),
    getParticipantStates: vi.fn().mockReturnValue([]),
    close: vi.fn().mockResolvedValue(undefined),
  };
  mocks.createSession.mockImplementation((options) => {
    sessionOptions = options;
    return session;
  });
});

test("creates a fixed-length live invite without sharing hundreds of list IDs", async () => {
  authenticate();
  mocks.fetchMembership.mockResolvedValue(
    membership({
      todo: Array.from({ length: 500 }, (_value, index) => `todo-${index}`),
    })
  );

  renderPage();
  fireEvent.click(
    await screen.findByRole("button", { name: /create and copy invite/i })
  );

  await waitFor(() => {
    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
  });
  const inviteUrl = navigator.clipboard.writeText.mock.calls[0][0];
  expect(inviteUrl.length).toBeLessThan(220);
  expect(inviteUrl).toContain(`/together/${PLACE_ID}/live/${ROOM_ID}`);
  expect(inviteUrl).not.toContain("todo-499");
  expect(inviteUrl).not.toContain("live-page-access-token");
  expect(inviteUrl).not.toContain("live-page-refresh-token");
  expect(session.publishSnapshot).not.toHaveBeenCalled();
  expect(mocks.createRoom).toHaveBeenCalledWith({
    roomVerifier: ROOM_VERIFIER,
    participantId: LOCAL_PARTICIPANT_ID,
    participantVerifier: LOCAL_PARTICIPANT_VERIFIER,
  });
});

test("uses four-hour browser caches until the user refreshes all lists", async () => {
  authenticate();
  const capturedAt = new Date(Date.now() - 90 * 60 * 1000).toISOString();
  const cachedMembership = {
    capturedAt,
    lists: { todo: ["shared"], done: [], blacklist: [] },
  };
  const refreshedMembership = membership({ todo: ["mine-only"] });
  const cachedCatalog = {
    capturedAt,
    banners: [{ id: "shared", title: "Cached shared banner" }],
  };
  mocks.loadCatalogCache.mockReturnValue(cachedCatalog);
  mocks.loadMembershipCache.mockResolvedValue(cachedMembership);
  mocks.fetchMembership.mockResolvedValue(refreshedMembership);

  renderPage();

  expect(
    await screen.findByText(/using browser-cached comparison data/i)
  ).toHaveTextContent(/1 hour 30 minutes old/i);
  expect(mocks.fetchMembership).not.toHaveBeenCalled();
  expect(mocks.fetchCatalog).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: /refresh lists/i }));

  await waitFor(() => {
    expect(mocks.fetchMembership).toHaveBeenCalledTimes(1);
    expect(mocks.fetchCatalog).toHaveBeenCalledTimes(1);
    expect(mocks.saveMembershipCache).toHaveBeenCalledWith(
      PLACE_ID,
      refreshedMembership
    );
  });
  expect(
    screen.queryByText(/using browser-cached comparison data/i)
  ).not.toBeInTheDocument();
});

test("retries a failed catalog without refetching private memberships", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  authenticate();
  mocks.fetchMembership.mockResolvedValue(membership({ todo: ["shared"] }));
  mocks.fetchCatalog.mockRejectedValueOnce(new Error("Catalog temporarily down"));

  renderPage();

  expect(
    await screen.findByText("Catalog temporarily down")
  ).toBeInTheDocument();
  expect(mocks.fetchMembership).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "Retry" }));

  await waitFor(() => expect(mocks.fetchCatalog).toHaveBeenCalledTimes(2));
  expect(mocks.fetchMembership).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(screen.queryByText("Catalog temporarily down")).not.toBeInTheDocument()
  );
  consoleError.mockRestore();
});

test("warns when comparison data cannot be retained in browser storage", async () => {
  authenticate();
  mocks.fetchMembership.mockResolvedValue(membership({ todo: ["shared"] }));
  mocks.saveCatalogCache.mockReturnValue(null);

  renderPage();

  expect(
    await screen.findByText(/could not cache all comparison data/i)
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: /create and copy invite/i })
  );
  expect(
    await screen.findByText(/could not cache all comparison data/i)
  ).toBeInTheDocument();
});

test("rejoins privately when a suspended session token expires", async () => {
  authenticate();
  mocks.fetchMembership.mockResolvedValue(membership({ todo: ["shared"] }));
  saveBannerTogetherLiveAccess({
    version: BANNER_TOGETHER_LIVE_VERSION,
    roomId: ROOM_ID,
    placeId: PLACE_ID,
    roomSecret: ROOM_SECRET,
    participantId: LOCAL_PARTICIPANT_ID,
    participantVerifier: LOCAL_PARTICIPANT_VERIFIER,
    participantToken: LOCAL_PARTICIPANT_TOKEN,
    expiresAt: EXPIRES_AT,
  });

  renderPage({ roomId: ROOM_ID });

  await waitFor(() => {
    expect(mocks.joinRoom).toHaveBeenCalledTimes(1);
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
  });
  act(() => {
    sessionOptions.onSessionState({
      state: "reconnect-required",
      error: Object.assign(new Error("Inactive"), { status: 401 }),
    });
  });

  expect(
    await screen.findByText(/connection expired and is rejoining privately/i)
  ).toBeInTheDocument();
  await waitFor(() => {
    expect(mocks.joinRoom).toHaveBeenCalledTimes(2);
    expect(mocks.createSession).toHaveBeenCalledTimes(2);
  });
  expect(screen.getByRole("switch", { name: "Share my lists" })).not.toBeChecked();
});

test("joins a room with sharing off until the participant explicitly enables it", async () => {
  authenticate("JoiningAgent");
  mocks.fetchMembership.mockResolvedValue(membership({ todo: ["shared"] }));
  const inviteHash = createBannerTogetherLiveInviteHash({
    roomSecret: ROOM_SECRET,
  });

  renderPage({ roomId: ROOM_ID, hash: inviteHash });
  fireEvent.click(await screen.findByRole("button", { name: /^join room$/i }));

  expect(
    await screen.findByText("Joined. Your lists are still private.")
  ).toBeInTheDocument();
  const shareSwitch = screen.getByRole("switch", { name: "Share my lists" });
  const offlineShareSwitch = screen.getByRole("switch", {
    name: "Continue sharing while offline",
  });
  expect(shareSwitch).not.toBeChecked();
  expect(offlineShareSwitch).not.toBeChecked();
  expect(offlineShareSwitch).toBeDisabled();
  expect(session.publishSnapshot).not.toHaveBeenCalled();
  expect(mocks.joinRoom).toHaveBeenCalledWith(
    expect.objectContaining({
      roomId: ROOM_ID,
      participantId: GUEST_PARTICIPANT_ID,
      participantVerifier: GUEST_PARTICIPANT_VERIFIER,
    })
  );

  fireEvent.click(shareSwitch);
  await waitFor(() => expect(session.publishSnapshot).toHaveBeenCalledTimes(1));
  expect(mocks.encryptSnapshot).toHaveBeenCalledWith(
    expect.objectContaining({
      participantId: GUEST_PARTICIPANT_ID,
      agentName: "JoiningAgent",
      shareWhileOffline: false,
      lists: { todo: ["shared"], done: [], blacklist: [] },
    })
  );
  expect(shareSwitch).toBeChecked();
  expect(offlineShareSwitch).toBeEnabled();

  fireEvent.click(offlineShareSwitch);
  await waitFor(() => expect(session.publishSnapshot).toHaveBeenCalledTimes(2));
  expect(mocks.encryptSnapshot).toHaveBeenLastCalledWith(
    expect.objectContaining({
      shareWhileOffline: true,
      lists: { todo: ["shared"], done: [], blacklist: [] },
    })
  );
  expect(offlineShareSwitch).toBeChecked();

  fireEvent.click(shareSwitch);
  await waitFor(() => {
    expect(session.clearPublishedSnapshot.mock.calls.length).toBeGreaterThan(1);
  });
  expect(shareSwitch).not.toBeChecked();
  expect(offlineShareSwitch).not.toBeChecked();
  expect(offlineShareSwitch).toBeDisabled();
});

test("compares local lists with two named peers that explicitly share", async () => {
  authenticate("LocalAgent");
  const ownMembership = membership({
    todo: ["shared", "mine-only", "peer-hidden"],
  });
  mocks.fetchMembership.mockResolvedValue(ownMembership);
  mocks.joinRoom.mockResolvedValue(
    roomResponse({ peers: [PEER_ONE_ID, PEER_TWO_ID] })
  );
  mocks.decryptSnapshot.mockImplementation(({ participantId }) =>
    Promise.resolve(
      participantId === PEER_ONE_ID
        ? {
            ...membership({ todo: ["shared"] }),
            agentName: "AgentOne",
          }
        : {
            ...membership({
              todo: ["shared"],
              blacklist: ["peer-hidden"],
            }),
            agentName: "AgentTwo",
          }
    )
  );
  saveBannerTogetherLiveAccess({
    version: BANNER_TOGETHER_LIVE_VERSION,
    roomId: ROOM_ID,
    placeId: PLACE_ID,
    roomSecret: ROOM_SECRET,
    participantId: LOCAL_PARTICIPANT_ID,
    participantVerifier: LOCAL_PARTICIPANT_VERIFIER,
    participantToken: LOCAL_PARTICIPANT_TOKEN,
    expiresAt: EXPIRES_AT,
  });

  renderPage({ roomId: ROOM_ID });
  await waitFor(() => expect(mocks.createSession).toHaveBeenCalledTimes(1));

  await act(async () => {
    sessionOptions.onParticipantState({
      participantId: PEER_ONE_ID,
      state: "connected",
    });
    sessionOptions.onParticipantState({
      participantId: PEER_TWO_ID,
      state: "connected",
    });
    await sessionOptions.onSnapshot({
      participantId: PEER_ONE_ID,
      sequence: 1,
      envelope: ENVELOPE,
    });
    await sessionOptions.onSnapshot({
      participantId: PEER_TWO_ID,
      sequence: 1,
      envelope: ENVELOPE,
    });
  });

  expect(await screen.findByText("Shared Banner")).toBeInTheDocument();
  expect(screen.getByText("Everyone to-do")).toBeInTheDocument();
  expect(screen.getByText("AgentOne - sharing")).toBeInTheDocument();
  expect(screen.getByText("AgentTwo - sharing")).toBeInTheDocument();
  expect(screen.getByText(/AgentOne: 1 to do, 0 done, 0 hidden/)).toBeInTheDocument();

  fireEvent.mouseDown(screen.getByLabelText("Comparison"));
  fireEvent.click(
    await screen.findByRole("option", {
      name: "My to-do, nobody else hidden",
    })
  );
  expect(await screen.findByText("Mine Only Banner")).toBeInTheDocument();
  expect(screen.queryByText("Peer Hidden Banner")).not.toBeInTheDocument();

  act(() => {
    sessionOptions.onParticipantState({
      participantId: PEER_TWO_ID,
      state: "disconnected",
    });
  });
  expect(
    await screen.findByText(
      "AgentTwo - disconnected"
    )
  ).toBeInTheDocument();
  fireEvent.mouseDown(screen.getByLabelText("Comparison"));
  fireEvent.click(
    await screen.findByRole("option", {
      name: "My to-do, nobody else hidden",
    })
  );
  expect(await screen.findByText("Peer Hidden Banner")).toBeInTheDocument();

  act(() => {
    sessionOptions.onParticipantState({
      participantId: PEER_TWO_ID,
      state: "connected",
    });
  });
  expect(
    await screen.findByText("AgentTwo - sharing")
  ).toBeInTheDocument();
  fireEvent.mouseDown(screen.getByLabelText("Comparison"));
  fireEvent.click(
    await screen.findByRole("option", {
      name: "My to-do, nobody else hidden",
    })
  );
  expect(screen.queryByText("Peer Hidden Banner")).not.toBeInTheDocument();

  act(() => {
    sessionOptions.onParticipantState({
      participantId: PEER_ONE_ID,
      state: "left",
    });
    sessionOptions.onParticipantState({
      participantId: PEER_TWO_ID,
      state: "left",
    });
  });
  expect(
    await screen.findByText(/waiting for other people/i)
  ).toBeInTheDocument();
  expect(screen.queryByText(/Agent.* - left/)).not.toBeInTheDocument();
});

test("keeps an opted-in peer snapshot available after that peer goes offline", async () => {
  authenticate("LocalAgent");
  mocks.fetchMembership.mockResolvedValue(
    membership({ todo: ["shared", "mine-only"] })
  );
  mocks.joinRoom.mockResolvedValue(roomResponse({ peers: [PEER_ONE_ID] }));
  mocks.decryptSnapshot.mockResolvedValue({
    ...membership({ todo: ["shared"] }),
    agentName: "OfflineAgent",
    shareWhileOffline: true,
  });
  saveBannerTogetherLiveAccess({
    version: BANNER_TOGETHER_LIVE_VERSION,
    roomId: ROOM_ID,
    placeId: PLACE_ID,
    roomSecret: ROOM_SECRET,
    participantId: LOCAL_PARTICIPANT_ID,
    participantVerifier: LOCAL_PARTICIPANT_VERIFIER,
    participantToken: LOCAL_PARTICIPANT_TOKEN,
    expiresAt: EXPIRES_AT,
  });

  renderPage({ roomId: ROOM_ID });
  await waitFor(() => expect(mocks.createSession).toHaveBeenCalledTimes(1));

  await act(async () => {
    sessionOptions.onParticipantState({
      participantId: PEER_ONE_ID,
      state: "connected",
    });
    await sessionOptions.onSnapshot({
      participantId: PEER_ONE_ID,
      sequence: 1,
      envelope: ENVELOPE,
    });
  });

  expect(await screen.findByText("OfflineAgent - sharing")).toBeInTheDocument();
  expect(screen.getByText("Shared Banner")).toBeInTheDocument();

  act(() => {
    sessionOptions.onParticipantState({
      participantId: PEER_ONE_ID,
      state: "left",
    });
  });

  expect(
    await screen.findByText("OfflineAgent - sharing offline")
  ).toBeInTheDocument();
  expect(screen.getByText("Shared Banner")).toBeInTheDocument();
  expect(screen.getByText(/OfflineAgent: 1 to do.*offline snapshot from/i))
    .toBeInTheDocument();
  expect(screen.queryByText(/waiting for other people/i)).not.toBeInTheDocument();
});

test("leaves the ephemeral room and clears local access", async () => {
  authenticate();
  mocks.fetchMembership.mockResolvedValue(membership({ todo: [] }));
  mocks.joinRoom.mockResolvedValue(roomResponse());
  saveBannerTogetherLiveAccess({
    version: BANNER_TOGETHER_LIVE_VERSION,
    roomId: ROOM_ID,
    placeId: PLACE_ID,
    roomSecret: ROOM_SECRET,
    participantId: LOCAL_PARTICIPANT_ID,
    participantVerifier: LOCAL_PARTICIPANT_VERIFIER,
    participantToken: LOCAL_PARTICIPANT_TOKEN,
    expiresAt: EXPIRES_AT,
  });

  renderPage({ roomId: ROOM_ID });
  fireEvent.click(
    await screen.findByRole("button", { name: "Leave live room" })
  );

  await waitFor(() => {
    expect(session.close).toHaveBeenCalledWith({ notifyServer: true });
  });
  expect(loadBannerTogetherLiveAccess({ roomId: ROOM_ID, placeId: PLACE_ID })).toBeNull();
});

async function joinAsGuest(ownMembership = membership({ todo: ["shared"] })) {
  mocks.fetchMembership.mockResolvedValue(ownMembership);
  const inviteHash = createBannerTogetherLiveInviteHash({
    roomSecret: ROOM_SECRET,
  });

  renderPage({ roomId: ROOM_ID, hash: inviteHash });
  fireEvent.click(await screen.findByRole("button", { name: /^join room$/i }));
  expect(
    await screen.findByText("Joined. Your lists are still private.")
  ).toBeInTheDocument();
}

test("shares the Bannergress agent name, not a token claim, with the room", async () => {
  authenticate("UserAgent");
  saveBannergressAuthData({
    ...JSON.parse(window.localStorage.getItem("openbanners-bannergress-auth")),
    idToken: createJwt({
      iss: "https://login.example",
      sub: "live-page-user",
      preferred_username: "TokenClaim",
    }),
  });
  await joinAsGuest();

  expect(await screen.findByText(/You \(UserAgent\)/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("switch", { name: "Share my lists" }));
  await waitFor(() => expect(session.publishSnapshot).toHaveBeenCalledTimes(1));
  expect(mocks.encryptSnapshot).toHaveBeenCalledWith(
    expect.objectContaining({ agentName: "UserAgent" })
  );
  expect(global.fetch).toHaveBeenCalledWith(
    "https://api.bannergress.com/user",
    expect.anything()
  );
});

test("sends the snapshot again when the agent name arrives after sharing started", async () => {
  authenticate("LateAgent");
  let releaseUser;
  const lateUser = new Promise((resolve) => {
    releaseUser = resolve;
  });
  userReply = () => lateUser;
  await joinAsGuest();

  fireEvent.click(screen.getByRole("switch", { name: "Share my lists" }));
  await waitFor(() => expect(session.publishSnapshot).toHaveBeenCalledTimes(1));
  expect(mocks.encryptSnapshot.mock.calls[0][0].agentName ?? null).toBeNull();
  expect(
    await screen.findByText("Your lists are now shared with connected room members.")
  ).toBeInTheDocument();

  await act(async () => {
    releaseUser({ agent: { name: "LateAgent" } });
    await lateUser;
  });

  await waitFor(() => expect(session.publishSnapshot).toHaveBeenCalledTimes(2));
  const [first, second] = mocks.encryptSnapshot.mock.calls.map(([args]) => args);
  expect(second).toEqual(
    expect.objectContaining({
      agentName: "LateAgent",
      capturedAt: first.capturedAt,
      lists: first.lists,
      shareWhileOffline: false,
    })
  );
  expect(second.sequence).toBeGreaterThan(first.sequence);
  expect(session.publishSnapshot.mock.calls[1][0].sequence).toBe(second.sequence);
  expect(screen.getByText(/You \(LateAgent\)/)).toBeInTheDocument();
  // A name-only update keeps the sharing message instead of a refresh notice.
  expect(
    screen.getByText("Your lists are now shared with connected room members.")
  ).toBeInTheDocument();
  expect(
    screen.queryByText("The refreshed list snapshot is now shared.")
  ).not.toBeInTheDocument();

  // Nothing changes after that: no further snapshots.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(session.publishSnapshot).toHaveBeenCalledTimes(2);
});

test("falls back to You / Participant labels for accounts without an agent name", async () => {
  authenticate(null);
  mocks.joinRoom.mockResolvedValue(
    roomResponse({ participantId: GUEST_PARTICIPANT_ID, peers: [PEER_ONE_ID] })
  );
  mocks.decryptSnapshot.mockResolvedValue(membership({ todo: ["shared"] }));
  await joinAsGuest();

  await waitFor(() =>
    expect(global.fetch).toHaveBeenCalledWith(
      "https://api.bannergress.com/user",
      expect.anything()
    )
  );
  fireEvent.click(screen.getByRole("switch", { name: "Share my lists" }));
  await waitFor(() => expect(session.publishSnapshot).toHaveBeenCalledTimes(1));
  expect(mocks.encryptSnapshot.mock.calls[0][0].agentName ?? null).toBeNull();
  expect(screen.getByText(/^You - sharing$/)).toBeInTheDocument();

  await act(async () => {
    sessionOptions.onParticipantState({
      participantId: PEER_ONE_ID,
      state: "connected",
    });
    await sessionOptions.onSnapshot({
      participantId: PEER_ONE_ID,
      sequence: 1,
      envelope: ENVELOPE,
    });
  });
  expect(
    await screen.findByText(`Participant ${PEER_ONE_ID.slice(0, 4)} - sharing`)
  ).toBeInTheDocument();
});

test("sorts and filters an active room locally without changing matches or sharing", async () => {
  authenticate();
  const catalog = [
    { id: "alpha", title: "Alpha", lengthMeters: 4000, numberOfMissions: 18, numberOfDisabledMissions: 0 },
    { id: "beta", title: "Beta", lengthMeters: 3000, numberOfMissions: 12, numberOfDisabledMissions: 1 },
    { id: "delta", title: "Delta", lengthMeters: 1000, numberOfMissions: 6, numberOfDisabledMissions: 6 },
    { id: "gamma", title: "Gamma", lengthMeters: 5000, numberOfMissions: 24 },
    { id: "omega", title: "Omega" },
  ];
  const sharedLists = membership({ todo: [...catalog.map(({ id }) => id), "missing"] });
  mocks.fetchCatalog.mockResolvedValue(catalog);
  mocks.decryptSnapshot.mockResolvedValue({ ...sharedLists, agentName: "AgentOne" });
  await joinAsGuest(sharedLists);
  await act(async () => {
    sessionOptions.onParticipantState({ participantId: PEER_ONE_ID, state: "connected" });
    await sessionOptions.onSnapshot({ participantId: PEER_ONE_ID, sequence: 1, envelope: ENVELOPE });
  });

  const titles = () => [...screen.getByRole("list", { name: "Matching banners" }).querySelectorAll("a")]
    .map((link) => catalog.find(({ id }) => link.getAttribute("href") === `/banner/${id}`)?.title);
  const openFilters = () => fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
  const closeMenu = () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  const chooseSort = async (option) => {
    fireEvent.click(screen.getByRole("button", { name: /^Sort:/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: option }));
  };

  await screen.findByText("Alpha");
  expect(titles()).toEqual(["Alpha", "Gamma", "Omega"]);
  expect(screen.getByText(/1 shared list entry matches this comparison but cannot be shown/)).toBeInTheDocument();
  expect(screen.getByText("5 banners")).toBeInTheDocument();

  openFilters();
  const showOffline = await screen.findByRole("checkbox", { name: "Show offline banners" });
  expect(showOffline).not.toBeChecked();
  fireEvent.click(showOffline);
  fireEvent.click(screen.getByRole("button", { name: "< 5 km" }));
  fireEvent.click(screen.getByRole("button", { name: "12+" }));
  closeMenu();
  await chooseSort("Distance");
  expect(titles()).toEqual(["Alpha", "Beta"]);
  await chooseSort("Distance");
  expect(titles()).toEqual(["Beta", "Alpha"]);
  expect(screen.getByRole("button", { name: "Sort: Shortest first" })).toBeVisible();

  openFilters();
  await screen.findByRole("checkbox", { name: "Show offline banners" });
  fireEvent.click(screen.getByRole("button", { name: "< 5 km" }));
  fireEvent.click(screen.getByRole("button", { name: "12+" }));
  // Switching to custom distance lets this viewer filter out every card.
  fireEvent.click(screen.getByRole("group", { name: "Distance" }).querySelector("button:last-child"));
  fireEvent.change(screen.getByRole("spinbutton", { name: "Maximum km" }), { target: { value: "1" } });
  closeMenu();
  expect(screen.getByText("No banners matched this selection.")).toBeInTheDocument();
  expect(screen.getByText("5 banners")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  expect(titles()).toEqual(["Alpha", "Gamma", "Omega"]);
  expect(screen.getByRole("button", { name: "Sort: Shortest first" })).toBeVisible();
  expect(mocks.fetchCatalog).toHaveBeenCalledTimes(1);
  expect(session.publishSnapshot).not.toHaveBeenCalled();
});
