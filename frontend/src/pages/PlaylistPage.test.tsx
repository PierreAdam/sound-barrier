import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

import { PlaylistPage } from "./PlaylistPage";

const session = vi.hoisted(() => ({ client: { username: "me", call: vi.fn() }, user: { username: "me" } }));

vi.mock("../auth/AuthContext", () => ({ useSession: () => session }));
vi.mock("../player/PlayerContext", () => ({
  songToTrack: (song: unknown) => song,
  usePlayer: () => ({ engine: {}, state: {} }),
}));
vi.mock("../components/CoverArt", () => ({ CoverArt: () => null }));

afterEach(() => vi.unstubAllGlobals());

it("removes one song at a time: positions change with each removal", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const songs = ["one", "two", "three"];
  const waiting: { method: string; finish(): void }[] = []; // requests in progress
  session.client.call.mockImplementation(
    (method: string, params: { songIndexToRemove?: number }) =>
      new Promise((resolve) => {
        const finish = () => {
          if (method === "updatePlaylist") songs.splice(params.songIndexToRemove!, 1);
          const entry = songs.map((title) => ({ id: title, title }));
          resolve({ playlist: { id: "p", name: "P", owner: "me", songCount: songs.length, duration: 0, entry } });
        };
        waiting.push({ method, finish });
      }),
  );
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const answer = async () => act(async () => waiting.shift()!.finish());
  const button = (title: string) =>
    container.querySelector<HTMLButtonElement>(`[aria-label="Remove ${title} from the playlist"]`);

  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/playlists/p"]}>
        <Routes>
          <Route path="/playlists/:id" element={<PlaylistPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await answer();

  await act(async () => button("one")!.click());
  await act(async () => button("two")!.click()); // too early: the server has not answered
  expect(waiting.map((r) => r.method)).toEqual(["updatePlaylist"]);
  await answer();
  await act(async () => button("two")!.click()); // too early: the list is not up to date
  expect(waiting.map((r) => r.method)).toEqual(["getPlaylist"]);
  await answer();

  expect(button("one")).toBeNull();
  await act(async () => button("two")!.click());
  await answer();
  expect(songs).toEqual(["three"]);

  await act(async () => root.unmount());
  container.remove();
});
