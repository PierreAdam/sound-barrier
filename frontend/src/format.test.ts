import { describe, expect, it } from "vitest";

import { formatCount, formatSize } from "./format";

describe("formatSize", () => {
  it("picks the unit from the size", () => {
    expect(formatSize(1)).toBe("1 KB");
    expect(formatSize(512_000)).toBe("512 KB");
    expect(formatSize(10_485_760)).toBe("10.5 MB");
    expect(formatSize(245_000_000_000)).toBe("245.0 GB");
    expect(formatSize(1_830_000_000_000)).toBe("1.83 TB");
    expect(formatSize(undefined)).toBe("");
  });
});

describe("formatCount", () => {
  it("shortens large counts", () => {
    expect(formatCount(950)).toBe("950");
    expect(formatCount(1_250)).toBe("1.3K");
    expect(formatCount(52_300)).toBe("52K");
    expect(formatCount(999_700)).toBe("1.0M");
    expect(formatCount(2_430_000)).toBe("2.4M");
    expect(formatCount(31_000_000)).toBe("31M");
  });
});
