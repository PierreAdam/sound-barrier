import { describe, expect, it } from "vitest";

import { personMeshes } from "./rainStreetDecor";
import { inSight } from "./rainStreet";
import { FLOATS } from "./rainStreetMesh";
import { canCross, offset, People, PERSON_MODELS } from "./rainStreetPeople";
import { Crossroads, RED, signalAt } from "./rainStreetScene";

function seeded(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

const ROAD = 0.62; // half its width

describe("Rain street's people", () => {
  it("cross only while the cars of that road have the red light, and all get across", () => {
    const people = new People(seeded(7));
    let crossed = 0;
    let waited = 0;
    const dt = 1 / 30;
    for (let clock = 0; clock < 600; clock += dt) {
      const before = people.walkers.map((walker) => walker.at);
      people.step(dt, clock);
      people.walkers.forEach((walker, i) => {
        if (walker.waiting) waited++;
        if (Math.abs(walker.at) < ROAD) expect(signalAt(walker.crosses, clock)).toBe(RED);
        if (Math.sign(before[i] ?? 0) !== Math.sign(walker.at) && Math.abs(walker.at) < 1) crossed++;
      });
    }
    expect(crossed).toBeGreaterThan(20);
    expect(waited).toBeGreaterThan(0);
  });

  it("step out only with enough red left, once the cars are gone", () => {
    // Road 0: red from 23 to 50 s of each cycle.
    expect(canCross(0, 10)).toBe(false);
    expect(canCross(0, 24)).toBe(false);
    expect(canCross(0, 26)).toBe(true);
    expect(canCross(0, 40)).toBe(true);
    expect(canCross(0, 45)).toBe(false);
  });

  it("keep to the pavement along the road, clear of the lamps and the signals", () => {
    const { lamps, signalPose } = new Crossroads(seeded(1));
    const people = new People(seeded(8));
    for (const walker of people.walkers) {
      for (let at = -8; at <= 8; at += 0.05) {
        walker.at = at;
        walker.way = 1;
        people.place();
        const i = people.walkers.indexOf(walker) * 4;
        const [x = 0, z = 0, dx = 0, dz = 0] = people.pose.subarray(i, i + 4);
        expect(Math.hypot(dx, dz)).toBeCloseTo(1, 5);
        for (const poles of [lamps, signalPose]) {
          for (let k = 0; k < poles.length; k += 4) {
            expect(Math.hypot(x - (poles[k] ?? 0), z - (poles[k + 1] ?? 0))).toBeGreaterThan(0.06);
          }
        }
      }
    }
    expect(offset(0)).toBeGreaterThan(0.65); // on the stripes, beside the other road
    expect(offset(0)).toBeLessThan(0.82);
  });

  it("have a light mesh per model, standing on the ground", () => {
    const meshes = personMeshes();
    expect(meshes.length).toBe(PERSON_MODELS.length);
    for (const mesh of meshes) {
      expect(mesh.length / FLOATS / 3).toBeLessThan(250);
      const heights = mesh.filter((_, i) => i % FLOATS === 1);
      expect(Math.min(...heights)).toBeCloseTo(0, 5);
      expect(mesh.every(Number.isFinite)).toBe(true);
    }
  });

  it("are drawn only where the window shows them", () => {
    expect(inSight(0, 5, 0.2, 16 / 9)).toBe(true);
    expect(inSight(4.4, 5, 0.2, 16 / 9)).toBe(true); // at the edge (4.44)
    expect(inSight(4.6, 5, 0.2, 16 / 9)).toBe(true); // half in
    expect(inSight(6, 5, 0.2, 16 / 9)).toBe(false);
    expect(inSight(0, -1, 0.2, 16 / 9)).toBe(false); // behind
  });
});
