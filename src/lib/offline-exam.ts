import type { PublicStudent } from "@/lib/students.functions";

export type SealedExam = {
  receipt: string; attemptId: string; studentId: string; name: string; token: string;
  answers: Record<string, number>; sealedAt: string; reason: "submitted" | "timeup" | "blocked"; violations: number;
};
const QUEUE = "bh-sealed-exams-v1";
const PROFILE = "bh-cached-profile-v1";
export const SEAL_CHANGED = "bh-seal-changed";
export function sealedExams(): SealedExam[] {
  try { const value: unknown = JSON.parse(localStorage.getItem(QUEUE) ?? "[]"); return Array.isArray(value) ? value.filter((x): x is SealedExam => !!x && typeof x.receipt === "string" && typeof x.studentId === "string" && typeof x.token === "string" && !!x.answers && typeof x.sealedAt === "string") : []; } catch { return []; }
}
export function sealExam(record: SealedExam): SealedExam {
  const queue = sealedExams();
  const existing = queue.find((x) => x.attemptId === record.attemptId);
  if (existing) return existing; // First completion wins, even after a double tap or reload.
  const copy = { ...record, answers: { ...record.answers } };
  localStorage.setItem(QUEUE, JSON.stringify([...queue, copy])); // Do not claim success if storage fails.
  window.dispatchEvent(new Event(SEAL_CHANGED));
  return copy;
}
export function acknowledgeSeal(receipt: string) {
  localStorage.setItem(QUEUE, JSON.stringify(sealedExams().filter((x) => x.receipt !== receipt)));
  window.dispatchEvent(new Event(SEAL_CHANGED));
}
export function cacheProfile(student: PublicStudent) {
  try { localStorage.setItem(PROFILE, JSON.stringify({ ...student, photoUrl: null })); } catch { /* optional cache */ }
}
export function cachedProfile(id: string, token: string | undefined, boundId: string | undefined): PublicStudent | null {
  try {
    const s = JSON.parse(localStorage.getItem(PROFILE) ?? "null") as PublicStudent | null;
    return s?.id === id && s.sessionToken === token && !!token && boundId === id && s.verified ? s : null;
  } catch { return null; }
}
export function clearProfile() { try { localStorage.removeItem(PROFILE); } catch { /* ignore */ } }
export function localWarningCount(server: number, local: number, departure: boolean): number {
  return Math.max(server, local) + (departure ? 1 : 0);
}