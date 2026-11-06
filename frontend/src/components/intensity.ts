// How intense the music is right now, 0 (calm) to 1 (frantic), for the visualizers that
// change their whole behaviour with it (the lava lamp).
//
// From the perceived loudness (loudness.ts), over about a second and a half: its absolute
// level (a calm song stays calm), pulled down when the song is below its own recent
// average (the calm part of a metal song is calm, although mastered loud) and lifted a
// little when above. Tuned on songs of the library (Empty Walls, Zombie) against their
// sections; the perceived loudness predicted them about five times better than a plain
// average of the spectrum with its treble. Spectral flux, spectral flatness and
// perceptual sharpness were tried as well and did not help.

const SCALE = 80; // perceived loudness → energy (about 0.3 to 0.95 on music)
const ABSOLUTE: [number, number] = [0.45, 1.0]; // energy → 0 and → 1
const MEMORY = 30; // seconds of the song's average
const SILENCE = 0.4; // quieter: not counted in the average (near-silent starts, gaps)
const CONTRAST = 3; // a difference with the average, times this
const LIFT = 0.25; // the most a song louder than its average is lifted
const FEATURE = 1.5; // seconds the loudness is averaged over
const RISE = 0.5; // seconds to follow a more intense part
const SETTLE = 2; // seconds to calm down

export class IntensityMeter {
  intensity = 0;
  private energy: number | null = null;
  private baseline: number | null = null;
  private heard = 0; // seconds of sound so far (the average starts as a plain one)

  /** A new song: its average starts over. */
  reset(): void {
    this.baseline = null;
    this.heard = 0;
  }

  /** `loudness`: the perceived loudness now; `dt`: seconds since the last call. */
  update(loudness: number, dt: number): number {
    if (dt <= 0) return this.intensity;
    const now = loudness / SCALE;
    this.energy = this.energy === null ? now : this.energy + (now - this.energy) * (1 - Math.exp(-dt / FEATURE));
    const energy = this.energy;
    if (energy > SILENCE) {
      this.heard += dt;
      this.baseline ??= energy;
      // A plain average over the first seconds of sound, then a moving one.
      this.baseline += (energy - this.baseline) * Math.min(1, dt / Math.min(MEMORY, this.heard));
    }
    const relative = this.baseline === null ? 0 : Math.min(LIFT, (energy - this.baseline) * CONTRAST);
    const absolute = Math.min(1, Math.max(0, (energy - ABSOLUTE[0]) / (ABSOLUTE[1] - ABSOLUTE[0])));
    const target = Math.min(1, Math.max(0, absolute + relative));
    const seconds = target > this.intensity ? RISE : SETTLE;
    this.intensity += (target - this.intensity) * (1 - Math.exp(-dt / seconds));
    return this.intensity;
  }
}

/** The mean of `bands[from..to)`. */
export function average(bands: ArrayLike<number>, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += bands[i] ?? 0;
  return sum / (to - from);
}
