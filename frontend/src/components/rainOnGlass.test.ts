import { describe, expect, it } from "vitest";

import { RainOnGlass } from "./rainOnGlass";

/** A seeded random (mulberry32): the same rain at every run. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rain(seconds: number, intensity: number, seed = 1): { glass: RainOnGlass; running: number[] } {
  const glass = new RainOnGlass(seeded(seed));
  glass.resize(960, 540);
  const running: number[] = [];
  for (let t = 0; t < seconds * 30; t++) {
    glass.step(1 / 30, intensity);
    if (t % 30 === 0) running.push(glass.drops.filter((drop) => glass.running(drop) && drop.vy > 5).length);
  }
  return { glass, running };
}

describe("RainOnGlass", () => {
  it("only lets drops run down, never up", () => {
    const glass = new RainOnGlass(seeded(2));
    glass.resize(960, 540);
    const before = new Map<number, number>();
    for (let t = 0; t < 30 * 20; t++) {
      for (const drop of glass.drops) before.set(drop.id, drop.y);
      glass.step(1 / 30, 0.8);
      for (const drop of glass.drops) {
        const y = before.get(drop.id);
        if (y !== undefined) expect(drop.y).toBeGreaterThanOrEqual(y);
      }
    }
  }, 20_000); // 20 s of rain, checked at every step

  it("lands small drops only: the big ones are made on the glass", () => {
    const glass = new RainOnGlass(seeded(3));
    glass.resize(960, 540);
    glass.step(1, 1);
    // Landed this second: none is big enough to run yet.
    expect(Math.max(...glass.drops.map((drop) => drop.r))).toBeLessThan(7);
    expect(glass.drops.some((drop) => glass.running(drop))).toBe(false);
  });

  it("rains harder with the music: more drops running in a storm than when calm", () => {
    const calm = rain(30, 0.25);
    const storm = rain(30, 0.9);
    const average = (values: number[]) => values.slice(10).reduce((a, b) => a + b, 0) / (values.length - 10);
    expect(average(calm.running)).toBeLessThan(6);
    expect(average(storm.running)).toBeGreaterThan(average(calm.running) * 3);
  });

  it("merges drops by their water, and leaves a trail behind running drops", () => {
    const glass = new RainOnGlass(seeded(4));
    glass.resize(960, 540);
    for (let t = 0; t < 30 * 15; t++) glass.step(1 / 30, 0.9);
    // Merged drops grow past what ever lands.
    expect(Math.max(...glass.drops.map((drop) => drop.r))).toBeGreaterThan(10);
    // Droplets left by a running drop.
    expect(glass.drops.some((drop) => drop.parent >= 0)).toBe(true);
  });

  it("keeps the drops on a resized pane where they were", () => {
    const glass = new RainOnGlass(seeded(5));
    glass.resize(960, 540);
    glass.step(1, 0.5);
    const drop = glass.drops[0];
    const [x, y, r] = [drop?.x ?? 0, drop?.y ?? 0, drop?.r ?? 0];
    glass.resize(480, 270);
    expect(drop?.x).toBeCloseTo(x / 2);
    expect(drop?.y).toBeCloseTo(y / 2);
    expect(drop?.r).toBeCloseTo(r / 2);
  });
});
