import { describe, expect, it } from "vitest";
import { roomCodeAccepted, generateRoomCodes, syncPlan, nextHeartbeatDelay, isOnline, agoLabel, clientInfo, webBypassActive, examEntryCodeAccepted, roomCodeManagementAllowed, matchesSection, hashWebPermission, permissionCodeActive } from "../lib/room-rules";

describe("per-section room codes", () => {
  const codes = { "12A": "1111", "12B": "2222", "12C": "3333" };
  it("accepts only the student's own section code", () => {
    expect(roomCodeAccepted(codes, "12A", "1111")).toBe(true);
    expect(roomCodeAccepted(codes, "12A", "2222")).toBe(false);
    expect(roomCodeAccepted(codes, "12A", "3333")).toBe(false);
    expect(roomCodeAccepted(codes, "12A", undefined)).toBe(false);
  });
  it("generates three distinct 4-digit codes", () => {
    let i = 0; const seq = [0.1, 0.1, 0.2, 0.3];
    const out = generateRoomCodes(["12A", "12B", "12C"], () => seq[i++] ?? 0.5);
    expect(Object.values(out).every((c) => /^\d{4}$/.test(c))).toBe(true);
    expect(new Set(Object.values(out)).size).toBe(3);
  });
  it("requires the section code for a new exam or test, but preserves an existing attempt", () => {
    expect(examEntryCodeAccepted(codes, "12A", undefined, false)).toBe(false);
    expect(examEntryCodeAccepted(codes, "12A", "2222", false)).toBe(false);
    expect(examEntryCodeAccepted(codes, "12A", "1111", false)).toBe(true);
    expect(examEntryCodeAccepted(codes, "12A", undefined, true)).toBe(true);
  });
  it("allows room code management only for IT Admin", () => {
    expect(roomCodeManagementAllowed("it-admin")).toBe(true);
    expect(roomCodeManagementAllowed("teacher")).toBe(false);
    expect(roomCodeManagementAllowed("director")).toBe(false);
    expect(roomCodeManagementAllowed("student")).toBe(false);
  });
});

describe("emergency web access", () => {
  it("binds a phone permission code to one student", async () => {
    const hash = await hashWebPermission("BH-12A-01", "123456");
    expect(hash).toBe(await hashWebPermission("bh-12a-01", "123456"));
    expect(hash).not.toBe(await hashWebPermission("BH-12A-02", "123456"));
    expect(hash).not.toBe(await hashWebPermission("BH-12A-01", "123457"));
  });
  it("rejects missing or expired phone permission codes", () => {
    const t = Date.parse("2026-11-30T08:00:00Z");
    expect(permissionCodeActive("2026-11-30T08:30:00Z", t)).toBe(true);
    expect(permissionCodeActive("2026-11-30T08:30:00Z", t + 30 * 60_000)).toBe(false);
    expect(permissionCodeActive(null, t)).toBe(false);
  });
  it("is active only until its end time", () => {
    const t = Date.parse("2026-11-30T08:00:00Z");
    expect(webBypassActive("2026-11-30T09:00:00Z", t)).toBe(true);
    expect(webBypassActive("2026-11-30T07:00:00Z", t)).toBe(false);
    expect(webBypassActive(null, t)).toBe(false);
  });
});

describe("cohort speed optimizer", () => {
  it("keeps 15s heartbeats for 20 or 40 students", () => {
    expect(syncPlan(20).heartbeatMs).toBe(15_000);
    expect(syncPlan(40).heartbeatMs).toBe(15_000);
  });
  it("smooths to 25s with wider jitter for 60, 80 or All", () => {
    for (const l of [60, 80, null]) expect(syncPlan(l).heartbeatMs).toBe(25_000);
    const plan = syncPlan(80);
    expect(nextHeartbeatDelay(plan, () => 0)).toBe(25_000);
    expect(nextHeartbeatDelay(plan, () => 0.999)).toBeLessThan(25_000 + plan.jitterMs);
  });
});

describe("live sign-in monitor", () => {
  it("filters live students by their selected section", () => {
    expect(matchesSection("12A", "12A")).toBe(true);
    expect(matchesSection("12B", "12A")).toBe(false);
    expect(matchesSection("12C", "12A")).toBe(false);
    expect(matchesSection("12C", "all")).toBe(true);
  });
  const t = Date.parse("2026-11-30T08:00:00Z");
  it("shows online for recent pings and readable ages", () => {
    expect(isOnline("2026-11-30T07:59:56Z", t)).toBe(true);
    expect(isOnline("2026-11-30T07:55:00Z", t)).toBe(false);
    expect(agoLabel("2026-11-30T07:59:56Z", t)).toBe("4s ago");
    expect(agoLabel("2026-11-30T07:58:00Z", t)).toBe("2m ago");
  });
  it("labels the app and desktop browsers", () => {
    expect(clientInfo("Mozilla/5.0 (Linux; Android 12) BHSSSExamApp/1.3")).toEqual({ kind: "Android App", version: "1.3" });
    expect(clientInfo("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120").kind).toBe("Desktop Web");
  });
});

import { examDeviceAllowed } from "@/lib/room-rules";
describe("examDeviceAllowed", () => {
  const t = Date.parse("2026-11-30T12:00:00Z");
  it("blocks phone browsers without active server permission", () => {
    expect(examDeviceAllowed("Mobile Web", null, t)).toBe(false);
    expect(examDeviceAllowed("Mobile Web", "2026-11-30T11:00:00Z", t)).toBe(false);
    expect(examDeviceAllowed("Mobile Web", "2026-11-30T13:00:00Z", t)).toBe(true);
    expect(examDeviceAllowed("Android App", null, t)).toBe(true);
  });
});
