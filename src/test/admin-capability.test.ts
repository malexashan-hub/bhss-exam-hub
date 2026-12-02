import { describe, it, expect } from "vitest";
import { issueCapability, verifyCapability, CAPABILITY_TTL_MS } from "@/lib/admin-capability";

describe("IT Admin action approvals", () => {
  it("works only for the action and target it was issued for", async () => {
    const t = await issueCapability("s", "reset-face", "BH001", 1000);
    expect(await verifyCapability("s", t, "reset-face", "BH001", 1000)).toBe(true);
    expect(await verifyCapability("s", t, "reset-face", "BH002", 1000)).toBe(false);
    expect(await verifyCapability("s", t, "concurrency", "BH001", 1000)).toBe(false);
    expect(await verifyCapability("other", t, "reset-face", "BH001", 1000)).toBe(false);
  });
  it("expires after two minutes", async () => {
    const t = await issueCapability("s", "concurrency", "", 0);
    expect(await verifyCapability("s", t, "concurrency", "", CAPABILITY_TTL_MS + 1)).toBe(false);
  });
});
