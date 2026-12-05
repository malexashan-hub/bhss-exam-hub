import { describe, expect, it } from "vitest";
import { isRushSubmission, watermarkSpot } from "@/lib/exam-integrity";

describe("rush flagging", () => {
  it("flags 40 answers in 8 minutes", () => expect(isRushSubmission(40, 8 * 60)).toBe(true));
  it("does not flag 40 answers in 40 minutes", () => expect(isRushSubmission(40, 40 * 60)).toBe(false));
  it("ignores tiny submissions", () => expect(isRushSubmission(5, 10)).toBe(false));
});

describe("moving watermark", () => {
  it("stays inside the card and moves between ticks", () => {
    const a = watermarkSpot("BH-12B-27", 1), b = watermarkSpot("BH-12B-27", 2);
    for (const p of [a, b]) { expect(p.x).toBeGreaterThanOrEqual(4); expect(p.x).toBeLessThan(60); expect(p.y).toBeLessThan(82); }
    expect(a).not.toEqual(b);
  });
});
