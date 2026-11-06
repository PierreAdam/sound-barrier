import { describe, expect, it } from "vitest";

import { IntensityMeter } from "./intensity";

/** Plays `seconds` at this perceived loudness, 30 frames a second; the intensity at the end. */
function play(meter: IntensityMeter, seconds: number, loudness: number): number {
  for (let t = 0; t < seconds * 30; t++) meter.update(loudness, 1 / 30);
  return meter.intensity;
}

// Perceived loudness measured on songs of the library (the sections of Empty Walls, Zombie).
const METAL = 73.5;
const METAL_CALM_PART = 57;
const ROCK_CHORUS = 57;
const QUIET_INTRO = 35;

describe("IntensityMeter", () => {
  it("is high on metal and drops in its calm part, although it stays loud", () => {
    const meter = new IntensityMeter();
    expect(play(meter, 25, METAL)).toBeGreaterThan(0.8);
    expect(play(meter, 10, METAL_CALM_PART)).toBeLessThan(0.35);
  });

  it("keeps a quiet song calm", () => {
    expect(play(new IntensityMeter(), 60, QUIET_INTRO)).toBeLessThan(0.15);
  });

  it("ranks a rock chorus after a quiet intro below metal", () => {
    const meter = new IntensityMeter();
    play(meter, 12, QUIET_INTRO);
    const chorus = play(meter, 25, ROCK_CHORUS);
    expect(chorus).toBeGreaterThan(0.55);
    expect(chorus).toBeLessThan(play(new IntensityMeter(), 25, METAL));
  });

  it("starts the average over for a new song", () => {
    const meter = new IntensityMeter();
    play(meter, 40, METAL);
    meter.reset();
    // The new song's chorus is not compared with the previous song.
    expect(play(meter, 20, ROCK_CHORUS)).toBeGreaterThan(0.3);
  });
});
