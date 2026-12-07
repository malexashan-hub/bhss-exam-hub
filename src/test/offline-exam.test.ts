import { beforeEach, describe, expect, it, vi } from "vitest";
import { acknowledgeSeal, cacheProfile, cachedProfile, localWarningCount, sealedExams, sealExam, type SealedExam } from "@/lib/offline-exam";
import { offlineShellAllowed } from "@/lib/offline-shell";

const record: SealedExam = { receipt: "receipt-1", attemptId: "attempt-1", studentId: "BH-12B-27", name: "Test Student", token: "session-1", answers: { q1: 2 }, sealedAt: "2026-12-07T07:30:00.000Z", reason: "submitted", violations: 0 };
beforeEach(() => localStorage.clear());
describe("sealed offline completion", () => {
  it("keeps the first answers immutable through repeated submit and reload", () => {
    sealExam(record); sealExam({ ...record, answers: { q1: 0 } });
    expect(sealedExams()[0]?.answers).toEqual({ q1: 2 });
  });
  it("keeps queued answers until acknowledgement of that exact receipt", () => {
    sealExam(record); acknowledgeSeal("other-receipt"); expect(sealedExams()).toHaveLength(1);
    acknowledgeSeal("receipt-1"); expect(sealedExams()).toHaveLength(0);
  });
  it("never reports a durable seal when device storage rejects the write", () => {
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage full"); });
    expect(() => sealExam(record)).toThrow("Storage full");
    expect(sealedExams()).toHaveLength(0);
    write.mockRestore();
  });
  it("restricts cached profile recovery to the bound student and saved session", () => {
    cacheProfile({ id: record.studentId, name: record.name, sessionToken: record.token, grade: "12", section: "B", stream: "Natural Science", gender: "Male", photoUrl: null, createdAt: record.sealedAt, verified: true });
    expect(cachedProfile(record.studentId, record.token, record.studentId)?.id).toBe(record.studentId);
    expect(cachedProfile(record.studentId, record.token, "BH-12B-28")).toBeNull();
    expect(cachedProfile(record.studentId, "other-session", record.studentId)).toBeNull();
  });
  it("counts offline departures to the same three-strike limit", () => {
    expect(localWarningCount(0, 0, true)).toBe(1);
    expect(localWarningCount(0, 1, true)).toBe(2);
    expect(localWarningCount(0, 2, true)).toBe(3);
  });
  it("only enables offline shell caching on published origins, with a kill switch", () => {
    expect(offlineShellAllowed("bhss-exam-hub.lovable.app", true, false, false)).toBe(true);
    expect(offlineShellAllowed("bhsss-exam-portal.vercel.app", true, false, false)).toBe(true);
    expect(offlineShellAllowed("id-preview--62844dff.lovable.app", true, false, false)).toBe(false);
    expect(offlineShellAllowed("bhss-exam-hub.lovable.app", false, false, false)).toBe(false);
    expect(offlineShellAllowed("bhss-exam-hub.lovable.app", true, true, false)).toBe(false);
    expect(offlineShellAllowed("bhss-exam-hub.lovable.app", true, false, true)).toBe(false);
  });
});