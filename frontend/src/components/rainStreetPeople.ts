// Rain street's people: they walk along the pavements under their umbrellas, wait at the
// kerb while the cars have the green light, and cross on the stripes when it is red for long
// enough. A few stand at the food stall and the bus stop. Each frame they are written into
// flat arrays (rainStreet.ts); their meshes: rainStreetDecor.ts.

import { CENTRE, RED, ROADS, signalAt } from "./rainStreetScene";

/** Their meshes, in this order. */
export const PERSON_MODELS = ["umbrella", "raincoat"] as const;

const WALKERS = 22;
const END = 12; // they come and go this far from the crossroads
const PAVEMENT = 1.02; // from the middle of the road: past the lamps, the signals and the trees
const STRIPES = 0.71; // on the crossing
const KERB = 0.74; // from the middle of the road they cross: where the first ones wait
const CROSSING = 9; // seconds of red left to dare cross
const CLEARED = 2; // seconds of red before stepping out: the last car is gone

type Colour = readonly [number, number, number];
const UMBRELLAS: readonly Colour[] = [
  [0.75, 0.05, 0.06],
  [0.9, 0.55, 0.05],
  [0.08, 0.3, 0.75],
  [0.1, 0.5, 0.25],
  [0.7, 0.2, 0.5],
  [0.75, 0.75, 0.72],
  [0.05, 0.05, 0.06],
  [0.1, 0.55, 0.6],
];
const RAINCOATS: readonly Colour[] = [
  [0.85, 0.6, 0.05],
  [0.7, 0.08, 0.06],
  [0.1, 0.3, 0.55],
];

/** On a straight line along one road's pavement, across the other road. */
export interface Walker {
  crosses: number; // the road crossed
  side: number; // which side of the road walked along: 1 or -1
  way: number;
  at: number; // along the road: the middle of the crossroads at 0
  pace: number;
  aside: number; // a little off the others' line
  patience: number; // how far from the kerb it waits
  stride: number; // the legs' swing, radians
  waiting: boolean;
  model: number;
  coat: number; // 0 dark to 1 light
  colour: Colour;
}

/** Those who stay: on the ground (along each road from the middle), and what they look at. */
const STANDING: readonly { along: readonly [number, number]; towards: readonly [number, number] }[] = [
  { along: [1.42, 1.22], towards: [1.75, 1.75] }, // the stall (rainStreetDecor.ts)
  { along: [1.2, 1.38], towards: [1.75, 1.75] },
  { along: [1.12, 1.6], towards: [1.42, 1.22] },
  { along: [-2.45, 1.26], towards: [-2.45, 0] }, // the bus stop
  { along: [-2.75, 1.22], towards: [-3.6, 0.4] },
];

/** On the ground, from the middle of the crossroads: along road 0, along road 1. */
export function ground(along0: number, along1: number): [number, number] {
  const [[ax, az], [bx, bz]] = ROADS;
  return [CENTRE[0] + ax * along0 + bx * along1, CENTRE[1] + az * along0 + bz * along1];
}

/** How far from the middle of the road they walk: on the stripes, then further on the pavement. */
export function offset(at: number): number {
  const t = Math.min(1, Math.max(0, (Math.abs(at) - 0.85) / 0.35));
  return STRIPES + (PAVEMENT - STRIPES) * t * t * (3 - 2 * t);
}

/** Is it time to step out on this road? */
export function canCross(road: number, clock: number): boolean {
  return [clock - CLEARED, clock, clock + CROSSING].every((time) => time >= 0 && signalAt(road, time) === RED);
}

export class People {
  readonly walkers: Walker[] = [];
  readonly count = WALKERS + STANDING.length;
  /** For the shader: per person x, z, direction x, z; how light the coat, colour r, g, b. */
  readonly pose = new Float32Array(this.count * 4);
  readonly look = new Float32Array(this.count * 4);
  readonly swing = new Float32Array(this.count);
  readonly model = new Uint8Array(this.count);

  constructor(private readonly random: () => number = Math.random) {
    for (let i = 0; i < WALKERS; i++) {
      const walker: Walker = { ...this.passer(), crosses: i % 2, side: i % 4 < 2 ? 1 : -1, way: random() < 0.5 ? 1 : -1, at: 0 };
      walker.at = (random() < 0.5 ? 1 : -1) * (1 + random() * (END - 1)); // anywhere but on the road
      this.walkers.push(walker);
    }
    STANDING.forEach(({ along, towards }, i) => {
      const at = (WALKERS + i) * 4;
      const [x, z] = ground(...along);
      const [tx, tz] = ground(...towards);
      const far = Math.hypot(tx - x, tz - z) || 1;
      this.pose.set([x, z, (tx - x) / far, (tz - z) / far], at);
      this.dress(WALKERS + i, this.passer());
    });
    this.walkers.forEach((walker, i) => this.dress(i, walker));
  }

  /** `dt` seconds on; `clock`: the signals' (Crossroads.clock). */
  step(dt: number, clock: number): void {
    for (let i = 0; i < this.walkers.length; i++) {
      const walker = this.walkers[i];
      if (!walker) continue;
      const before = walker.at * walker.way;
      const after = before + walker.pace * dt;
      const stop = -KERB - walker.patience;
      walker.waiting = before <= stop && after > stop && !canCross(walker.crosses, clock);
      if (walker.waiting) continue;
      walker.at += walker.way * walker.pace * dt;
      walker.stride += walker.pace * dt * 38; // two steps for about 0.33 (2 m)
      if (after > END) {
        Object.assign(walker, this.passer(), { at: -walker.way * END }); // someone else, from the other end
        this.dress(i, walker);
      }
    }
  }

  /** Writes where they are into the arrays for the shader. */
  place(): void {
    for (let i = 0; i < this.walkers.length; i++) {
      const walker = this.walkers[i];
      if (!walker) continue;
      const { at, way, side, aside } = walker;
      const beside = side * (offset(at) + aside);
      const lean = side * (offset(at + way * 0.05) - offset(at)) * 20; // turning on and off the crossing
      const along = ROADS[1 - walker.crosses] ?? ROADS[0];
      const across = ROADS[walker.crosses] ?? ROADS[1];
      const [dx, dz] = [along[0] * way + across[0] * lean, along[1] * way + across[1] * lean];
      const length = Math.hypot(dx, dz);
      this.pose[i * 4] = CENTRE[0] + along[0] * at + across[0] * beside;
      this.pose[i * 4 + 1] = CENTRE[1] + along[1] * at + across[1] * beside;
      this.pose[i * 4 + 2] = dx / length;
      this.pose[i * 4 + 3] = dz / length;
      this.swing[i] = walker.waiting ? 0 : Math.sin(walker.stride);
    }
  }

  private dress(i: number, { model, coat, colour }: Pick<Walker, "model" | "coat" | "colour">): void {
    this.model[i] = model;
    this.look.set([coat, ...colour], i * 4);
  }

  /** Somebody new. */
  private passer(): Omit<Walker, "crosses" | "side" | "way" | "at"> {
    const { random } = this;
    const model = random() < 0.8 ? 0 : 1;
    const colours = model === 0 ? UMBRELLAS : RAINCOATS;
    return {
      pace: 0.2 + 0.07 * random(),
      aside: (random() - 0.5) * 0.12,
      patience: random() * 0.2,
      stride: random() * Math.PI * 2,
      waiting: false,
      model,
      coat: random(),
      colour: colours[Math.floor(random() * colours.length)] ?? [0.5, 0.5, 0.5],
    };
  }
}
