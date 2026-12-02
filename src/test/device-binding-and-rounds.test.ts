import { describe, expect, it } from "vitest";
import { deviceBindingBlock } from "@/lib/device-binding";
import { marksColumnsForRound, marksRounds } from "@/lib/quiz-export";

describe("single-device student binding", () => {
  const bound = { id: "BH-12A-03", name: "Abreham Worku", boundAt: "2026-12-01T08:00:00Z" };
  it("blocks a different student on a bound device with the owner's name and ID", () => {
    expect(deviceBindingBlock(bound, "BH-12B-07", null)).toBe("This device is registered to Abreham Worku (BH-12A-03). You cannot sign in with a different account on this device.");
  });
  it("lets the bound student sign in again", () => {
    expect(deviceBindingBlock(bound, "bh-12a-03", null)).toBeNull();
  });
  it("lets anyone sign in on an unbound device", () => {
    expect(deviceBindingBlock(null, "BH-12B-07", null)).toBeNull();
  });
  it("allows another student once IT Admin cleared the binding after it was made", () => {
    expect(deviceBindingBlock(bound, "BH-12B-07", "2026-12-02T09:00:00Z")).toBeNull();
  });
  it("keeps blocking when the clear happened before the device was bound", () => {
    expect(deviceBindingBlock(bound, "BH-12B-07", "2026-11-30T09:00:00Z")).not.toBeNull();
  });
});

describe("teacher marks round filter", () => {
  const cols = [
    { key: "e1", kind: "exam" as const, round: 1 },
    { key: "e2", kind: "exam" as const, round: 2 },
    { key: "q1", kind: "quiz" as const },
    { key: "m1", kind: "manual" as const },
  ];
  it("lists rounds that have exam marks in order", () => {
    expect(marksRounds(cols)).toEqual([1, 2]);
  });
  it("All Rounds keeps the category's columns", () => {
    expect(marksColumnsForRound(cols, "all", "all").map((c) => c.key)).toEqual(["e1", "e2", "q1", "m1"]);
  });
  it("a chosen round shows only that round's marks", () => {
    expect(marksColumnsForRound(cols, "all", 2).map((c) => c.key)).toEqual(["e2"]);
    expect(marksColumnsForRound(cols, "exam", 1).map((c) => c.key)).toEqual(["e1"]);
  });
});
