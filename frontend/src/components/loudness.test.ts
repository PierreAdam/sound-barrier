import { describe, expect, it } from "vitest";

import { barkLimits, NUMBER_OF_BARK_BANDS, PerceivedLoudness } from "./loudness";

describe("perceived loudness", () => {
  it("splits the spectrum in Bark bands, narrow in the bass", () => {
    const limits = barkLimits(1024, 48000);
    expect(limits).toHaveLength(NUMBER_OF_BARK_BANDS + 1);
    expect(limits[0]).toBe(0);
    expect(limits[NUMBER_OF_BARK_BANDS]).toBe(1023);
    for (let i = 1; i < limits.length; i++) expect(limits[i]).toBeGreaterThan(limits[i - 1] ?? 0);
    // The first band holds a few bins (low frequencies), the last ones many.
    expect((limits[1] ?? 0) - (limits[0] ?? 0)).toBeLessThan((limits[24] ?? 0) - (limits[23] ?? 0));
  });

  it("is zero for silence and grows with the sound, compressed like the ear", () => {
    const loudness = new PerceivedLoudness(1024, 48000);
    expect(loudness.of(new Float32Array(1024).fill(-Infinity))).toBe(0);
    const quiet = loudness.of(new Float32Array(1024).fill(-80));
    const loud = loudness.of(new Float32Array(1024).fill(-40));
    // 40 dB more is 100 times the amplitude: 100^0.23 ≈ 2.9 times the loudness.
    expect(loud / quiet).toBeCloseTo(100 ** 0.23, 3);
  });
});
