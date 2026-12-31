// Rain street's meshes: flat arrays of triangles, FLOATS numbers per corner: position,
// normal, material, tag (what the material needs to know: a signal's number, a building's
// seed). Built by the models (rainStreetModels.ts, rainStreetDecor.ts), drawn by rainStreet.ts.

export type Point = readonly [number, number, number];

export const FLOATS = 8;

/** What a surface is made of (rainStreetShaders.ts draws each its way). */
export const MATERIAL = {
  ground: 0,
  paint: 1,
  glass: 2,
  trim: 3, // tyres, grilles, wheel arches
  metal: 4,
  headlight: 5,
  tailLight: 6,
  stopLight: 7, // the third one, lit only when braking
  sign: 8, // a taxi's
  plate: 9,
  lamp: 10, // a street lamp's
  signal: 11, // tag: 3 × the signal + the lamp (0 red, 1 orange, 2 green)
  windows: 12, // tag: the building's seed
  wall: 13,
  shop: 14, // tag: the building's seed
  sky: 15,
  leaves: 16,
  cloth: 17, // people's clothes
  umbrella: 18,
  leg: 19, // tag: which one (1 or -1), it swings
  bulb: 20, // tag: its number (from COLOURED on: a colour each, else warm white)
  neon: 21, // tag: its number (its colour, and whether it is faulty)
  advert: 22, // tag: where on the poster, 0 (bottom) to 1
  warm: 23, // the inside of a lit stall
  stripes: 24, // tag: 0 red, 1 white
  wood: 25,
} as const;

export const COLOURED = 100; // bulbs

const CREASE = Math.cos((42 * Math.PI) / 180); // sharper edges stay sharp

export class Mesh {
  /** Where the next triangles go: a place on the ground and the way it faces. */
  at: { x: number; z: number; dx: number; dz: number } = { x: 0, z: 0, dx: 0, dz: 1 };
  scale = 1;
  private readonly corners: number[] = []; // x, y, z
  private readonly parts: number[] = []; // material, tag (per triangle)

  /** Corners counter-clockwise seen from outside. */
  triangle(a: Point, b: Point, c: Point, material: number, tag = 0): void {
    const { x, z, dx, dz } = this.at;
    for (const p of [a, b, c]) {
      const [px, py, pz] = [p[0] * this.scale, p[1] * this.scale, p[2] * this.scale];
      this.corners.push(x + dz * px + dx * pz, py, z - dx * px + dz * pz);
    }
    this.parts.push(material, tag);
  }

  quad(a: Point, b: Point, c: Point, d: Point, material: number, tag = 0): void {
    this.triangle(a, b, c, material, tag);
    this.triangle(a, c, d, material, tag);
  }

  /** A box from its middle and half sizes. */
  block([x, y, z]: Point, [w, h, d]: Point, material: number, tag = 0): void {
    const p = (sx: number, sy: number, sz: number): Point => [x + sx * w, y + sy * h, z + sz * d];
    this.quad(p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1), material, tag);
    this.quad(p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1), p(-1, -1, -1), material, tag);
    this.quad(p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), material, tag);
    this.quad(p(-1, -1, 1), p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), material, tag);
    this.quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), material, tag);
    this.quad(p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), material, tag);
  }

  /** A disc facing sideways (`side` 1: right, -1: left), or half of it (its top). */
  disc([x, y, z]: Point, radius: number, side: number, material: number, sides = 12, half = false): void {
    const sweep = half ? Math.PI : Math.PI * 2;
    const point = (i: number): Point => [x, y + Math.sin((i / sides) * sweep) * radius, z - side * Math.cos((i / sides) * sweep) * radius];
    for (let i = 0; i < sides; i++) this.triangle([x, y, z], point(i), point(i + 1), material);
  }

  /** A round bar between two points, `from` and `to` thick (no ends). */
  bar(a: Point, b: Point, from: number, to: number, material: number, sides = 6, tag = 0): void {
    const along: Point = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const u = unit(cross(along, Math.abs(along[1]) > Math.hypot(along[0], along[2]) ? [1, 0, 0] : [0, 1, 0]));
    const w = unit(cross(along, u));
    const point = (centre: Point, radius: number, i: number): Point => {
      const [c, s] = [Math.cos((i / sides) * Math.PI * 2) * radius, Math.sin((i / sides) * Math.PI * 2) * radius];
      return [centre[0] + u[0] * c + w[0] * s, centre[1] + u[1] * c + w[1] * s, centre[2] + u[2] * c + w[2] * s];
    };
    for (let i = 0; i < sides; i++) {
      this.quad(point(a, from, i), point(a, from, i + 1), point(b, to, i + 1), point(b, to, i), material, tag);
    }
  }

  /** A round lump, squashed and uneven (`rough` 0: smooth): a tree's leaves, a head. */
  lump([x, y, z]: Point, [w, h, d]: Point, material: number, rough = 0, around = 8, rows = 5): void {
    const point = (i: number, row: number): Point => {
      const [turn, tilt] = [((i % around) / around) * Math.PI * 2, (row / rows) * Math.PI];
      const uneven = 1 + rough * Math.sin(turn * 3 + x * 40 + row * 2.1) * Math.sin(tilt); // the same at both ends of a row
      const out = Math.sin(tilt) * uneven;
      return [x + Math.sin(turn) * out * w, y - Math.cos(tilt) * h * uneven, z + Math.cos(turn) * out * d];
    };
    for (let row = 0; row < rows; row++) {
      for (let i = 0; i < around; i++) {
        const [a, b, c, e] = [point(i, row), point(i + 1, row), point(i + 1, row + 1), point(i, row + 1)];
        if (row > 0) this.triangle(a, b, c, material);
        if (row < rows - 1) this.triangle(a, c, e, material);
      }
    }
  }

  /** The triangles as the shader reads them, their normals smoothed except over sharp edges. */
  build(): Float32Array {
    const { corners, parts } = this;
    const triangles = corners.length / 9;
    const faces: Point[] = []; // as long as the triangle is big
    const around = new Map<string, number[]>(); // the triangles meeting at a point
    const key = (corner: number) => [0, 1, 2].map((k) => Math.round((corners[corner * 3 + k] ?? 0) * 1e4)).join();
    const point = (corner: number): Point => [corners[corner * 3] ?? 0, corners[corner * 3 + 1] ?? 0, corners[corner * 3 + 2] ?? 0];
    for (let t = 0; t < triangles; t++) {
      const [a, b, c] = [point(t * 3), point(t * 3 + 1), point(t * 3 + 2)];
      faces.push(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]));
      for (let k = 0; k < 3; k++) {
        const meeting = around.get(key(t * 3 + k));
        if (meeting) meeting.push(t);
        else around.set(key(t * 3 + k), [t]);
      }
    }
    const out = new Float32Array(triangles * 3 * FLOATS);
    for (let corner = 0; corner < triangles * 3; corner++) {
      const t = Math.floor(corner / 3);
      const own = unit(faces[t] ?? [0, 1, 0]);
      const sum: [number, number, number] = [0, 0, 0];
      for (const other of around.get(key(corner)) ?? []) {
        const face = faces[other] ?? own;
        if (dot(unit(face), own) < CREASE) continue;
        for (const k of [0, 1, 2] as const) sum[k] += face[k];
      }
      out.set([...point(corner), ...unit(sum), parts[t * 2] ?? 0, parts[t * 2 + 1] ?? 0], corner * FLOATS);
    }
    return out;
  }
}

const cross = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function unit(a: Point): Point {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
}
