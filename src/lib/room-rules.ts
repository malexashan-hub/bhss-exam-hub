/* Pure rules for per-section room codes, emergency web access, device monitoring and cohort sync pacing. */
import { parseAppVersion, isMobileDevice } from "@/lib/telegram-webview";

export const roomCodeManagementAllowed = (role: string) => role === "it-admin";
export const matchesSection = (section: string, selected: string) => selected === "all" || section === selected;
export const ROOM_CODE = /^\d{4}$/;
export const ROOM_SECTIONS = ["12A", "12B", "12C"] as const;

/** A student may only use the code of their own section. Sections without a code are not gated. */
export function roomCodeAccepted(codes: Record<string, string>, sectionLabel: string, typed: string | undefined) {
  const expected = codes[sectionLabel.toUpperCase()];
  if (!expected) return true;
  return (typed ?? "").trim() === expected;
}

export function examEntryCodeAccepted(codes: Record<string, string>, section: string, typed: string | undefined, hasAttempt: boolean) {
  return hasAttempt || roomCodeAccepted(codes, section, typed);
}
export async function hashWebPermission(studentCode: string, code: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`web-permission:${studentCode.toUpperCase()}:${code}`));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}
export const permissionCodeActive = (expires: string | null, time = Date.now()) => !!expires && Date.parse(expires) > time;

/** New 4-digit codes, never equal to each other so one section's code never opens another's room. */
export function generateRoomCodes(sections: readonly string[], random: () => number = secureRandom): Record<string, string> {
  const out: Record<string, string> = {};
  const used = new Set<string>();
  for (const s of sections) {
    let code = "";
    do { code = String(Math.floor(random() * 10000)).padStart(4, "0"); } while (used.has(code));
    used.add(code); out[s] = code;
  }
  return out;
}
function secureRandom() {
  const buf = new Uint32Array(1); crypto.getRandomValues(buf);
  return (buf[0] ?? 0) / 0x1_0000_0000;
}

/** Emergency web access lasts long enough for one exam sitting. */
export const WEB_BYPASS_HOURS = 6;
export const webBypassActive = (until: string | null | undefined, time = Date.now()) => !!until && Date.parse(until) > time;

/** Expected concurrency levels; null = All students. */
export const CONCURRENCY_LEVELS = [20, 40, 60, 80, null] as const;
export type Concurrency = (typeof CONCURRENCY_LEVELS)[number];
/** 60+ students: slower heartbeats with wider random jitter so phones never hit the server in the same instant. */
export function syncPlan(level: number | null) {
  const large = level === null || level >= 60;
  return large ? { heartbeatMs: 25_000, jitterMs: 8_000 } : { heartbeatMs: 15_000, jitterMs: 3_000 };
}
/** Next heartbeat delay: base interval plus a fresh random jitter each time. */
export const nextHeartbeatDelay = (plan: { heartbeatMs: number; jitterMs: number }, random = Math.random) => plan.heartbeatMs + Math.floor(random() * plan.jitterMs);

/** A student counts as online when their device was heard from in the last 90 seconds. */
export const ONLINE_WINDOW_MS = 90_000;
export const isOnline = (lastActive: string | null, time = Date.now()) => !!lastActive && time - Date.parse(lastActive) < ONLINE_WINDOW_MS;
export function latest(...times: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const t of times) if (t && (!best || Date.parse(t) > Date.parse(best))) best = t;
  return best;
}
export function agoLabel(at: string | null, time = Date.now()) {
  if (!at) return "never";
  const s = Math.max(0, Math.round((time - Date.parse(at)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

/** "Android App v1.3", "Mobile Web", "Desktop Web" from the browser's user agent. */
export function clientInfo(ua: string, standalone = false): { kind: string; version: string | null } {
  const app = parseAppVersion(ua);
  if (app) return { kind: "Android App", version: app };
  if (standalone) return { kind: "iPhone App", version: null };
  return { kind: isMobileDevice(ua) ? "Mobile Web" : "Desktop Web", version: null };
}

/** Phone browsers may only take exams while a staff-granted web permission is still active on the server. */
export const examDeviceAllowed = (clientKind: string | null | undefined, bypassUntil: string | null | undefined, time = Date.now()) =>
  clientKind !== "Mobile Web" || webBypassActive(bypassUntil, time);
