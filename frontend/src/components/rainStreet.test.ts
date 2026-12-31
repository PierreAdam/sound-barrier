import { describe, expect, it } from "vitest";

import { RainOnGlass } from "./rainOnGlass";
import { writeDrops } from "./rainStreet";

function pane(...drops: { x: number; y: number; r: number; vy?: number }[]) {
  const glass = new RainOnGlass(() => 0.5);
  glass.resize(960, 540);
  glass.step(1, 1);
  const [any] = glass.drops;
  if (!any) throw new Error("no drop");
  return drops.map((drop) => ({ ...any, vy: 0, ...drop }));
}

describe("Rain street's drops", () => {
  it("draws a still drop as a round lens where it is", () => {
    const out = new Float32Array(16);
    expect(writeDrops(pane({ x: 480, y: 270, r: 27 }), 960, 540, out)).toBe(1);
    const [left = 0, bottom = 0, lensX, lensY] = out;
    const [right = 0, top = 0, farX, farY] = out.subarray(12);
    expect((right - left) * 480).toBeCloseTo(54, 3); // pixels
    expect((top - bottom) * 270).toBeCloseTo(54, 3);
    expect((left + right) / 2).toBeCloseTo(0, 5);
    expect([lensX, lensY, farX, farY]).toEqual([-1, -1, 1, 1]);
  });

  it("stretches a running drop, upwards most", () => {
    const out = new Float32Array(16);
    writeDrops(pane({ x: 480, y: 270, r: 27, vy: 500 }), 960, 540, out);
    const [left = 0, bottom = 0] = out;
    const [right = 0, top = 0] = out.subarray(12);
    expect((top - bottom) * 270).toBeCloseTo(81, 3);
    expect((right - left) * 480).toBeLessThan(54);
    expect(top).toBeGreaterThan(-bottom);
  });

  it("writes no more drops than there is room for", () => {
    const drop = { x: 1, y: 1, r: 1 };
    expect(writeDrops(pane(drop, drop, drop), 960, 540, new Float32Array(32))).toBe(2);
  });
});
