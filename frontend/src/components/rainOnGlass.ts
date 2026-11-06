// Raindrops on a window pane, for the rainy window visualizer (rainyWindow.ts draws them).
//
// The idea comes from Lucas Bebber's "Rain & Water Effect Experiments" (Codrops, 2015):
// drops simulated one by one, then drawn as small lenses into a "water map" that a shader
// reads. Here, as rain behaves on glass:
// - small drops land anywhere, always small (a little size variety); how many: the music's
//   intensity. Fine mist too;
// - small drops stay where they are; drops touching merge (the bigger takes the other's
//   water); big enough, a drop runs down, never up, along its own way (it leans left or
//   right now and then, and stalls on the uneven glass);
// - a running drop leaves droplets behind (losing a little water) and swallows the drops
//   on its way: it grows and runs faster;
// - small drops dry up after a while.
// Sizes and speeds are in "units": a 540th of the pane's height.

export interface Drop {
  id: number;
  x: number; // pixels of the pane, from the top left
  y: number;
  r: number; // radius, pixels
  vx: number; // sideways lean (pixels per pixel fallen)
  vy: number; // downwards speed, pixels per second (never negative)
  stall: number; // seconds left stuck
  trail: number; // pixels fallen since the last droplet left behind
  age: number; // seconds
  life: number; // seconds before a small drop starts drying up
  parent: number; // the drop that left it in its trail (-1: none)
  dead: boolean;
}

const RUN = 7; // units: smaller drops stay where they are
const BIGGEST = 30; // units
const ABSORBS = 2.5; // units: the mist only gets taken in
const DRIES = 5; // units: smaller drops dry up after their life
const MOST = 2400; // drops at most on the pane

export class RainOnGlass {
  drops: Drop[] = [];
  width = 0;
  height = 0;
  private unit = 1;
  private arriving = 0; // fractions of drops to land, carried over
  private misting = 0;
  private ids = 0;

  /** `random`: 0..1 (Math.random; a seeded one in tests). */
  constructor(private readonly random: () => number = Math.random) {}

  resize(width: number, height: number): void {
    if (this.height > 0 && height > 0) {
      const scale = height / this.height;
      for (const drop of this.drops) {
        drop.x *= width / this.width;
        drop.y *= scale;
        drop.r *= scale;
        drop.vy *= scale;
      }
    }
    this.width = width;
    this.height = height;
    this.unit = height / 540;
  }

  /** A pane already wet: `seconds` of light rain at once (not empty while paused). */
  wet(seconds = 8, intensity = 0.3): void {
    for (let i = 0; i < seconds * 30; i++) this.step(1 / 30, intensity);
  }

  /** Is this drop running (big enough)? */
  running(drop: Drop): boolean {
    return drop.r > RUN * this.unit;
  }

  private add(x: number, y: number, r: number, parent = -1): void {
    if (this.drops.length >= MOST) return;
    this.drops.push({
      id: this.ids++,
      x,
      y,
      r,
      vx: 0,
      vy: 0,
      stall: 0,
      trail: 0,
      age: 0,
      life: 12 + 30 * this.random(),
      parent,
      dead: false,
    });
  }

  /** `dt` seconds of rain at this intensity (0 calm, 1 storm). */
  step(dt: number, intensity: number): void {
    const u = this.unit;
    const random = this.random;
    // Rain landing: always small drops, more and more of them as the music gets intense.
    this.arriving += dt * (8 + 40 * intensity + 180 * intensity * intensity);
    for (; this.arriving >= 1; this.arriving--) {
      this.add(random() * this.width, random() * this.height, (2.5 + 2.2 * random() + 1.5 * random() ** 4) * u);
    }
    this.misting += dt * (20 + 60 * intensity);
    for (; this.misting >= 1; this.misting--) {
      this.add(random() * this.width, random() * this.height, (0.8 + 2.4 * random()) * u);
    }

    for (const drop of this.drops) {
      drop.age += dt;
      if (this.running(drop)) {
        // The glass is not even: a running drop stalls now and then.
        if (random() < dt * 0.8) drop.stall = 0.15 + random() * 0.7;
        drop.stall = Math.max(0, drop.stall - dt);
        const speed = (drop.r / u - 6) * 22 * u * (drop.stall > 0 ? 0.04 : 1);
        drop.vy = Math.max(0, drop.vy + (speed - drop.vy) * Math.min(1, dt * 5));
        // It leans left or right from time to time: its own way down, never up.
        if (random() < dt * 2.5) drop.vx = (random() - 0.5) * 0.5;
        drop.x += drop.vx * drop.vy * dt;
        drop.y += drop.vy * dt;
        // Its trail: droplets left behind, a little of its water each time.
        drop.trail += drop.vy * dt;
        if (drop.trail > drop.r * 0.7) {
          drop.trail = 0;
          if (random() < 0.75) {
            this.add(drop.x + (random() - 0.5) * drop.r * 0.3, drop.y - drop.r * 0.8, drop.r * (0.15 + random() * 0.15), drop.id);
            drop.r *= 0.985;
          }
        }
      } else if (drop.r < DRIES * u && drop.age > drop.life) {
        drop.r -= dt * 0.6 * u; // drying up
        if (drop.r < 0.4 * u) drop.dead = true;
      }
      if (drop.y - drop.r > this.height || drop.x < -50 * u || drop.x > this.width + 50 * u) drop.dead = true;
    }
    this.merge();
    this.drops = this.drops.filter((drop) => !drop.dead);
  }

  /** Drops touching: the bigger takes the other's water (their areas add up). */
  private merge(): void {
    const u = this.unit;
    const size = 40 * u;
    const columns = Math.ceil(this.width / size) + 3;
    const grid = new Map<number, Drop[]>();
    const cell = (x: number, y: number) => (Math.floor(y / size) + 1) * columns + Math.floor(x / size) + 1;
    for (const drop of this.drops) {
      if (drop.dead) continue;
      const key = cell(drop.x, drop.y);
      const list = grid.get(key);
      if (list) list.push(drop);
      else grid.set(key, [drop]);
    }
    for (const drop of this.drops) {
      if (drop.dead || drop.r <= ABSORBS * u) continue;
      const cx = Math.floor(drop.x / size) + 1;
      const cy = Math.floor(drop.y / size) + 1;
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        for (let gx = cx - 1; gx <= cx + 1; gx++) {
          for (const other of grid.get(gy * columns + gx) ?? []) {
            if (other === drop || other.dead || other.r > drop.r) continue;
            if (other.parent === drop.id && other.age < 0.6) continue; // not its own fresh trail
            const reach = (drop.r + other.r) * 0.85;
            if ((other.x - drop.x) ** 2 + (other.y - drop.y) ** 2 > reach * reach) continue;
            drop.r = Math.min(BIGGEST * u, Math.hypot(drop.r, other.r));
            if (this.running(drop)) drop.vy += 30 * u; // heavier: off it goes
            other.dead = true;
          }
        }
      }
    }
  }
}
