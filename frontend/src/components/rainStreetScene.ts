// Rain street: the crossroads behind the window. Two roads crossing in front of the window,
// traffic signals (green, orange, red, 20 s each way), a few cars that stop at the line,
// queue and pull away on green; street lamps along the roads and blocks of buildings
// beyond. Ground coordinates: x to the right, z away from the window, the eye 1 unit above
// the road. Each frame the traffic is written into flat arrays for the shader
// (rainStreetShaders.ts); what never moves becomes a mesh once (rainStreetModels.ts).

export const EYE = 1.0;
export const CENTRE: readonly [number, number] = [-0.3, 5.5];

function unit(x: number, z: number): [number, number] {
  const length = Math.hypot(x, z);
  return [x / length, z / length];
}

/** Towards the far end of each road. */
export const ROADS: readonly [readonly [number, number], readonly [number, number]] = [unit(-1.0824, 1.0), unit(1.0, 1.0824)];

export const LANE = 0.3; // from the middle of the road to the middle of a lane
export const STOP = -1.1; // the stop line, along the approach (the centre at 0)
const END = 32; // cars appear and leave far out of sight
const CRUISE = 1.5;
const ACCELERATION = 0.8;
const BRAKING = 2.0;
export const CAR = 0.66; // a car's length
const SPACING = 0.4; // between two cars queuing
const SEEN = 26; // cars nearer than this to the crossroads are drawn (seen or not: their light)

export const RED = 0;
export const ORANGE = 1;
export const GREEN = 2;
/** The signals' cycle: the light of road 0, of road 1, and how long (seconds). */
const PHASES: readonly (readonly [number, number, number])[] = [
  [GREEN, RED, 20],
  [ORANGE, RED, 3],
  [RED, RED, 2],
  [RED, GREEN, 20],
  [RED, ORANGE, 3],
  [RED, RED, 2],
];
const CYCLE = PHASES.reduce((sum, phase) => sum + phase[2], 0);

/** The light of this road at this time. */
export function signalAt(road: number, time: number): number {
  let at = time % CYCLE;
  for (const phase of PHASES) {
    if (at < phase[2]) return phase[road] ?? RED;
    at -= phase[2];
  }
  return RED;
}

type Colour = readonly [number, number, number];
const PAINTS: readonly Colour[] = [
  [0.55, 0.05, 0.05],
  [0.6, 0.6, 0.62],
  [0.85, 0.85, 0.85],
  [0.06, 0.06, 0.07],
  [0.08, 0.15, 0.45],
  [0.25, 0.3, 0.32],
];

/** The kinds of cars (their meshes: rainStreetModels.ts, in this order), and how many of each in ten. */
export const CAR_MODELS = ["hatchback", "saloon", "suv", "van", "taxi"] as const;
const FLEET: readonly number[] = [0, 0, 0, 1, 1, 1, 2, 2, 3, 4];
const TAXI_YELLOW: Colour = [0.75, 0.42, 0.03];
const VAN_WHITE: Colour = [0.8, 0.8, 0.78];

export interface Car {
  s: number; // along its approach: the stop line at STOP, the crossroads at 0
  v: number;
  cruise: number;
  braking: boolean;
  paint: Colour;
  model: number; // in CAR_MODELS
  far: number; // from the crossroads (place)
}

/** One road, one direction (+1 towards its far end, -1 towards the window). */
export interface Approach {
  road: number;
  way: number;
  cars: Car[]; // the first one ahead
  next: number; // seconds before the next car
}

export const MAX_CARS = 12;
export const LAMPS = 8;
export const MAX_BUILDINGS = 16;

export class Crossroads {
  clock = 0;
  readonly approaches: Approach[] = [];
  /** For the shader: per car x, z, direction x, direction z; and braking, paint r, g, b. */
  readonly carPose = new Float32Array(MAX_CARS * 4);
  readonly carInfo = new Float32Array(MAX_CARS * 4);
  readonly carModel = new Uint8Array(MAX_CARS);
  carCount = 0;
  /** Per signal x, z, facing x, facing z; and its light (RED, ORANGE or GREEN). */
  readonly signalPose = new Float32Array(16);
  readonly signalState = new Float32Array(4);
  /** Per street lamp: the pole's x, z, the head's x, z. */
  readonly lamps = new Float32Array(LAMPS * 4);
  /** Per building: x, z, half width, half depth; and height, seed. */
  readonly buildings = new Float32Array(MAX_BUILDINGS * 4);
  readonly buildingInfo = new Float32Array(MAX_BUILDINGS * 4);

  private readonly near: { car: Car; approach: Approach }[] = []; // place's, kept from frame to frame

  constructor(private readonly random: () => number = Math.random) {
    for (const road of [0, 1]) {
      for (const way of [1, -1]) this.approaches.push({ road, way, cars: [], next: 1 + random() * 8 });
    }
    // One signal per approach, on its right before the crossroads, facing the cars coming.
    this.approaches.forEach((approach, i) => {
      const [dx, dz] = direction(approach);
      const s = STOP - 0.15;
      const side = LANE + 0.45;
      this.signalPose.set([CENTRE[0] + dx * s + dz * side, CENTRE[1] + dz * s - dx * side, -dx, -dz], i * 4);
    });
    this.placeLamps();
    this.placeBuildings();
  }

  /** The light of this road now. */
  light(road: number): number {
    return signalAt(road, this.clock);
  }

  /** Moves the traffic on by `dt` seconds; a few more cars, a little quicker, with intense music. */
  step(dt: number, intensity: number): void {
    this.clock += dt;
    for (const approach of this.approaches) {
      approach.next -= dt;
      const last = approach.cars[approach.cars.length - 1];
      if (approach.next <= 0 && (!last || last.s > -END + CAR + SPACING + 0.5)) {
        const cruise = CRUISE * (0.85 + 0.3 * this.random());
        const model = FLEET[Math.floor(this.random() * FLEET.length)] ?? 0;
        const kind = CAR_MODELS[model];
        const any = PAINTS[Math.floor(this.random() * PAINTS.length)] ?? VAN_WHITE;
        const paint = kind === "taxi" ? TAXI_YELLOW : kind === "van" ? VAN_WHITE : any;
        approach.cars.push({ s: -END, v: cruise, cruise, braking: false, paint, model, far: 0 });
        approach.next = (18 + 17 * this.random()) * (1.2 - 0.4 * intensity); // rare
      }
      const light = this.light(approach.road);
      approach.cars.forEach((car, i) => {
        let target = car.cruise * (0.9 + 0.2 * intensity);
        const leader = approach.cars[i - 1];
        if (leader) target = Math.min(target, Math.max(0, leader.s - car.s - CAR - SPACING) * 1.4); // keeps its distance
        if (car.s < STOP && light !== GREEN) {
          const toLine = STOP - car.s;
          const canStop = toLine > ((car.v * car.v) / (2 * BRAKING)) * 0.9;
          if (light === RED || canStop) target = Math.min(target, Math.max(0, toLine - 0.03) * 1.2); // stops at the line
        }
        if (target > car.v) car.v = Math.min(target, car.v + ACCELERATION * dt);
        else car.v = Math.max(target, car.v - BRAKING * dt * 1.5);
        car.braking = target < car.v - 0.02 || car.v < 0.05;
        car.s += car.v * dt;
      });
      while ((approach.cars[0]?.s ?? 0) >= END) approach.cars.shift(); // the first one leaves first
    }
  }

  /** Writes the cars and the signals into the arrays for the shader (at every frame). */
  place(): void {
    const { near } = this;
    near.length = 0;
    for (const approach of this.approaches) {
      for (const car of approach.cars) {
        // Every car near the crossroads, seen or not: one beside or behind the window still
        // lights the road ahead of it, so its light comes in gradually, not all at once.
        car.far = Math.hypot(car.s, LANE);
        if (car.far < SEEN) near.push({ car, approach });
      }
    }
    if (near.length > MAX_CARS) near.sort((p, q) => p.car.far - q.car.far);
    this.carCount = Math.min(near.length, MAX_CARS);
    for (let i = 0; i < this.carCount; i++) {
      const shown = near[i];
      if (!shown) continue;
      const { car, approach } = shown;
      const [ux, uz] = ROADS[approach.road] ?? ROADS[0];
      const [dx, dz] = [ux * approach.way, uz * approach.way];
      const at = i * 4;
      // On its approach, keeping to the right.
      this.carPose[at] = CENTRE[0] + dx * car.s + dz * LANE;
      this.carPose[at + 1] = CENTRE[1] + dz * car.s - dx * LANE;
      this.carPose[at + 2] = dx;
      this.carPose[at + 3] = dz;
      this.carInfo[at] = car.braking ? 1 : 0;
      this.carInfo[at + 1] = car.paint[0];
      this.carInfo[at + 2] = car.paint[1];
      this.carInfo[at + 3] = car.paint[2];
      this.carModel[i] = car.model;
    }
    for (let i = 0; i < this.approaches.length; i++) this.signalState[i] = this.light(this.approaches[i]?.road ?? 0);
  }

  /** Along both roads, on alternate sides, the arm over the road. */
  private placeLamps(): void {
    const along: readonly (readonly [number, number, number])[] = [
      [0, -6.5, 1],
      [0, -3.2, -1],
      [0, 3.5, 1],
      [0, 7, -1],
      [1, -5.5, -1],
      [1, -2.6, 1],
      [1, 3.2, -1],
      [1, 6.5, 1],
    ];
    along.forEach(([road, s, side], i) => {
      const [ux, uz] = ROADS[road] ?? ROADS[0];
      const [rx, rz] = [uz, -ux]; // across the road
      const out = 0.85 * side;
      const arm = 0.5 * side;
      this.lamps.set(
        [
          CENTRE[0] + ux * s + rx * out,
          CENTRE[1] + uz * s + rz * out,
          CENTRE[0] + ux * s + rx * (out - arm),
          CENTRE[1] + uz * s + rz * (out - arm),
        ],
        i * 4,
      );
    });
  }

  /** Blocks beyond the crossroads, off the roads and apart; the same town every time. */
  private placeBuildings(): void {
    let seed = 7;
    const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let n = 0;
    for (let tries = 0; tries < 400 && n < MAX_BUILDINGS; tries++) {
      const z = 10 + next() * 11;
      const x = (next() - 0.5) * z * 2.0;
      const w = 0.7 + next() * 0.7;
      const d = 0.7 + next() * 0.7;
      const h = 1.6 + next() * 3.6;
      if (!offRoads(x, z, Math.max(w, d))) continue;
      let clash = false;
      for (let i = 0; i < n; i++) {
        const [bx = 0, bz = 0, bw = 0, bd = 0] = this.buildings.subarray(i * 4, i * 4 + 4);
        if (Math.abs(bx - x) < bw + w + 0.2 && Math.abs(bz - z) < bd + d + 0.2) clash = true;
      }
      if (clash) continue;
      this.buildings.set([x, z, w, d], n * 4);
      this.buildingInfo.set([h, next() * 100, 0, 0], n * 4);
      n++;
    }
  }
}

/** Far enough from both roads for a block of this half size. */
export function offRoads(x: number, z: number, size: number): boolean {
  return ROADS.every(([ux, uz]) => Math.abs((x - CENTRE[0]) * uz - (z - CENTRE[1]) * ux) > 1.1 + size * 1.45);
}

function direction(approach: Approach): [number, number] {
  const [ux, uz] = ROADS[approach.road] ?? ROADS[0];
  return [ux * approach.way, uz * approach.way];
}
