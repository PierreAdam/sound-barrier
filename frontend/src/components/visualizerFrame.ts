// What every visualizer style is given at each frame (Visualizer.tsx), and the helpers they
// share. Apart from visualizerStyles.ts so that the styles in their own modules (lava lamp,
// storm, rainy window) do not import the list that imports them.

/** What a style gets at each frame. */
export interface Frame {
  context: CanvasRenderingContext2D | null; // null for the WebGL styles
  track: string | null; // the song playing (a new one: the intensity starts over)
  detail: AnalyserNode | null; // finer, unsmoothed analyser (the perceived loudness)
  canvas: HTMLCanvasElement;
  width: number; // device pixels
  height: number;
  ratio: number; // device pixels per CSS pixel
  frequencies: Uint8Array; // 0..255 per bin
  wave: Uint8Array; // the sound wave, 128 = silence
  usable: number; // frequency bins worth showing (the top of the spectrum is mostly empty)
  color: string; // the accent, as "rgb(r, g, b)"
  playing: boolean;
  elapsed: number; // milliseconds since the previous frame
}

/** Draws a frame. `dispose`: gives back what it holds on the GPU, when the visualizer closes. */
export type Renderer = ((frame: Frame) => void) & { dispose?: () => void };

/**
 * The loudest bin of band `i` of `n`, 0..1: low frequencies spread out (`power` 2: a
 * squared scale; closer to 1, fewer bands share the few bass bins).
 */
export function band(frequencies: Uint8Array, usable: number, i: number, n: number, power = 2): number {
  const from = Math.floor((i / n) ** power * usable);
  const to = Math.max(from + 1, Math.floor(((i + 1) / n) ** power * usable));
  let peak = 0;
  for (let bin = from; bin < to; bin++) peak = Math.max(peak, frequencies[bin] ?? 0);
  return peak / 255;
}
