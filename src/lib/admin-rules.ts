import { z } from "zod";
import { normalizeName } from "@/lib/identity";
export function teacherStream(stream: string, id: string) {
  return stream === "Social Science" || (stream === "Both" && id.startsWith("T-SOC-")) ? "Social Science" : "Natural Science";
}
export const canTakeStream = (student: string, target: string | null) => !!target && student === target;
/** Subjects a teacher may upload and see marks for: Mathematics teachers also handle SAT papers for their own stream. */
export const uploadSubjects = (subjects: string[]) => subjects.includes("Mathematics") && !subjects.includes("SAT") ? [...subjects, "SAT"] : subjects;
/** Staff pages the IT Admin can hide from the home page and menus; hidden pages still open from their direct link. */
export const STAFF_PAGES = ["director", "it-admin", "teacher"] as const;
export const isPageVisible = (page: string, hidden: string[] | null | undefined) => !(hidden ?? []).includes(page);
export const canReplaceFace = (existing: { face_verified: boolean } | null) => !existing || !existing.face_verified;
export const SUBJECTS = ["Physics", "Chemistry", "Biology", "Mathematics", "English", "Geography", "History", "Economics", "SAT"] as const;
export const teacherRowSchema = z.object({
  full_name: z.string().trim().min(3).max(100),
  stream: z.enum(["Natural Science", "Social Science"]),
  gender: z.enum(["M", "F"]),
  subjects: z.array(z.enum(SUBJECTS)).min(1).max(9),
});
export type TeacherRow = z.infer<typeof teacherRowSchema>;
export const teacherDetailsSchema = z.object({
  stream: z.enum(["Natural Science", "Social Science", "Both"]),
  grade: z.string().trim().min(1).max(10),
  section: z.string().trim().max(10),
  gender: z.enum(["M", "F"]),
  subjects: z.array(z.enum(SUBJECTS)).min(1).max(9),
  batch: z.string().trim().min(1).max(40),
});
export type TeacherDetails = z.infer<typeof teacherDetailsSchema>;

/** A registration date cannot be in the future (one minute of clock slack allowed). */
export const isValidRegisteredDate = (v: string, now = Date.now()) => { const t = Date.parse(v); return Number.isFinite(t) && t <= now + 60_000; };
export const studentDetailsSchema = z.object({
  grade: z.string().trim().min(1).max(10),
  section: z.string().trim().min(1).max(5),
  stream: z.enum(["Natural Science", "Social Science"]),
  gender: z.enum(["M", "F"]),
  batch: z.string().trim().min(1).max(40),
  registeredAt: z.string().max(40).refine(isValidRegisteredDate, "The registration date cannot be in the future.").optional(),
});
export type StudentDetails = z.infer<typeof studentDetailsSchema>;

/**
 * IT Admin class filter: "all", a whole stream ("Social Science"), or one Natural Science
 * section ("Natural Science:A"). Social Science is filtered as one group.
 */
export function matchesClassFilter(filter: string, p: { stream: string; section: string }) {
  if (filter === "all") return true;
  const [stream, section] = filter.split(":");
  return p.stream === stream && (!section || p.section.toUpperCase() === section);
}
/** Filter choices: every stream, plus each Natural Science section found in the list. */
export function classFilterOptions(people: { stream: string; section: string }[]) {
  const streams = [...new Set(people.map((p) => p.stream).filter(Boolean))].sort();
  const natural = [...new Set(people.filter((p) => p.stream === "Natural Science" && p.section).map((p) => p.section.toUpperCase()))].sort();
  return streams.flatMap((s) => [{ value: s, label: s === "Natural Science" && natural.length ? "Natural Science (all)" : s }, ...(s === "Natural Science" ? natural.map((x) => ({ value: `${s}:${x}`, label: `Natural Science — Section ${x}` })) : [])]);
}

/** School year label, e.g. "2026/27". The school year starts in September. */
export function academicYear(date = new Date()) {
  const y = date.getFullYear();
  const start = date.getMonth() >= 8 ? y : y - 1;
  return `${start}/${String((start + 1) % 100).padStart(2, "0")}`;
}

/** A student's own sign-in session counts as active for this long after their last request. */
export const SESSION_ACTIVE_MS = 2 * 60 * 1000;
/** Verified Student ID + passcode sign-ins always resume cleanly instead of locking the student out; single-device enforcement happens via session token replacement. */
export function sessionBlocksSignIn(examLive: boolean, seenAt: string | null, time = Date.now(), pinVerified = false) {
  if (pinVerified) return false;
  return examLive && !!seenAt && time - Date.parse(seenAt) < SESSION_ACTIVE_MS;
}

/** Staff credential key: each teacher may have a personal password row. */
export const teacherCredentialKey = (id: string) => `teacher:${id}`;

/** Result PIN chosen at registration: digits only, 4 to 6 long. */
export const RESULT_PIN = /^\d{4,6}$/;
export const isValidResultPin = (pin: string) => RESULT_PIN.test(pin);
export async function hashResultPin(studentCode: string, pin: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`bh-result:${studentCode.toUpperCase()}:${pin}`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Students sign in with their ID + result passcode; this many wrong passcodes in a row pauses that ID. */
export const PIN_MAX_FAILURES = 5;
export const PIN_LOCK_MS = 15 * 60 * 1000;
export const pinLocked = (lockedUntil: string | null | undefined, time = Date.now()) => !!lockedUntil && Date.parse(lockedUntil) > time;
export function afterWrongPin(failures: number, time = Date.now()) {
  const n = failures + 1;
  return n >= PIN_MAX_FAILURES ? { pin_failures: 0, pin_locked_until: new Date(time + PIN_LOCK_MS).toISOString() } : { pin_failures: n, pin_locked_until: null };
}

export type PinGuardState = { pin_failures: number; pin_locked_until: string | null };
const EMPTY_PIN_GUARD: PinGuardState = { pin_failures: 0, pin_locked_until: null };

async function pinGuardHmac(payload: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`bh-pin-guard:${payload}`));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Signs caller-scoped failed-PIN state so sign-in throttling never locks another student's account. */
export async function signPinGuard(state: PinGuardState, secret: string) {
  const payload = btoa(JSON.stringify({ f: state.pin_failures, u: state.pin_locked_until }));
  return `${payload}.${await pinGuardHmac(payload, secret)}`;
}

/** Verifies and parses the caller-scoped failed-PIN cookie; invalid or tampered values reset safely. */
export async function verifyPinGuard(cookie: string | undefined, secret: string): Promise<PinGuardState> {
  if (!cookie) return EMPTY_PIN_GUARD;
  const dot = cookie.lastIndexOf(".");
  if (dot <= 0) return EMPTY_PIN_GUARD;
  const payload = cookie.slice(0, dot);
  const sig = cookie.slice(dot + 1);
  if ((await pinGuardHmac(payload, secret)) !== sig) return EMPTY_PIN_GUARD;
  try {
    const parsed = JSON.parse(atob(payload)) as { f?: unknown; u?: unknown };
    const f = typeof parsed.f === "number" && Number.isInteger(parsed.f) && parsed.f >= 0 ? parsed.f : 0;
    const u = typeof parsed.u === "string" ? parsed.u : null;
    return { pin_failures: f, pin_locked_until: u };
  } catch {
    return EMPTY_PIN_GUARD;
  }
}

const REG_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function randomCodeChars(length: number) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => REG_ALPHABET[b & 31]).join("");
}
/** Normalizes a registration access code by stripping dashes/spaces and uppercasing. */
export const normalizeRegistrationCode = (code: string) => code.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
/** Generates an 8-character cryptographic registration code formatted as XXXX-XXXX. */
export function generateRegistrationCode() {
  const raw = randomCodeChars(8);
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}
/** Generates a cryptographic staff reset password using Web Crypto randomness. */
export function generateStaffPasscode(role: "director" | "teacher") {
  const raw = randomCodeChars(8);
  return `BH-${role === "director" ? "DIR" : "TCH"}-${raw.slice(0, 4)}-${raw.slice(4)}`;
}
/** True only when a non-empty server registration code is configured and matches the caller's input. */
export function matchesRegistrationCode(provided: string, expected: string | null | undefined) {
  const exp = expected ? normalizeRegistrationCode(expected) : "";
  const got = normalizeRegistrationCode(provided);
  return exp.length >= 6 && got === exp;
}

/** Per-student one-time registration code: HMAC of the session code and the roster ID, so a code only registers its own student and rotating the session code invalidates all. */
export async function personalRegistrationCode(secret: string, sessionCode: string, rosterId: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`bh-reg:${normalizeRegistrationCode(sessionCode)}|${rosterId.toUpperCase()}`)));
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const raw = Array.from(sig.slice(0, 8), (b) => alphabet[b % alphabet.length]).join("");
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** Server-side quotas capping paid AI face checks per student and school-wide. */
export const FACE_CHECK_STUDENT_LIMIT = 3;
export const FACE_CHECK_STUDENT_WINDOW_MS = 30 * 60 * 1000;
export const FACE_CHECK_SCHOOL_LIMIT = 30;
export const FACE_CHECK_SCHOOL_WINDOW_MS = 60 * 60 * 1000;
export function faceCheckQuotaError(studentAttempts: number, schoolAttempts: number): string | null {
  if (studentAttempts >= FACE_CHECK_STUDENT_LIMIT) return "Too many face verification attempts for this student. Please wait 30 minutes or ask IT Admin.";
  if (schoolAttempts >= FACE_CHECK_SCHOOL_LIMIT) return "Face verification is temporarily paused because of high activity. Please wait and try again, or ask IT Admin.";
  return null;
}

/** Only the owning teacher may remove a non-live bank (or clear its active slot). */
export function teacherBankRemovalError(ownerId: string | null | undefined, callerId: string, isActive: boolean, examLive: boolean): string | null {
  if (!ownerId || ownerId !== callerId) return "Could not remove the question bank.";
  if (isActive && examLive) return "This paper is live right now and cannot be removed.";
  return null;
}

/** Parses teacher sign-in input as either a Teacher ID (T-NAT-## / T-SOC-##) or a normalized full name. */
export const TEACHER_ID_PATTERN = /^T-(?:NAT|SOC)-\d{1,4}$/i;
export function normalizeTeacherLookup(input: string): { kind: "id" | "name"; value: string } {
  const trimmed = input.trim();
  if (TEACHER_ID_PATTERN.test(trimmed)) return { kind: "id", value: trimmed.toUpperCase() };
  return { kind: "name", value: normalizeName(trimmed) };
}
