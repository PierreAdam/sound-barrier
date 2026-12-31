import { describe, expect, it } from "vitest";

import { FLOATS, MATERIAL, Mesh } from "./rainStreetMesh";
import { carMeshes, townMesh } from "./rainStreetModels";
import { CAR, CAR_MODELS, Crossroads, GREEN, LANE, ORANGE, RED } from "./rainStreetScene";

interface Corner {
  position: [number, number, number];
  normal: [number, number, number];
  material: number;
  tag: number;
}

function corners(mesh: Float32Array): Corner[] {
  return Array.from({ length: mesh.length / FLOATS }, (_, i) => {
    const [x = 0, y = 0, z = 0, nx = 0, ny = 0, nz = 0, material = 0, tag = 0] = mesh.subarray(i * FLOATS, (i + 1) * FLOATS);
    return { position: [x, y, z], normal: [nx, ny, nz], material, tag };
  });
}

const of = (mesh: Corner[], material: number) => mesh.filter((corner) => corner.material === material);
const mean = (mesh: Corner[], axis: 0 | 1 | 2) => mesh.reduce((sum, { position }) => sum + position[axis], 0) / mesh.length;

describe("Rain street's models", () => {
  it("keeps a box's edges sharp and its faces outwards", () => {
    const mesh = new Mesh();
    mesh.block([0, 1, 0], [0.5, 0.5, 0.5], MATERIAL.wall);
    for (const { position, normal } of corners(mesh.build())) {
      expect(Math.max(...normal.map(Math.abs))).toBeCloseTo(1, 5); // along an axis: not smoothed
      expect(normal[0] * position[0] + normal[1] * (position[1] - 1) + normal[2] * position[2]).toBeCloseTo(0.5, 5);
    }
  });

  it("smooths a round bar, outwards", () => {
    const mesh = new Mesh();
    mesh.bar([0, 0, 0], [0, 1, 0], 0.1, 0.1, MATERIAL.metal, 12);
    for (const { position, normal } of corners(mesh.build())) {
      expect(normal[0] * position[0] + normal[2] * position[2]).toBeCloseTo(0.1, 2);
    }
  });

  it("turns a mesh the way it faces", () => {
    const mesh = new Mesh();
    mesh.at = { x: 5, z: 7, dx: 1, dz: 0 }; // facing right: its own right is towards the window
    mesh.triangle([0, 0, 2], [1, 0, 0], [0, 0, 0], MATERIAL.wall);
    const [front, right] = corners(mesh.build());
    expect(front?.position).toEqual([7, 0, 7]);
    expect(right?.position).toEqual([5, 0, 6]);
  });

  it("makes light cars that fit their lane and their queue, one per kind", () => {
    const cars = carMeshes();
    expect(cars.length).toBe(CAR_MODELS.length);
    for (const car of cars) {
      const mesh = corners(car);
      expect(mesh.length / 3).toBeLessThan(800);
      for (const { position, normal } of mesh) {
        expect(position.every(Number.isFinite)).toBe(true);
        expect(Math.hypot(...normal)).toBeCloseTo(1, 4);
        expect(Math.abs(position[0])).toBeLessThan(LANE);
        expect(position[1]).toBeGreaterThan(-0.001); // on the road, not in it
        expect(Math.abs(position[2])).toBeLessThan(CAR / 2 + 0.05);
      }
    }
  });

  it("puts white lights ahead, red ones behind, windows above the doors", () => {
    for (const car of carMeshes()) {
      const mesh = corners(car);
      expect(mean(of(mesh, MATERIAL.headlight), 2)).toBeGreaterThan(0.25);
      expect(mean(of(mesh, MATERIAL.tailLight), 2)).toBeLessThan(-0.25);
      expect(mean(of(mesh, MATERIAL.headlight), 0)).toBeCloseTo(0, 5); // both sides
      expect(mean(of(mesh, MATERIAL.glass), 1)).toBeGreaterThan(mean(of(mesh, MATERIAL.trim), 1));
    }
  });

  it("numbers the signals' lamps as their states: red on top, green at the bottom", () => {
    const lamps = of(corners(townMesh(new Crossroads())), MATERIAL.signal);
    for (let signal = 0; signal < 4; signal++) {
      const height = (state: number) => mean(lamps.filter(({ tag }) => tag === signal * 3 + state), 1);
      expect(height(RED)).toBeGreaterThan(height(ORANGE));
      expect(height(ORANGE)).toBeGreaterThan(height(GREEN));
    }
  });

  it("keeps the town light", () => {
    expect(townMesh(new Crossroads()).length / FLOATS / 3).toBeLessThan(6000);
  });
});
