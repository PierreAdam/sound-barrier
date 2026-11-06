// What the scene styles (lava lamp, storm, rainy window) follow in the music: its intensity
// (intensity.ts, from the perceived loudness), the bass and the kicks.

import { average, IntensityMeter } from "./intensity";
import { PerceivedLoudness } from "./loudness";
import { band, type Frame } from "./visualizerFrame";

const BANDS = 32;

export class MusicFeel {
  bass = 0; // 0..1, quick
  kick = 0; // 0..1, a sudden rise of the bass, fading in a few tenths of a second
  private readonly meter = new IntensityMeter();
  private readonly bands = new Float32Array(BANDS);
  private previousBass = 0;
  private track: string | null = null;
  private loudness: PerceivedLoudness | null = null;
  private decibels: Float32Array<ArrayBuffer> | null = null;

  /** 0 (calm) to 1 (frantic). */
  get intensity(): number {
    return this.meter.intensity;
  }

  /** Follows the music of this frame (`dt`: seconds since the last one). Paused: nothing changes. */
  update(frame: Frame, dt: number): void {
    if (frame.track !== this.track) {
      this.track = frame.track;
      this.meter.reset(); // a new song: compared with itself only
    }
    if (!frame.playing || dt <= 0) return;
    for (let i = 0; i < BANDS; i++) this.bands[i] = band(frame.frequencies, frame.usable, i, BANDS);
    const bass = average(this.bands, 0, 4);
    this.bass += (bass - this.bass) * (1 - Math.exp(-dt / 0.08));
    const jump = Math.max(0, bass - this.previousBass * 1.05);
    this.previousBass = bass;
    this.kick = Math.max(this.kick * Math.exp(-dt / 0.15), Math.min(1, jump * 6));
    const { detail } = frame;
    if (!detail) return;
    if (!this.loudness || this.decibels?.length !== detail.frequencyBinCount) {
      this.loudness = new PerceivedLoudness(detail.frequencyBinCount, detail.context.sampleRate);
      this.decibels = new Float32Array(detail.frequencyBinCount);
    }
    if (this.decibels) {
      detail.getFloatFrequencyData(this.decibels);
      this.meter.update(this.loudness.of(this.decibels), dt);
    }
  }
}
