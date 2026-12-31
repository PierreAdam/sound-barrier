// Rain street's models, made here (no files to load): the cars, and the town around the
// crossroads (signals, street lamps, buildings, ground, sky). A few hundred triangles each:
// seen through a wet window, the outline and the lights are what counts.
// Cars are in their own frame: x to the right, y up, z forward, the middle on the ground.

import { decorate } from "./rainStreetDecor";
import { MATERIAL, Mesh, type Point } from "./rainStreetMesh";
import { CENTRE, type Crossroads } from "./rainStreetScene";

// --- the cars (in metres) ------------------------------------------------------------------

const METRE = 0.15; // a 4.4 m car is 0.66 long (CAR, rainStreetScene.ts)

/** A slice across the body: where, half width, underside, top of the doors; roof and its half width. */
interface Slice {
  z: number;
  width: number;
  under: number;
  belt: number;
  roof?: number;
  roofWidth?: number;
  /** No side window from this slice to the next (a pillar, a van's side). */
  solid?: boolean;
}

interface Body {
  slices: Slice[]; // from the rear to the front
  wheel: number; // radius
  axles: readonly [number, number];
  head: Point; // the right headlight: middle, then half size
  headSize: Point;
  tail: Point;
  tailSize: Point;
  stop: Point; // the third stop light
}

/** The body: slices joined by strips, the glass where the roof stands on the doors. */
function body(mesh: Mesh, { slices, wheel, axles, head, headSize, tail, tailSize, stop }: Body): void {
  const ring = ({ z, width: w, under, belt, roof, roofWidth = 0 }: Slice): Point[] => {
    const half: Point[] = [
      [w * 0.9, under, z],
      [w, under + 0.13, z],
      [w, belt - 0.12, z],
      [w * 0.94, belt, z],
      roof ? [roofWidth, roof - 0.07, z] : [w * 0.86, belt + 0.02, z],
      roof ? [roofWidth * 0.82, roof, z] : [w * 0.72, belt + 0.03, z],
    ];
    return [...half, ...half.map(([x, y]): Point => [-x, y, z]).reverse()];
  };
  const rings = slices.map(ring);
  const { paint, glass, trim } = MATERIAL;
  slices.slice(1).forEach((next, i) => {
    const slice = slices[i];
    const [rear = [], front = []] = [rings[i], rings[i + 1]];
    if (!slice) return;
    const cabin = Boolean(slice.roof && next.roof);
    const screen = Boolean(slice.roof) !== Boolean(next.roof); // windscreen or rear window
    for (let j = 0; j < 12; j++) {
      const strip = Math.min(j, 10 - j); // the same on both sides (5: the top; -1: underneath)
      let material: number = paint;
      if (strip <= 0) material = trim;
      else if (strip === 3) material = cabin && !slice.solid ? glass : paint;
      else if (strip >= 4 && screen) material = glass;
      const [a, b, c, d] = [rear[j], rear[(j + 1) % 12], front[(j + 1) % 12], front[j]];
      if (a && b && c && d) mesh.quad(a, b, c, d, material);
    }
  });
  const cap = (points: Point[]) => {
    for (let j = 1; j < 11; j++) {
      const [a, b, c] = [points[0], points[j], points[j + 1]];
      if (a && b && c) mesh.triangle(a, b, c, paint);
    }
  };
  cap(rings[rings.length - 1] ?? []);
  cap([...(rings[0] ?? [])].reverse());

  const widest = Math.max(...slices.map((slice) => slice.width));
  for (const side of [1, -1]) {
    for (const z of axles) {
      const x = side * (widest + 0.04);
      mesh.disc([side * (widest + 0.015), wheel, z], wheel * 1.22, side, trim, 8, true);
      mesh.bar([side * (widest - 0.22), wheel, z], [x, wheel, z], wheel, wheel, trim, 12);
      mesh.disc([x, wheel, z], wheel, side, trim);
      mesh.disc([x + side * 0.015, wheel, z], wheel * 0.66, side, MATERIAL.metal, 8);
    }
    mesh.block([side * head[0], head[1], head[2]], headSize, MATERIAL.headlight);
    mesh.block([side * tail[0], tail[1], tail[2]], tailSize, MATERIAL.tailLight);
    const cowl = slices.find((slice, i) => !slice.roof && slices[i - 1]?.roof) ?? slices[0];
    if (cowl) mesh.block([side * (widest + 0.1), cowl.belt + 0.1, cowl.z - 0.3], [0.1, 0.07, 0.05], paint); // mirrors
  }
  const [rear, front] = [slices[0], slices[slices.length - 1]];
  if (rear && front) {
    mesh.block([0, head[1] - 0.02, front.z], [head[0] - headSize[0] - 0.04, 0.07, 0.03], trim); // the grille
    mesh.block([0, front.under + 0.05, front.z - 0.02], [front.width * 0.8, 0.06, 0.05], trim);
    mesh.block([0, rear.under + 0.16, rear.z], [0.26, 0.06, 0.03], MATERIAL.plate);
    mesh.block([0, rear.under - 0.02, rear.z + 0.02], [rear.width * 0.85, 0.07, 0.05], trim);
  }
  mesh.block(stop, [0.2, 0.025, 0.03], MATERIAL.stopLight);
}

const SALOON: Body = {
  slices: [
    { z: -2.28, width: 0.76, under: 0.42, belt: 0.9 },
    { z: -2.18, width: 0.85, under: 0.3, belt: 1.0 },
    { z: -1.62, width: 0.89, under: 0.24, belt: 1.02 },
    { z: -0.95, width: 0.9, under: 0.24, belt: 0.98, roof: 1.38, roofWidth: 0.6 },
    { z: -0.2, width: 0.9, under: 0.24, belt: 0.95, roof: 1.44, roofWidth: 0.63, solid: true },
    { z: -0.1, width: 0.9, under: 0.24, belt: 0.95, roof: 1.44, roofWidth: 0.63 },
    { z: 0.3, width: 0.9, under: 0.24, belt: 0.94, roof: 1.41, roofWidth: 0.61 },
    { z: 1.08, width: 0.89, under: 0.24, belt: 0.91 },
    { z: 1.85, width: 0.87, under: 0.24, belt: 0.79 },
    { z: 2.16, width: 0.81, under: 0.28, belt: 0.7 },
    { z: 2.28, width: 0.7, under: 0.34, belt: 0.6 },
  ],
  wheel: 0.32,
  axles: [-1.36, 1.38],
  head: [0.59, 0.6, 2.2],
  headSize: [0.21, 0.1, 0.08],
  tail: [0.62, 0.82, -2.24],
  tailSize: [0.2, 0.09, 0.08],
  stop: [0, 1.06, -1.62],
};

const HATCHBACK: Body = {
  slices: [
    { z: -1.98, width: 0.78, under: 0.4, belt: 0.86 },
    { z: -1.9, width: 0.85, under: 0.28, belt: 1.0 },
    { z: -1.76, width: 0.87, under: 0.24, belt: 1.02 },
    { z: -1.4, width: 0.88, under: 0.24, belt: 1.0, roof: 1.44, roofWidth: 0.6, solid: true },
    { z: -1.2, width: 0.88, under: 0.24, belt: 1.0, roof: 1.47, roofWidth: 0.62 },
    { z: -0.3, width: 0.88, under: 0.24, belt: 0.96, roof: 1.5, roofWidth: 0.64, solid: true },
    { z: -0.2, width: 0.88, under: 0.24, belt: 0.96, roof: 1.5, roofWidth: 0.64 },
    { z: 0.3, width: 0.88, under: 0.24, belt: 0.95, roof: 1.46, roofWidth: 0.62 },
    { z: 1.08, width: 0.87, under: 0.24, belt: 0.93 },
    { z: 1.65, width: 0.85, under: 0.24, belt: 0.82 },
    { z: 1.9, width: 0.79, under: 0.28, belt: 0.74 },
    { z: 2.0, width: 0.68, under: 0.34, belt: 0.62 },
  ],
  wheel: 0.31,
  axles: [-1.24, 1.24],
  head: [0.57, 0.65, 1.93],
  headSize: [0.19, 0.12, 0.08],
  tail: [0.71, 0.88, -1.92],
  tailSize: [0.12, 0.16, 0.1],
  stop: [0, 1.46, -1.42],
};

const SUV: Body = {
  slices: [
    { z: -2.24, width: 0.84, under: 0.5, belt: 1.02 },
    { z: -2.16, width: 0.92, under: 0.38, belt: 1.14 },
    { z: -2.05, width: 0.94, under: 0.34, belt: 1.16 },
    { z: -1.75, width: 0.95, under: 0.34, belt: 1.14, roof: 1.68, roofWidth: 0.68, solid: true },
    { z: -1.55, width: 0.95, under: 0.34, belt: 1.14, roof: 1.71, roofWidth: 0.7 },
    { z: -0.25, width: 0.95, under: 0.34, belt: 1.1, roof: 1.74, roofWidth: 0.71, solid: true },
    { z: -0.15, width: 0.95, under: 0.34, belt: 1.1, roof: 1.74, roofWidth: 0.71 },
    { z: 0.45, width: 0.95, under: 0.34, belt: 1.09, roof: 1.69, roofWidth: 0.69 },
    { z: 1.12, width: 0.94, under: 0.34, belt: 1.08 },
    { z: 1.95, width: 0.93, under: 0.34, belt: 1.0 },
    { z: 2.18, width: 0.87, under: 0.38, belt: 0.92 },
    { z: 2.26, width: 0.78, under: 0.44, belt: 0.82 },
  ],
  wheel: 0.38,
  axles: [-1.36, 1.38],
  head: [0.64, 0.8, 2.2],
  headSize: [0.22, 0.09, 0.08],
  tail: [0.45, 0.98, -2.2], // nearly a single line across
  tailSize: [0.44, 0.055, 0.08],
  stop: [0, 1.7, -1.78],
};

const VAN: Body = {
  slices: [
    { z: -2.42, width: 0.92, under: 0.42, belt: 1.15, roof: 1.98, roofWidth: 0.8, solid: true },
    { z: -2.34, width: 0.95, under: 0.32, belt: 1.15, roof: 2.04, roofWidth: 0.84, solid: true },
    { z: 0.35, width: 0.95, under: 0.3, belt: 1.12, roof: 2.04, roofWidth: 0.84, solid: true },
    { z: 0.45, width: 0.95, under: 0.3, belt: 1.12, roof: 2.03, roofWidth: 0.83 },
    { z: 1.0, width: 0.95, under: 0.3, belt: 1.1, roof: 1.93, roofWidth: 0.77 },
    { z: 1.75, width: 0.93, under: 0.3, belt: 1.08 },
    { z: 2.2, width: 0.88, under: 0.32, belt: 0.92 },
    { z: 2.38, width: 0.76, under: 0.38, belt: 0.72 },
  ],
  wheel: 0.34,
  axles: [-1.45, 1.55],
  head: [0.64, 0.74, 2.27],
  headSize: [0.17, 0.14, 0.1],
  tail: [0.84, 0.95, -2.38],
  tailSize: [0.09, 0.22, 0.09],
  stop: [0, 2.0, -2.42],
};

function car(shape: Body, extra?: (mesh: Mesh) => void): Float32Array {
  const mesh = new Mesh();
  mesh.scale = METRE;
  body(mesh, shape);
  extra?.(mesh);
  return mesh.build();
}

/** One mesh per CarModel (rainStreetScene.ts), in its order. */
export function carMeshes(): Float32Array[] {
  return [
    car(HATCHBACK),
    car(SALOON),
    car(SUV),
    // The van's rear windows.
    car(VAN, (mesh) => {
      for (const side of [1, -1]) mesh.block([side * 0.4, 1.5, -2.42], [0.3, 0.24, 0.02], MATERIAL.glass);
    }),
    // A taxi: the saloon with its sign.
    car(SALOON, (mesh) => mesh.block([0, 1.53, -0.1], [0.3, 0.09, 0.1], MATERIAL.sign)),
  ];
}

// --- the town ------------------------------------------------------------------------------

/** All that never moves, nearest first (what is hidden behind is then not shaded). */
export function townMesh(crossroads: Crossroads): Float32Array {
  const mesh = new Mesh();
  signals(mesh, crossroads);
  streetLamps(mesh, crossroads);
  decorate(mesh, crossroads);
  buildings(mesh, crossroads);
  const [x, z] = CENTRE;
  mesh.at = { x: 0, z: 0, dx: 0, dz: 1 };
  mesh.quad([x - 60, 0, z - 6], [x - 60, 0, z + 34], [x + 60, 0, z + 34], [x + 60, 0, z - 6], MATERIAL.ground);
  mesh.quad([-400, -60, 70], [400, -60, 70], [400, 120, 70], [-400, 120, 70], MATERIAL.sky);
  return mesh.build();
}

/** The four signals: pole, head, three lamps under their hoods. */
function signals(mesh: Mesh, { signalPose }: Crossroads): void {
  const { metal, trim, signal } = MATERIAL;
  for (let i = 0; i < 4; i++) {
    const [x = 0, z = 0, dx = 0, dz = 1] = signalPose.subarray(i * 4, i * 4 + 4);
    mesh.at = { x, z, dx, dz };
    mesh.bar([0, 0, -0.045], [0, 0.8, -0.045], 0.018, 0.014, metal);
    mesh.block([0, 0.03, -0.045], [0.03, 0.03, 0.03], metal);
    mesh.block([0, 0.7, 0], [0.05, 0.14, 0.028], trim);
    for (let k = 0; k < 3; k++) {
      const y = 0.79 - k * 0.09;
      for (let side = 0; side < 8; side++) {
        const [a, b] = [(side / 8) * Math.PI * 2, ((side + 1) / 8) * Math.PI * 2];
        const rim = (angle: number): Point => [Math.cos(angle) * 0.031, y + Math.sin(angle) * 0.031, 0.031];
        mesh.triangle([0, y, 0.045], rim(a), rim(b), signal, i * 3 + k);
      }
      mesh.block([0, y + 0.037, 0.048], [0.034, 0.003, 0.022], trim);
    }
  }
}

/** Street lamps: a tapering pole, the arm rising over the road, the head and its light. */
function streetLamps(mesh: Mesh, { lamps }: Crossroads): void {
  const { metal, lamp } = MATERIAL;
  mesh.at = { x: 0, z: 0, dx: 0, dz: 1 };
  for (let i = 0; i < lamps.length / 4; i++) {
    const [x = 0, z = 0, headX = 0, headZ = 0] = lamps.subarray(i * 4, i * 4 + 4);
    mesh.bar([x, 0, z], [x, 0.12, z], 0.036, 0.03, metal);
    mesh.bar([x, 0.12, z], [x, 1.3, z], 0.024, 0.016, metal);
    mesh.bar([x, 1.3, z], [headX, 1.345, headZ], 0.015, 0.012, metal);
    const length = Math.hypot(headX - x, headZ - z) || 1;
    mesh.at = { x: headX, z: headZ, dx: (headX - x) / length, dz: (headZ - z) / length };
    mesh.block([0, 1.335, 0], [0.045, 0.018, 0.1], metal);
    mesh.block([0, 1.305, 0.01], [0.036, 0.014, 0.08], lamp);
    mesh.at = { x: 0, z: 0, dx: 0, dz: 1 };
  }
}

const FLOOR = 0.32; // a storey (the shader draws its windows by it)

/** Buildings: a ground floor (a lit shop in some), storeys of windows, a parapet, a hut on the roof. */
function buildings(mesh: Mesh, { buildings, buildingInfo }: Crossroads): void {
  const { windows, wall, shop, neon } = MATERIAL;
  const count = buildings.length / 4;
  const byDistance = Array.from({ length: count }, (_, i) => i).sort((a, b) => (buildings[a * 4 + 1] ?? 0) - (buildings[b * 4 + 1] ?? 0));
  for (const i of byDistance) {
    const [x = 0, z = 0, w = 0, d = 0] = buildings.subarray(i * 4, i * 4 + 4);
    const [height = 0, seed = 0] = buildingInfo.subarray(i * 4, i * 4 + 2);
    if (w <= 0) continue;
    mesh.at = { x, z, dx: 0, dz: 1 };
    const [ground, top] = [FLOOR * 2, Math.floor((height - 0.1) / FLOOR) * FLOOR];
    const sides = (from: number, to: number, out: number, material: number) => {
      const [sw, sd] = [w + out, d + out];
      const corners: [number, number][] = [
        [-sw, -sd],
        [sw, -sd],
        [sw, sd],
        [-sw, sd],
      ];
      corners.forEach(([ax, az], k) => {
        if (k === 2) return; // the far side is never seen
        const [bx, bz] = corners[(k + 1) % 4] ?? [0, 0];
        mesh.quad([bx, from, bz], [ax, from, az], [ax, to, az], [bx, to, bz], material, seed);
      });
    };
    sides(0, ground, 0, seed % 1 < 0.6 ? shop : wall);
    sides(ground, top, 0, windows);
    sides(top, height, 0.03, wall);
    if (seed % 1 < 0.75) {
      // A neon sign down the corner of the wall.
      const long = Math.min(0.5, (top - ground) * 0.4);
      mesh.block([w * (seed % 0.2 < 0.1 ? 0.88 : -0.88), ground + 0.08 + long, -d - 0.04], [0.05, long, 0.02], neon, i);
    }
    mesh.quad([-w, height, -d], [-w, height, d], [w, height, d], [w, height, -d], wall, seed);
    mesh.block([w * (seed % 0.7) - w * 0.3, height + 0.1, 0], [w * 0.3, 0.12, d * 0.3], wall, seed);
  }
}
