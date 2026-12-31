import { describe, expect, it } from "vitest";

import type { CheckedBookmark } from "../api/native";
import { createBookmarkSender } from "./bookmarkSaves";
import type { Track } from "./engine";

const file = (n: number, book = "book"): Track => ({
  id: `${book}-f${n}`,
  title: `Part ${n}`,
  albumId: book,
  spokenKind: "audiobooks",
  longForm: true,
});

/** The server as services/bookmarks.py: refuses what follows an older bookmark. */
function setup() {
  let clock = 0;
  const latest = new Map<string, string>();
  const sent: string[] = [];
  const waiting: (() => void)[] = [];
  const results: (boolean | null)[] = [];
  const sender = createBookmarkSender((_, result) => results.push(result && result.saved));
  const save = (track: Track, position: number, seen: string | null, now = false) =>
    sender.add(
      {
        track,
        seen,
        send: (known, keepalive) =>
          new Promise<CheckedBookmark>((resolve, reject) => {
            sent.push(`${track.id} ${position}${keepalive ? " now" : ""}`);
            waiting.push(() => {
              if (position < 0) return reject(new Error("offline"));
              const found = latest.get(track.albumId!) ?? null;
              const saved = found === null || (known !== null && found <= known);
              if (saved) latest.set(track.albumId!, String(++clock).padStart(3, "0"));
              const changedAt = latest.get(track.albumId!)!;
              resolve({ saved, bookmark: { songId: track.id, positionMs: position, changedAt, source: null } });
            });
          }),
      },
      now,
    );
  const answer = async () => {
    waiting.shift()!();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return { sender, save, sent, results, answer, latest };
}

describe("bookmark sender", () => {
  it("is not refused by its own save just before (seeking twice quickly)", async () => {
    const { sender, save, sent, results, answer } = setup();
    save(file(1), 100, null);
    save(file(1), 200, null);
    save(file(1), 300, null); // replaces the one before, still waiting
    expect(sent).toEqual(["book-f1 100"]);
    expect(sender.busy).toBe(true);
    await answer();
    await answer();
    expect(sent).toEqual(["book-f1 100", "book-f1 300"]);
    expect(results).toEqual([true, true]);
    expect(sender.busy).toBe(false);
  });

  it("drops what was still to save once another device moved the book", async () => {
    const { save, sent, results, answer, latest } = setup();
    latest.set("book", "900");
    save(file(1), 100, "001");
    save(file(1), 200, "001");
    save(file(1, "other"), 50, null);
    await answer();
    await answer();
    expect(sent).toEqual(["book-f1 100", "other-f1 50"]);
    expect(results).toEqual([false, true]);
  });

  it("goes on after a save that failed", async () => {
    const { save, results, answer } = setup();
    save(file(1), -1, null);
    save(file(2), 10, null);
    await answer();
    await answer();
    expect(results).toEqual([null, true]);
  });

  it("sends everything at once when the page closes", () => {
    const { save, sent } = setup();
    save(file(1), 100, null);
    save(file(2), 200, null);
    save(file(3), 300, null, true);
    expect(sent).toEqual(["book-f1 100", "book-f2 200 now", "book-f3 300 now"]);
  });

  it("tells when a book is settled", async () => {
    const { sender, save, answer } = setup();
    let settled = false;
    save(file(1), 100, null);
    void sender.settled(file(2)).then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await answer();
    expect(settled).toBe(true);
    await sender.settled(file(2));
  });
});
