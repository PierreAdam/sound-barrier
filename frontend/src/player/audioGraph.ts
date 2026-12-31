// Web Audio analyser for the visualizers, fed by both decks of the player.
//
// Created the first time a visualizer is shown (never before: until then playback does
// not depend on Web Audio at all). A media element can only be connected once, so the
// graph is kept for the whole page life; a new player (signed in again) joins it. Streams
// come from our own origin: the analyser can read them (cross-origin audio would be silent
// once connected).

import type { PlayerController } from "./controller";

interface Graph {
  context: AudioContext;
  analyser: AnalyserNode;
  /** Finer and unsmoothed (2048 points): the perceived loudness of the lava lamp. */
  detail: AnalyserNode;
  sources: Map<HTMLMediaElement, MediaElementAudioSourceNode>;
}

let graph: Graph | null = null;

export function analyserFor(engine: PlayerController): AnalyserNode | null {
  const elements = engine.audioElements.filter((e): e is HTMLAudioElement => e instanceof HTMLMediaElement);
  if (graph) {
    if (elements.length) connect(graph, elements);
    resumeAudio();
    return graph.analyser;
  }
  if (typeof window.AudioContext !== "function") return null;
  if (!elements.length) return null;
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.78;
  const detail = context.createAnalyser();
  detail.fftSize = 2048;
  detail.smoothingTimeConstant = 0;
  analyser.connect(context.destination);
  graph = { context, analyser, detail, sources: new Map() };
  connect(graph, elements);
  resumeAudio();
  return analyser;
}

/** The player's elements feed the graph, instead of a previous player's. */
function connect({ context, analyser, detail, sources }: Graph, elements: HTMLMediaElement[]): void {
  for (const [element, source] of sources) {
    if (elements.includes(element)) continue;
    source.disconnect();
    sources.delete(element);
  }
  for (const element of elements) {
    if (sources.has(element)) continue;
    const source = context.createMediaElementSource(element);
    source.connect(analyser);
    source.connect(detail);
    sources.set(element, source);
  }
}

/** The finer analyser (once analyserFor made the graph). */
export function detailAnalyser(): AnalyserNode | null {
  return graph?.detail ?? null;
}

/** Browsers start (or leave) an AudioContext suspended until a user gesture: while it is,
 * the connected decks are silent. Called on play. */
export function resumeAudio(): void {
  if (graph?.context.state === "suspended") void graph.context.resume();
}

/** Paused: the AudioContext stops too. Left running, Chrome on Android replayed its last
 * buffer when its audio output restarted (e.g. after switching apps): the moment paused,
 * heard again. Resumed on play (resumeAudio). */
export function suspendAudio(): void {
  if (graph?.context.state === "running") void graph.context.suspend();
}
