// What this tab could not play, said in the player bar (remote/mode.ts: its notice).

import { getModeNotice, setModeNotice } from "../remote/mode";
import type { PlaybackProblem } from "./engine";

const SKIPPED_MS = 12_000;

let shown: string | null = null;

function clear(text: string | null): void {
  if (text !== null && getModeNotice() === text) setModeNotice(null);
}

export function showProblem({ track, stopped }: PlaybackProblem): void {
  const text = stopped
    ? `“${track.title}” cannot be played: check the connection, then press play`
    : `“${track.title}” could not be played: skipped`;
  shown = stopped ? text : null;
  setModeNotice(text);
  if (!stopped) setTimeout(() => clear(text), SKIPPED_MS);
}

/** Playing again: what stopped it is over. */
export function clearProblem(): void {
  clear(shown);
  shown = null;
}
