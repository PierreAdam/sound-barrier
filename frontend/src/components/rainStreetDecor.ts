// Rain street's decoration: what makes the crossroads lived in. Trees with their fairy
// lights, garlands over the roads, a food stall, a bus shelter with its lit poster, a poster
// column, benches, bins; and the people's meshes (rainStreetPeople.ts moves them). Mostly
// small lights: they are what shows through a wet window.

import { COLOURED, MATERIAL, Mesh, type Point } from "./rainStreetMesh";
import { ground, PERSON_MODELS } from "./rainStreetPeople";
import { type Crossroads, ROADS } from "./rainStreetScene";

/** Trees on the pavements, between the lamps: along road 0, along road 1, height; lit or not. */
const TREES: readonly (readonly [number, number, number, boolean])[] = [
  [-2.2, 0.92, 0.85, true],
  [0.92, -2.1, 0.9, true],
  [2.2, -0.92, 0.95, true],
  [0.92, 2.2, 0.85, true],
  [-0.92, 2.3, 0.95, true],
  [2.3, 0.92, 0.8, false],
  [4.7, -0.92, 0.95, false],
  [5.2, 0.92, 0.9, true],
  [0.92, 4.9, 0.95, true],
  [-0.92, 4.4, 0.85, false],
];

/** Places the next triangles there, facing that way. */
function put(mesh: Mesh, along0: number, along1: number, towards: readonly [number, number] = [0, 1]): void {
  const [x, z] = ground(along0, along1);
  mesh.at = { x, z, dx: towards[0], dz: towards[1] };
}

export function decorate(mesh: Mesh, crossroads: Crossroads): void {
  const [[ax, az], [bx, bz]] = ROADS;
  for (const [along0, along1, height, lit] of TREES) {
    put(mesh, along0, along1);
    tree(mesh, height, lit);
  }
  // Along the edge of the pavement below the window.
  for (const [i, [along0, along1]] of (
    [
      [-1.75, -3.0],
      [-2.05, -2.35],
      [-2.7, -1.95],
      [-3.3, -1.6],
    ] as const
  ).entries()) {
    put(mesh, along0, along1);
    planter(mesh, i);
  }
  put(mesh, -2.6, 1.42, [-bx, -bz]);
  shelter(mesh);
  put(mesh, 1.75, 1.75, [0, -1]);
  stall(mesh);
  put(mesh, 1.55, -1.5);
  column(mesh);
  for (const [along0, along1, towards] of [
    [-1.55, -1.3, [ax, az]],
    [1.35, -3.1, [-ax, -az]],
    [3.2, 1.3, [-bx, -bz]],
  ] as const) {
    put(mesh, along0, along1, towards);
    bench(mesh);
  }
  for (const [along0, along1] of [
    [-1.25, -1.1],
    [1.25, 0.95],
    [-1.3, 1.25],
    [1.2, -1.2],
  ] as const) {
    put(mesh, along0, along1);
    mesh.bar([0, 0, 0], [0, 0.13, 0], 0.028, 0.034, MATERIAL.metal, 8);
    mesh.lump([0, 0.13, 0], [0.034, 0.02, 0.034], MATERIAL.trim, 0, 6, 3);
  }
  // Garlands over the far ends of both roads, from a lamp's pole to the next one's opposite.
  const { lamps } = crossroads;
  mesh.at = { x: 0, z: 0, dx: 0, dz: 1 };
  for (const [from, to] of [
    [2, 3],
    [6, 7],
  ] as const) {
    const [x0 = 0, z0 = 0] = lamps.subarray(from * 4);
    const [x1 = 0, z1 = 0] = lamps.subarray(to * 4);
    garland(mesh, [x0, 1.22, z0], [x1, 1.22, z1], 26, 0.2, COLOURED + from * 30);
  }
}

/** A small light, facing the window. */
function bulb(mesh: Mesh, [x, y, z]: Point, size: number, tag: number): void {
  const { dx, dz } = mesh.at;
  const [rx, rz] = [dz * size, dx * size]; // the window's right, seen from here
  mesh.quad([x - rx, y - size, z - rz], [x + rx, y - size, z + rz], [x + rx, y + size, z + rz], [x - rx, y + size, z - rz], MATERIAL.bulb, tag);
}

function garland(mesh: Mesh, a: Point, b: Point, bulbs: number, sag: number, tag: number): void {
  for (let i = 1; i < bulbs; i++) {
    const t = i / bulbs;
    const hang = 4 * t * (1 - t) * sag;
    bulb(mesh, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - hang, a[2] + (b[2] - a[2]) * t], 0.016, tag + i);
  }
}

/** Lights scattered over a round of leaves, on the window's side: few enough to be told apart when blurred. */
function fairyLights(mesh: Mesh, [x, y, z]: Point, [w, h, d]: Point, count: number): void {
  for (let i = 0; i < count; i++) {
    const [across, up] = [Math.sin(i * 2.4) * Math.sqrt((i + 0.5) / count), Math.cos(i * 2.4) * Math.sqrt((i + 0.5) / count)];
    const front = Math.sqrt(Math.max(0, 1 - across * across - up * up));
    bulb(mesh, [x + across * w, y + up * h, z - front * d - 0.01], 0.012 + 0.004 * Math.sin(i * 5.3), i);
  }
}

/** A long planter in front of the window, its shrubs lit. */
function planter(mesh: Mesh, seed: number): void {
  mesh.block([0, 0.035, 0], [0.15, 0.035, 0.05], MATERIAL.wood);
  for (const x of [-0.1, 0, 0.1]) mesh.lump([x, 0.1, 0], [0.065, 0.06 + 0.02 * Math.sin(x * 40 + seed), 0.06], MATERIAL.leaves, 0.2, 7, 4);
  for (let i = 0; i < 7; i++) bulb(mesh, [-0.15 + i * 0.05, 0.11 + 0.035 * Math.sin(i * 2.6 + seed), -0.065], 0.006, 60 + i + seed);
}

function tree(mesh: Mesh, height: number, lit: boolean): void {
  const { leaves, wood } = MATERIAL;
  mesh.bar([0, 0, 0], [0.01, height * 0.6, 0], 0.024, 0.015, wood, 5);
  const crown = height * 0.68;
  mesh.lump([0, crown, 0], [0.19, height * 0.26, 0.19], leaves, 0.18);
  mesh.lump([0.09, crown + height * 0.12, 0.05], [0.13, height * 0.18, 0.13], leaves, 0.2, 7, 4);
  mesh.lump([-0.1, crown - height * 0.05, -0.04], [0.12, height * 0.16, 0.13], leaves, 0.2, 7, 4);
  if (!lit) return;
  fairyLights(mesh, [0, crown + height * 0.04, 0], [0.24, height * 0.3, 0.24], 16);
}

/** A glass shelter with its bench, a lit poster at one end. It faces the road. */
function shelter(mesh: Mesh): void {
  const { metal, wood, advert, glass, warm } = MATERIAL;
  mesh.block([0, 0.375, 0], [0.31, 0.012, 0.13], metal);
  mesh.block([0, 0.36, 0], [0.27, 0.004, 0.02], warm); // the light under its roof
  for (const x of [-0.29, 0.29]) for (const z of [-0.11, 0.11]) mesh.bar([x, 0, z], [x, 0.37, z], 0.008, 0.008, metal, 4);
  mesh.block([-0.04, 0.21, -0.11], [0.22, 0.13, 0.003], glass);
  mesh.block([-0.04, 0.075, -0.05], [0.17, 0.008, 0.035], wood);
  const [x, bottom, top] = [0.3, 0.07, 0.34];
  mesh.block([x, 0.2, 0], [0.012, 0.155, 0.1], metal);
  const steps = 6;
  for (let i = 0; i < steps; i++) {
    const [low, high] = [bottom + ((top - bottom) * i) / steps, bottom + ((top - bottom) * (i + 1)) / steps];
    for (const side of [1, -1]) {
      const [sx, z] = [x + side * 0.014, 0.085 * side];
      mesh.quad([sx, low, -z], [sx, high, -z], [sx, high, z], [sx, low, z], advert, (i + 0.5) / steps);
    }
  }
}

/** A food stall: a lit counter under a striped awning, bulbs along its edge, a sign on top. */
function stall(mesh: Mesh): void {
  const { wall, warm, stripes, wood, neon, trim } = MATERIAL;
  const [w, d] = [0.34, 0.16];
  mesh.block([0, 0.09, 0], [w, 0.09, d], wood);
  mesh.block([0, 0.19, d + 0.02], [w * 0.95, 0.008, 0.035], trim);
  mesh.quad([-w * 0.92, 0.19, -d + 0.04], [w * 0.92, 0.19, -d + 0.04], [w * 0.92, 0.4, -d + 0.04], [-w * 0.92, 0.4, -d + 0.04], warm);
  for (const side of [1, -1]) mesh.block([side * w, 0.29, 0], [0.012, 0.12, d], wall);
  mesh.block([0, 0.29, -d], [w, 0.12, 0.01], wall);
  mesh.block([0, 0.42, 0], [w, 0.02, d], wall);
  mesh.lump([-0.1, 0.28, -0.04], [0.035, 0.04, 0.035], MATERIAL.cloth, 0, 6, 4); // the cook
  mesh.lump([-0.1, 0.22, -0.04], [0.05, 0.05, 0.04], MATERIAL.trim, 0, 6, 4);
  const bands = 10;
  for (let i = 0; i < bands; i++) {
    const [from, to] = [-w * 1.05 + (2.1 * w * i) / bands, -w * 1.05 + (2.1 * w * (i + 1)) / bands];
    mesh.quad([from, 0.36, d + 0.14], [to, 0.36, d + 0.14], [to, 0.43, d], [from, 0.43, d], stripes, i % 2);
    mesh.quad([from, 0.335, d + 0.14], [to, 0.335, d + 0.14], [to, 0.36, d + 0.14], [from, 0.36, d + 0.14], stripes, i % 2);
  }
  for (let i = 0; i <= 12; i++) bulb(mesh, [-w * 1.05 + (2.1 * w * i) / 12, 0.33, d + 0.15], 0.012, 40 + i);
  mesh.block([0, 0.5, 0.02], [w * 0.7, 0.045, 0.02], neon, 4); // cyan: no traffic light has it
}

/** A poster column, lit from inside, under its little dome. */
function column(mesh: Mesh): void {
  const { metal, advert } = MATERIAL;
  mesh.bar([0, 0, 0], [0, 0.08, 0], 0.11, 0.1, metal, 10);
  const steps = 6;
  for (let i = 0; i < steps; i++) {
    const at = (k: number): Point => [0, 0.08 + (0.36 * k) / steps, 0];
    mesh.bar(at(i), at(i + 1), 0.095, 0.095, advert, 10, (i + 0.5) / steps);
  }
  mesh.lump([0, 0.45, 0], [0.12, 0.075, 0.12], metal, 0, 10, 5);
}

function bench(mesh: Mesh): void {
  const { wood, metal } = MATERIAL;
  mesh.block([0, 0.07, 0], [0.14, 0.006, 0.035], wood);
  mesh.block([0, 0.115, -0.038], [0.14, 0.028, 0.005], wood);
  for (const x of [-0.11, 0.11]) mesh.block([x, 0.035, 0], [0.006, 0.035, 0.03], metal);
}

// --- the people ----------------------------------------------------------------------------

const METRE = 0.165; // a little bigger than the cars': seen from a window, they are small

/** One mesh per PERSON_MODELS (rainStreetPeople.ts), in its order. */
export function personMeshes(): Float32Array[] {
  return PERSON_MODELS.map((model) => {
    const { cloth, umbrella, leg, trim } = MATERIAL;
    const mesh = new Mesh();
    mesh.scale = METRE;
    const coat = model === "raincoat" ? umbrella : cloth; // the bright colour: on the coat
    for (const side of [1, -1]) mesh.bar([side * 0.1, 0, 0], [side * 0.1, 0.88, 0], 0.075, 0.1, leg, 5, side);
    mesh.bar([0, 0.7, 0], [0, 1.2, 0], 0.27, 0.2, coat, 8);
    mesh.bar([0, 1.2, 0], [0, 1.5, 0], 0.2, 0.1, coat, 8);
    mesh.lump([0, 1.62, 0.01], [0.12, 0.14, 0.13], model === "raincoat" ? coat : trim, 0, 7, 4);
    if (model === "umbrella") {
      mesh.bar([0.14, 1.1, 0.12], [0.06, 2.12, 0.06], 0.015, 0.015, trim, 3);
      const [ribs, top]: [number, Point] = [8, [0.06, 2.2, 0.06]];
      const rib = (i: number, out: number, y: number): Point => {
        const turn = (i / ribs) * Math.PI * 2;
        return [top[0] + Math.sin(turn) * out, y, top[2] + Math.cos(turn) * out];
      };
      for (let i = 0; i < ribs; i++) {
        mesh.triangle(top, rib(i, 0.38, 2.09), rib(i + 1, 0.38, 2.09), umbrella);
        mesh.quad(rib(i, 0.38, 2.09), rib(i, 0.62, 1.9), rib(i + 1, 0.62, 1.9), rib(i + 1, 0.38, 2.09), umbrella);
      }
    }
    return mesh.build();
  });
}
