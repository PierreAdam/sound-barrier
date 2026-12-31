import { describe, expect, it } from "vitest";

import { CAR, CAR_MODELS, Crossroads, GREEN, LAMPS, MAX_BUILDINGS, offRoads, ORANGE, RED, signalAt, STOP } from "./rainStreetScene";

/** A seeded random (mulberry32): the same traffic at every run. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("Rain street's crossroads", () => {
  it("never gives green both ways, and gives each road a long green", () => {
    let greenFor = 0;
    for (let t = 0; t < 100; t += 0.1) {
      expect(signalAt(0, t) === GREEN && signalAt(1, t) === GREEN).toBe(false);
      if (signalAt(0, t) === GREEN) greenFor += 0.1;
    }
    expect(greenFor).toBeGreaterThan(35); // 20 s per 50 s cycle
    expect(signalAt(0, 21)).toBe(ORANGE);
    expect(signalAt(0, 24)).toBe(RED);
  });

  it("stops the cars at the line on red, never crossing it then", () => {
    const crossroads = new Crossroads(seeded(1));
    let crossed = 0;
    for (let frame = 0; frame < 30 * 600; frame++) {
      const before = crossroads.approaches.map((approach) => approach.cars.map((car) => car.s));
      crossroads.step(1 / 30, 1);
      crossroads.approaches.forEach((approach, a) => {
        approach.cars.forEach((car, i) => {
          const s = before[a]?.[i];
          if (s === undefined || s >= STOP || car.s < STOP) return;
          crossed++;
          expect(crossroads.light(approach.road)).not.toBe(RED);
        });
      });
    }
    expect(crossed).toBeGreaterThan(20); // and traffic goes through on green
  }, 20_000);

  it("keeps the cars of a lane apart", () => {
    const crossroads = new Crossroads(seeded(2));
    for (let frame = 0; frame < 30 * 600; frame++) {
      crossroads.step(1 / 30, 1);
      for (const approach of crossroads.approaches) {
        for (let i = 1; i < approach.cars.length; i++) {
          const gap = (approach.cars[i - 1]?.s ?? 0) - (approach.cars[i]?.s ?? 0);
          expect(gap).toBeGreaterThan(CAR);
        }
      }
    }
  }, 20_000);

  it("sends only the cars near the crossroads to the shader, at most twelve", () => {
    const crossroads = new Crossroads(seeded(3));
    for (let frame = 0; frame < 30 * 300; frame++) crossroads.step(1 / 30, 1);
    crossroads.place();
    expect(crossroads.carCount).toBeLessThanOrEqual(12);
    expect(crossroads.carCount).toBeGreaterThan(0);
  });

  it("sends cars of every kind, each with its model and place", () => {
    const crossroads = new Crossroads(seeded(5));
    const seen = new Set<string>();
    for (let frame = 0; frame < 30 * 900; frame++) {
      crossroads.step(1 / 30, 1);
      if (frame % 30) continue;
      crossroads.place();
      for (let i = 0; i < crossroads.carCount; i++) {
        seen.add(CAR_MODELS[crossroads.carModel[i] ?? -1] ?? "unknown");
        const [x = 0, z = 0, dx = 0, dz = 0] = crossroads.carPose.subarray(i * 4, i * 4 + 4);
        expect(Math.hypot(dx, dz)).toBeCloseTo(1, 5);
        expect(offRoads(x, z, 0)).toBe(false);
      }
    }
    expect([...seen].sort()).toEqual([...CAR_MODELS].sort());
  }, 20_000);

  it("gives each signal the light of its road", () => {
    const crossroads = new Crossroads(seeded(6));
    crossroads.step(10, 0); // road 0 green, road 1 red
    crossroads.place();
    expect([...crossroads.signalState]).toEqual([GREEN, GREEN, RED, RED]);
  });

  it("puts lamps beside the roads and buildings off them", () => {
    const crossroads = new Crossroads(seeded(4));
    expect(crossroads.lamps.filter((v) => v !== 0).length).toBeGreaterThan(LAMPS * 3);
    let buildings = 0;
    for (let i = 0; i < MAX_BUILDINGS; i++) {
      const [x = 0, z = 0, w = 0, d = 0] = crossroads.buildings.subarray(i * 4, i * 4 + 4);
      if (w <= 0) continue;
      buildings++;
      expect(offRoads(x, z, Math.max(w, d))).toBe(true);
    }
    expect(buildings).toBeGreaterThan(8);
  });
});
