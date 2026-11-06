import { describe, expect, it } from "vitest";

import { band, VISUALIZER_STYLES, withAlpha } from "./visualizerStyles";

describe("visualizer styles", () => {
  it("makes a color see-through", () => {
    expect(withAlpha("rgb(82, 199, 104)", 0.5)).toBe("rgba(82, 199, 104, 0.5)");
    expect(withAlpha("rgba(1, 2, 3, 1)", 0.1)).toBe("rgba(1, 2, 3, 0.1)");
  });

  it("splits the spectrum into bands, the loudest bin of each", () => {
    const frequencies = new Uint8Array(100);
    frequencies[0] = 255; // bass
    frequencies[60] = 51;
    expect(band(frequencies, 100, 0, 10)).toBe(1);
    // Squared scale: band 7 of 10 covers bins 48 to 63.
    expect(band(frequencies, 100, 7, 10)).toBeCloseTo(0.2);
    expect(band(frequencies, 100, 9, 10)).toBe(0);
    // A gentler scale: band 7 covers bins 58 to 70, band 8 starts after.
    expect(band(frequencies, 100, 7, 10, 1.5)).toBeCloseTo(0.2);
    expect(band(frequencies, 100, 8, 10, 1.5)).toBe(0);
  });

  it("offers each style once", () => {
    const ids = VISUALIZER_STYLES.map((style) => style.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
