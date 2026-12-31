// Audiobooks and podcasts: the bookmark's saves and removals, sent one at a time. Each says
// which bookmark it follows (see bookmarkSync.ts): two sent at once would name the same one,
// and the second be refused because of the first, as if another device had moved the book.

import type { CheckedBookmark } from "../api/native";
import { bookOf } from "./bookmarkSync";
import type { Track } from "./engine";

export interface BookmarkSave {
  track: Track;
  seen: string | null; // the latest bookmark known of its book (its `changedAt`)
  send(seen: string | null, keepalive: boolean): Promise<CheckedBookmark>;
}

export function createBookmarkSender(answered: (track: Track, result: CheckedBookmark | null) => void) {
  let waiting: BookmarkSave[] = [];
  let sending = 0;
  let current: BookmarkSave | null = null; // the others wait for its answer
  let idle: (() => void)[] = [];

  async function send(save: BookmarkSave, keepalive: boolean): Promise<void> {
    sending++;
    const result = await save.send(save.seen, keepalive).catch(() => null); // offline: the next one
    sending--;
    const book = bookOf(save.track);
    if (result?.saved) {
      const seen = result.bookmark?.changedAt ?? null;
      for (const next of waiting) if (bookOf(next.track) === book) next.seen = seen;
    } else if (result) {
      // Another device moved the book: what was still to save is outdated.
      waiting = waiting.filter((next) => bookOf(next.track) !== book);
    }
    answered(save.track, result);
  }

  async function run(): Promise<void> {
    while ((current = waiting.shift() ?? null)) await send(current, false);
    idle.forEach((resolve) => resolve());
    idle = [];
  }

  return {
    /** Sent after the ones before it; a newer one for the same file replaces it meanwhile.
     * `now`: the page is closing, everything goes at once. */
    add(save: BookmarkSave, now = false): void {
      waiting = waiting.filter((other) => other.track.id !== save.track.id);
      waiting.push(save);
      if (now) for (const each of waiting.splice(0)) void send(each, true);
      else if (!current) void run();
    },
    /** Something is being saved: what the server says of the bookmark is not final. */
    get busy(): boolean {
      return sending > 0 || waiting.length > 0;
    },
    /** Once everything to save for this track's book was answered. */
    settled(track: Track): Promise<void> {
      const book = bookOf(track);
      const pending = [current, ...waiting].some((save) => save && bookOf(save.track) === book);
      return pending ? new Promise((resolve) => idle.push(resolve)) : Promise.resolve();
    },
  };
}
