import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { CheckedBookmark, LatestBookmark, SyncedBookmark } from "../api/native";
import type { SubsonicClient } from "../api/subsonic";
import type { ScreenChannel } from "../cast/tv/channel";
import { SCREEN_TARGET, screenLink } from "../cast/tv/screenLink";
import { EMPTY_SNAPSHOT } from "../remote/RemoteController";
import { controlTarget, getModeNotice, getPlayerMode, playHere } from "../remote/mode";
import { enableRemoteTarget, getRemoteTarget } from "../remote/target";
import type { PlayerEngine, Track } from "./engine";
import { PlayerProvider, useLocalPlayer, useResumeNotice } from "./PlayerContext";

const native = vi.hoisted(() => ({ api: {} as Record<string, unknown> }));
const session = vi.hoisted(() => ({
  client: { url: (_: string, { id }: { id: string }) => `/stream/${id}`, call: () => Promise.resolve({}) },
  user: { username: "me" },
}));
vi.mock("../api/native", () => ({ api: native.api, ApiError: class extends Error {} }));
vi.mock("../auth/AuthContext", () => ({ useSession: () => session }));
vi.mock("../preferences/PreferencesContext", () => ({
  usePreferences: () => ({ preferences: null, update: () => undefined }),
}));

const book = (n: number): Track => ({
  id: `f${n}`,
  title: `Part ${n}`,
  albumId: "book",
  spokenKind: "audiobooks",
  longForm: true,
  durationSeconds: 3600,
});

// The page's audio elements, as a browser's: loaded, and playing until paused.
const audios = new Set<HTMLMediaElement>();
let plays = 0;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  plays = 0;
  audios.clear();
  const paused = new WeakMap<HTMLMediaElement, boolean>();
  const time = new WeakMap<HTMLMediaElement, number>();
  const audio = HTMLMediaElement.prototype;
  vi.spyOn(audio, "paused", "get").mockImplementation(function (this: HTMLMediaElement) {
    return paused.get(this) ?? true;
  });
  vi.spyOn(audio, "readyState", "get").mockReturnValue(4);
  vi.spyOn(audio, "currentTime", "get").mockImplementation(function (this: HTMLMediaElement) {
    return time.get(this) ?? 0;
  });
  vi.spyOn(audio, "currentTime", "set").mockImplementation(function (this: HTMLMediaElement, seconds: number) {
    time.set(this, seconds);
  });
  vi.spyOn(audio, "src", "set").mockImplementation(function (this: HTMLMediaElement) {
    time.set(this, 0); // a new source starts at 0
  });
  vi.spyOn(audio, "load").mockImplementation(() => undefined);
  vi.spyOn(audio, "play").mockImplementation(function (this: HTMLMediaElement) {
    plays++;
    audios.add(this);
    paused.set(this, false);
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  vi.spyOn(audio, "pause").mockImplementation(function (this: HTMLMediaElement) {
    if (paused.get(this) ?? true) return;
    paused.set(this, true);
    this.dispatchEvent(new Event("pause"));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  playHere();
});

/** The server's bookmarks (services/bookmarks.py): a save following an older one is refused. */
function server() {
  let clock = 0;
  let latest: SyncedBookmark | null = null;
  const refused: number[] = [];
  const later = <T,>(answer: () => T) => new Promise<T>((resolve) => setTimeout(() => resolve(answer()), 5));
  Object.assign(native.api, {
    getQueue: () => new Promise(() => undefined),
    saveQueue: () => Promise.resolve({ revision: 1 }),
    getLatestBookmark: () => later((): LatestBookmark => ({ bookmark: latest, moved: false })),
    saveBookmark: (songId: string, body: { positionMs: number; seen: string | null; source: string }) =>
      later((): CheckedBookmark => {
        if (latest && (body.seen === null || latest.changedAt > body.seen)) {
          refused.push(body.positionMs);
          return { saved: false, bookmark: latest };
        }
        latest = { songId, positionMs: body.positionMs, changedAt: String(++clock).padStart(4, "0"), source: null };
        return { saved: true, bookmark: latest };
      }),
  });
  return { refused, latest: () => latest, clear: () => (latest = null) };
}

async function mounted() {
  let engine: PlayerEngine | null = null;
  let forget = () => undefined as void;
  function Probe() {
    engine = useLocalPlayer();
    forget = useResumeNotice().forget;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <PlayerProvider>
        <Probe />
      </PlayerProvider>,
    ),
  );
  return { engine: engine! as PlayerEngine, forget: () => forget(), signOut: () => act(async () => root.unmount()) };
}

const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

it("seeking twice quickly in an audiobook stays there, playing", async () => {
  const { refused, latest } = server();
  const { engine, signOut } = await mounted();
  await act(async () => engine.playQueue([book(1)]));
  await wait(40);
  await act(async () => engine.seek(600));
  await act(async () => engine.seek(1200));
  await wait(40);
  expect(refused).toEqual([]);
  expect(engine.getSnapshot()).toMatchObject({ playing: true, position: 1200 });
  expect(latest()?.positionMs).toBe(1_200_000);
  await signOut();
});

it("a book started over does not go back to where it was", async () => {
  const { latest, clear } = server();
  const { engine, forget, signOut } = await mounted();
  await act(async () => engine.playQueue([book(1), book(2)], 1));
  await wait(40);
  await act(async () => engine.seek(600));
  await wait(40);
  expect(latest()).toMatchObject({ songId: "f2", positionMs: 600_000 });
  // As the book's page does ("Start from the beginning").
  clear();
  await act(async () => {
    forget();
    engine.playQueue([book(1), book(2)], 0, 0);
  });
  await wait(40);
  expect(engine.getSnapshot()).toMatchObject({ index: 0, position: 0, playing: true });
  expect(latest()).toMatchObject({ songId: "f1", positionMs: 0 });
  await signOut();
});

it("signing out while playing on the TV stops everything, for the next user too", async () => {
  server();
  const { engine, signOut } = await mounted();
  const sent: string[] = [];
  let receive: Parameters<ScreenChannel["onMessage"]>[0] = () => undefined;
  const channel = {
    send: (message: { type: string }) => sent.push(message.type),
    onMessage: (listener: typeof receive) => (receive = listener),
    onClose: () => undefined,
    close: () => undefined,
  } as unknown as ScreenChannel;
  await act(async () => {
    enableRemoteTarget();
    screenLink.start(channel, {} as SubsonicClient, "TV", [], () => undefined);
    controlTarget(SCREEN_TARGET, "TV", "screen");
  });
  const song: Track = { id: "a", title: "A" };
  const { queue: _queue, keys: _keys, ...rest } = EMPTY_SNAPSHOT;
  await act(async () => {
    receive({ type: "queue", queue: { revision: 1, keys: [7], tracks: [song] } });
    receive({
      type: "state",
      state: { ...rest, index: 0, current: song, currentKey: 7, playing: true, rate: 1, queueRevision: 1 },
    });
  });
  expect(screenLink.takeBack()?.playing).toBe(true);

  await signOut();
  expect(sent).toContain("bye");
  expect(plays).toBe(0);
  expect(engine.getSnapshot().playing).toBe(false);
  expect(getPlayerMode()).toEqual({ kind: "local" });
  expect(getRemoteTarget()).toEqual({ kind: "off" });
});

it("says what it cannot play until something plays again", async () => {
  server();
  const { engine, signOut } = await mounted();
  await act(async () => engine.playQueue([{ id: "a", title: "Song A" }]));
  await act(async () => [...audios][0]!.dispatchEvent(new Event("error")));
  expect(engine.getSnapshot().playing).toBe(false);
  expect(getModeNotice()).toContain("Song A");
  await act(async () => engine.togglePlay());
  expect(engine.getSnapshot().playing).toBe(true);
  expect(getModeNotice()).toBeNull();
  await signOut();
});
