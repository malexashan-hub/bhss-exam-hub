import { ADMIN_ACTIONS, issueCapability, verifyCapability, type AdminAction } from "@/lib/admin-capability";
import { createServerFn } from "@tanstack/react-start";
import { deviceBindingBlock } from "@/lib/device-binding";
import { z } from "zod";
import { normalizeName, requireRosterName, requireAdminPin } from "@/lib/identity";
import type { TablesInsert, TablesUpdate } from "@/integrations/supabase/types";
export { normalizeName } from "@/lib/identity";

import { latest, isOnline, CONCURRENCY_LEVELS } from "@/lib/room-rules";
import { canReplaceFace, teacherRowSchema, teacherDetailsSchema, studentDetailsSchema, academicYear, teacherCredentialKey, RESULT_PIN, hashResultPin, pinLocked, afterWrongPin, signPinGuard, verifyPinGuard, generateRegistrationCode, matchesRegistrationCode, personalRegistrationCode, FACE_CHECK_STUDENT_WINDOW_MS, FACE_CHECK_SCHOOL_WINDOW_MS, faceCheckQuotaError } from "@/lib/admin-rules";

const BUCKET = "student-photos";
const clientSchema = z.object({ kind: z.string().max(30), version: z.string().max(20).nullable() });
const PIN_GUARD_COOKIE = "bh_pin_guard";

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

// Class, stream and gender come from the school roster record, not the form.
const registerSchema = z.object({
  registrationCode: z.string().trim().min(4, "Enter the registration code from IT Admin").max(32),
  fullName: z.string().trim().min(3, "Enter your full name").max(100),
  photo: z.string().startsWith("data:image/jpeg;base64,").max(3_000_000),
  resultPin: z.string().regex(RESULT_PIN, "Your result passcode must be 4 to 6 numbers."),
});

export type PublicStudent = {
  id: string; name: string; grade: string; section: string; stream: string; gender: string; photoUrl: string | null; createdAt: string; verified: boolean; sessionToken?: string;
};

async function signedUrl(path: string) {
  const sb = await admin();
  const { data } = await sb.storage.from(BUCKET).createSignedUrl(path, 60 * 60);
  return data?.signedUrl ?? null;
}

async function photoDataUrl(path: string) {
  const sb = await admin();
  const { data } = await sb.storage.from(BUCKET).download(path);
  if (!data) return null;
  const { bytesToDataUrl } = await import("@/lib/face-grid");
  return bytesToDataUrl(new Uint8Array(await data.arrayBuffer()));
}

/** Small face tile stored next to each registration photo, used for the school-wide face grid. */
const thumbPath = (photoPath: string) => `thumbs/${photoPath}`;

async function saveFaceTile(photoPath: string, photo: Uint8Array) {
  try {
    const { makeFaceThumb } = await import("@/lib/face-grid");
    const sb = await admin();
    const tile = makeFaceThumb(photo);
    await sb.storage.from(BUCKET).upload(thumbPath(photoPath), tile, { contentType: "image/jpeg", upsert: true });
    return tile;
  } catch (e) {
    console.error("Could not save face tile", photoPath, e);
    return null;
  }
}

/** Reads a student's stored face tile, creating it from the full photo the first time. */
async function faceTile(photoPath: string): Promise<Uint8Array | null> {
  const sb = await admin();
  const { data } = await sb.storage.from(BUCKET).download(thumbPath(photoPath));
  if (data) return new Uint8Array(await data.arrayBuffer());
  const { data: full } = await sb.storage.from(BUCKET).download(photoPath);
  if (!full) return null;
  return saveFaceTile(photoPath, new Uint8Array(await full.arrayBuffer()));
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]!); }
  }));
  return out;
}

type Row = { student_code: string; full_name: string; grade: string; section: string; stream: string; gender: string; photo_path: string; created_at: string; face_verified: boolean };
async function toPublic(r: Row): Promise<PublicStudent> {
  return { id: r.student_code, name: r.full_name, grade: r.grade, section: r.section, stream: r.stream, gender: r.gender, photoUrl: r.face_verified && r.photo_path ? await signedUrl(r.photo_path) : null, createdAt: r.created_at, verified: r.face_verified };
}

export const registerStudent = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => registerSchema.parse(d))
  .handler(async ({ data }) => {
    const sb = await admin();
    const { data: settings } = await sb.from("exam_settings").select("registration_open,registration_code").eq("id", 1).single();
    if (!settings?.registration_open) throw new Error("Registration is closed. Please contact IT Admin.");
    if (!settings.registration_code) throw new Error("Registration is closed. Please contact IT Admin.");
    const { data: roster, error: rosterError } = await sb.from("school_roster").select("*").eq("kind", "student");
    if (rosterError) throw new Error("Could not check the school list. Please try again.");
    const record = requireRosterName(roster ?? [], data.fullName);
    // Each student has their own code from IT Admin, so a name alone can't claim someone else's identity.
    if (!matchesRegistrationCode(data.registrationCode, await personalRegistrationCode(capabilitySecret(), settings.registration_code, record.id))) throw new Error("Invalid registration code. Ask IT Admin for your personal registration code.");
    const { data: existing } = await sb.from("registered_students").select("id,face_verified,photo_path,student_code,results_pin_hash").eq("roster_id", record.id).maybeSingle();
    if (!canReplaceFace(existing)) throw new Error("You are already registered. Please sign in or contact IT Admin for your ID.");
    // Re-registering after a face reset proves ownership with the student's existing result passcode.
    if (existing?.results_pin_hash && (await hashResultPin(existing.student_code, data.resultPin)) !== existing.results_pin_hash) {
      throw new Error("To register again, enter your existing result passcode. Ask IT Admin to reset it if you forgot it.");
    }
    const section = record.section.toUpperCase();
    const encoded = data.photo.split(",")[1];
    if (!encoded) throw new Error("Please retake your photo.");
    const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    if (bytes.length < 5000) throw new Error("Photo is too small. Please retake it.");
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("Please retake your photo.");

    // Enforce per-student and school-wide quotas before calling the metered AI face check.
    const studentSince = new Date(Date.now() - FACE_CHECK_STUDENT_WINDOW_MS).toISOString();
    const schoolSince = new Date(Date.now() - FACE_CHECK_SCHOOL_WINDOW_MS).toISOString();
    const [studentChecks, schoolChecks] = await Promise.all([
      sb.from("exam_events").select("id", { count: "exact", head: true }).eq("kind", "face_check").eq("student_code", record.id).gte("created_at", studentSince),
      sb.from("exam_events").select("id", { count: "exact", head: true }).eq("kind", "face_check").gte("created_at", schoolSince),
    ]);
    const quotaErr = faceCheckQuotaError(studentChecks.count ?? 0, schoolChecks.count ?? 0);
    if (quotaErr) throw new Error(quotaErr);
    await sb.from("exam_events").insert({ kind: "face_check", student_code: record.id, round: null, message: "Registration face verification" });

    const { checkUncovered, checkNotDuplicate } = await import("@/lib/face.server");
    await checkUncovered(data.photo);
    const { data: others } = await sb.from("registered_students").select("student_code,photo_path").eq("face_verified", true).neq("student_code", record.id).neq("photo_path", "").order("created_at");
    // Every registered face is a small stored tile; all of them go into one compact grid and one AI check.
    const loaded = (await mapLimit(others ?? [], 12, async (o) => ({ code: o.student_code, path: o.photo_path, tile: await faceTile(o.photo_path) }))).filter((o): o is { code: string; path: string; tile: Uint8Array } => !!o.tile);
    await checkNotDuplicate(data.photo, loaded.map((o) => o.tile), loaded.map((o) => o.code), (i) => photoDataUrl(loaded[i]!.path));

    const code = record.id; // official school ID, e.g. BH-12A-01
    const path = `${code}/${Date.now()}.jpg`;
    const up = await sb.storage.from(BUCKET).upload(path, bytes, { contentType: "image/jpeg" });
    if (up.error) throw new Error("Could not save the photo. Please try again.");
    await saveFaceTile(path, bytes);
    const token = crypto.randomUUID();
    const values = {
      session_token: token, session_seen_at: new Date().toISOString(), created_at: new Date().toISOString(),
      student_code: code, full_name: record.full_name, grade: record.grade, section, stream: record.stream, gender: record.gender, photo_path: path, roster_id: record.id, face_verified: true,
      results_pin_hash: await hashResultPin(code, data.resultPin),
    };
    const { data: row, error } = existing
      ? await sb.from("registered_students").update(values).eq("id", existing.id).eq("face_verified", false).select().single()
      : await sb.from("registered_students").insert(values).select().single();
    if (error || !row) {
      await sb.storage.from(BUCKET).remove([path, thumbPath(path)]);
      throw new Error("Could not register. Please try again.");
    }
    if (existing?.photo_path) await sb.storage.from(BUCKET).remove([existing.photo_path, thumbPath(existing.photo_path)]);
    return { ...(await toPublic(row)), sessionToken: token };
  });

export const loginStudent = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(3).max(30), pin: z.string().trim().max(10).optional(), token: z.string().uuid().optional(), room: z.string().trim().max(8).optional(), client: clientSchema.optional(), bound: z.object({ id: z.string().trim().min(3).max(30), name: z.string().max(100), boundAt: z.string().max(40) }).optional() }).parse(d))
  .handler(async ({ data }) => {
    const sb = await admin();
    // One device = one student: a device bound to someone else stays blocked until IT Admin clears that binding.
    if (data.bound && data.bound.id.toUpperCase() !== data.id.toUpperCase()) {
      const { data: owner } = await sb.from("registered_students").select("device_binding_reset_at").eq("student_code", data.bound.id.toUpperCase()).maybeSingle();
      const block = deviceBindingBlock(data.bound, data.id, owner ? owner.device_binding_reset_at : new Date().toISOString());
      if (block) return { ok: false as const, error: block };
    }
    const { getCookie, setCookie, deleteCookie, getRequestUrl } = await import("@tanstack/react-start/server");
    const guardSecret = process.env["SUPABASE_SERVICE_ROLE_KEY"] ?? process.env["IT_ADMIN_PASSCODE"] ?? "bh-pin-guard";
    const secureCookie = getRequestUrl().protocol === "https:";
    const guard = await verifyPinGuard(getCookie(PIN_GUARD_COOKIE), guardSecret);
    const recordCallerFailure = async () => {
      const next = afterWrongPin(guard.pin_failures);
      setCookie(PIN_GUARD_COOKIE, await signPinGuard(next, guardSecret), { httpOnly: true, sameSite: "lax", secure: secureCookie, path: "/", maxAge: 15 * 60 });
    };

    const { data: row } = await sb.from("registered_students").select("*").eq("student_code", data.id.toUpperCase()).maybeSingle();
    const wrong = { ok: false as const, error: "Student ID or passcode is wrong." };
    const sameDevice = !!row && !!data.token && data.token === row.session_token;
    // Students sign in with their ID + the passcode they chose at registration; a reload on the same device reuses its session token.
    if (!sameDevice) {
      if (!data.pin) return { ok: false as const, error: "Please sign in again with your student ID and passcode." };
      if (pinLocked(guard.pin_locked_until)) return { ok: false as const, error: "Too many wrong passcodes. Please wait 15 minutes and try again, or ask IT Admin." };
      if (!row) {
        await recordCallerFailure();
        return wrong;
      }
      if (!row.results_pin_hash) return { ok: false as const, error: "No passcode is set for this ID. Please ask IT Admin to set one." };
      if ((await hashResultPin(row.student_code, data.pin)) !== row.results_pin_hash) {
        await recordCallerFailure();
        return wrong;
      }
      if (guard.pin_failures || guard.pin_locked_until) deleteCookie(PIN_GUARD_COOKIE, { path: "/" });
    }
    if (!row) return wrong;
    if (!row.face_verified) return { ok: false as const, error: "IT Admin reset your face verification. Please register again with a fresh photo." };
    // Verified Student ID + passcode always resumes smoothly; replacing session_token ensures only one active device at a time.
    const token = sameDevice && data.token ? data.token : crypto.randomUUID();
    const stamp = new Date().toISOString();
    await sb.from("registered_students").update({ session_token: token, session_seen_at: stamp, last_ping_at: stamp, ...(data.client ? { client_kind: data.client.kind, client_version: data.client.version } : {}) }).eq("id", row.id);
    return { ok: true as const, webBypassUntil: row.web_bypass_until, student: { ...(await toPublic(row)), sessionToken: token } };
  });

/** Keeps the student's sign-in active; reports when another device has taken over. */
export const studentPing = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(3).max(30), token: z.string().uuid(), client: clientSchema.optional() }).parse(d))
  .handler(async ({ data }) => {
    const sb = await admin();
    const stamp = new Date().toISOString();
    const { data: row } = await sb.from("registered_students").update({ session_seen_at: stamp, last_ping_at: stamp, ...(data.client ? { client_kind: data.client.kind, client_version: data.client.version } : {}) }).eq("student_code", data.id.toUpperCase()).eq("session_token", data.token).select("id,web_bypass_until").maybeSingle();
    return { active: !!row, webBypassUntil: row?.web_bypass_until ?? null };
  });

export const studentSignOut = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(3).max(30), token: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const sb = await admin();
    await sb.from("registered_students").update({ session_token: null, session_seen_at: null }).eq("student_code", data.id.toUpperCase()).eq("session_token", data.token);
    return { ok: true };
  });

function checkPasscode(p: string) {
  requireAdminPin(p, process.env["IT_ADMIN_PASSCODE"]);
}
function capabilitySecret() {
  const s = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!s) throw new Error("Admin approvals are not configured.");
  return s;
}
/** Sensitive IT Admin actions need the passcode plus a fresh approval issued for that exact action and target. */
async function requireCapability(passcode: string, token: string, action: AdminAction, target: string) {
  checkPasscode(passcode);
  if (!(await verifyCapability(capabilitySecret(), token, action, target))) throw new Error("This approval has expired. Please try again.");
}

export const adminApproveAction = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), action: z.enum(ADMIN_ACTIONS), target: z.string().max(60) }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    return { token: await issueCapability(capabilitySecret(), data.action, data.target) };
  });

export const adminSetRegistration = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), open: z.boolean(), regenerate: z.boolean().optional() }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    const sb = await admin();
    const { data: current } = await sb.from("exam_settings").select("registration_code").eq("id", 1).maybeSingle();
    const registrationCode = data.open ? (data.regenerate || !current?.registration_code ? generateRegistrationCode() : current.registration_code) : null;
    const { error } = await sb.from("exam_settings").upsert({ id: 1, registration_open: data.open, registration_code: registrationCode, updated_at: new Date().toISOString() });
    if (error) throw new Error("Could not update registration.");
    const { notifyStatusChanges } = await import("@/lib/telegram.server");
    await notifyStatusChanges().catch((e) => console.error("Telegram notice failed", e));
    return { ok: true, registrationCode };
  });

export const adminListStudents = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200) }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    const sb = await admin();
    const { data: rows, error } = await sb.from("registered_students").select("*").order("created_at", { ascending: false });
    if (error) throw new Error("Could not load students.");
    return Promise.all((rows ?? []).map(toPublic));
  });

export const adminDeleteStudent = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), capability: z.string().min(10).max(200), id: z.string().min(3).max(30) }).parse(d))
  .handler(async ({ data }) => {
    await requireCapability(data.passcode, data.capability, "reset-face", data.id);
    const sb = await admin();
    const { data: row } = await sb.from("registered_students").select("photo_path").eq("student_code", data.id).maybeSingle();
    const { error } = await sb.from("registered_students").update({ face_verified: false, photo_path: "" }).eq("student_code", data.id);
    if (error) throw new Error("Could not remove this registration.");
    if (row?.photo_path) await sb.storage.from(BUCKET).remove([row.photo_path, thumbPath(row.photo_path)]);
    return { ok: true };
  });

export type RosterPerson = { id: string; full_name: string; kind: string; grade: string; section: string; stream: string; gender: string; subjects: string[]; batch: string };
export const adminDirectory = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200) }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    const sb = await admin();
    const [roster, registered] = await Promise.all([
      sb.from("school_roster").select("*").order("full_name"),
      sb.from("registered_students").select("*").order("created_at", { ascending: false }),
    ]);
    if (roster.error || registered.error) throw new Error("Could not load the school directory.");
    const { data: st } = await sb.from("exam_settings").select("registration_open,registration_code,hidden_staff_roles").eq("id", 1).single();
    const verified = new Set(registered.data.filter((r) => r.face_verified).map((r) => r.student_code));
    const personalCodes: Record<string, string> = {};
    if (st?.registration_open && st.registration_code) for (const r of roster.data) if (r.kind === "student" && !verified.has(r.id)) personalCodes[r.id] = await personalRegistrationCode(capabilitySecret(), st.registration_code, r.id);
    return { personalCodes, hiddenStaffRoles: st?.hidden_staff_roles ?? [], registrationOpen: !!st?.registration_open, registrationCode: st?.registration_open ? (st.registration_code ?? null) : null, roster: roster.data, registered: await Promise.all(registered.data.map(toPublic)) };
  });

export const adminEditName = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), id: z.string().min(1).max(40), target: z.enum(["roster", "registered"]), name: z.string().trim().min(3).max(100) }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    const sb = await admin();
    const { error } = await sb.rpc("admin_edit_identity_name", { person_id: data.id, person_target: data.target, new_name: data.name.replace(/\s+/g, " ") });
    if (error) throw new Error("Could not save this name. Please try again.");
    return { ok: true };
  });

/* ---------------- Batch upload & manual add ---------------- */

const STREAMS = ["Natural Science", "Social Science"] as const;
const rosterRowSchema = z.object({
  full_name: z.string().trim().min(3).max(100),
  grade: z.string().trim().min(1).max(10),
  section: z.string().trim().min(1).max(5),
  stream: z.enum(STREAMS),
  gender: z.enum(["M", "F"]),
});
type RosterRow = z.infer<typeof rosterRowSchema>;

type RosterRecord = { id: string; full_name: string; kind: string; grade: string; section: string; batch: string };

/** Next official ID for a class, e.g. BH-12A-04 after BH-12A-03. */
function nextId(existing: RosterRecord[], grade: string, section: string, taken: Set<string>) {
  const prefix = `BH-${grade}${section.toUpperCase()}-`;
  let max = 0;
  for (const r of existing) {
    if (!r.id.startsWith(prefix)) continue;
    const n = Number(r.id.slice(prefix.length));
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  let n = max;
  let id = "";
  do { n += 1; id = `${prefix}${String(n).padStart(2, "0")}`; } while (taken.has(id));
  taken.add(id);
  return id;
}

export const adminUploadRoster = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), batch: z.string().trim().min(1).max(40), rows: z.array(rosterRowSchema).min(1).max(2000) }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    const sb = await admin();
    const { data: existing, error } = await sb.from("school_roster").select("id,full_name,kind,grade,section,batch");
    if (error) throw new Error("Could not read the school list. Please try again.");
    const roster = (existing ?? []) as RosterRecord[];
    const taken = new Set(roster.map((r) => r.id));
    const seen = new Set(roster.filter((r) => r.kind === "student").map((r) => `${normalizeName(r.full_name)}|${r.grade}${r.section.toUpperCase()}`));
    const inserts: TablesInsert<"school_roster">[] = [];
    let skipped = 0;
    for (const row of data.rows) {
      const key = `${normalizeName(row.full_name)}|${row.grade}${row.section.toUpperCase()}`;
      if (seen.has(key)) { skipped += 1; continue; }
      seen.add(key);
      inserts.push({
        id: nextId(roster, row.grade, row.section, taken),
        full_name: row.full_name.replace(/\s+/g, " "),
        kind: "student",
        grade: row.grade,
        section: row.section.toUpperCase(),
        stream: row.stream,
        gender: row.gender,
        subjects: [],
        batch: data.batch,
      });
    }
    if (inserts.length) {
      const { error: insErr } = await sb.from("school_roster").insert(inserts);
      if (insErr) throw new Error("Could not save the new list. Please try again.");
    }
    return { ok: true, added: inserts.length, skipped };
  });

export const adminAddRosterStudent = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), student: rosterRowSchema }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    const sb = await admin();
    const { data: existing, error } = await sb.from("school_roster").select("id,full_name,kind,grade,section,batch");
    if (error) throw new Error("Could not read the school list. Please try again.");
    const roster = (existing ?? []) as RosterRecord[];
    const s = data.student;
    const dup = roster.some((r) => r.kind === "student" && normalizeName(r.full_name) === normalizeName(s.full_name) && r.grade === s.grade && r.section.toUpperCase() === s.section.toUpperCase());
    if (dup) throw new Error("This student is already in the school list for that class.");
    const taken = new Set(roster.map((r) => r.id));
    const id = nextId(roster, s.grade, s.section, taken);
    const { error: insErr } = await sb.from("school_roster").insert({
      id, full_name: s.full_name.replace(/\s+/g, " "), kind: "student", grade: s.grade,
      section: s.section.toUpperCase(), stream: s.stream, gender: s.gender, subjects: [], batch: academicYear(),
    });
    if (insErr) throw new Error("Could not add the student. Please try again.");
    return { ok: true, id };
  });

/** Remove a registration + photo so the student can re-register and re-verify their face. */
export const adminResetFace = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), capability: z.string().min(10).max(200), id: z.string().min(3).max(30) }).parse(d))
  .handler(async ({ data }) => {
    await requireCapability(data.passcode, data.capability, "reset-face", data.id);
    const sb = await admin();
    const { data: row } = await sb.from("registered_students").select("photo_path").eq("student_code", data.id).maybeSingle();
    if (!row) throw new Error("This student has no registration to reset.");
    const { error } = await sb.from("registered_students").update({ face_verified: false, photo_path: "" }).eq("student_code", data.id);
    if (error) throw new Error("Could not reset this verification.");
    if (row.photo_path) await sb.storage.from(BUCKET).remove([row.photo_path, thumbPath(row.photo_path)]);
    return { ok: true };
  });

export const adminUploadTeachers = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), capability: z.string().min(10).max(200), batch: z.string().trim().min(1).max(40), rows: z.array(teacherRowSchema).min(1).max(2000) }).parse(d))
  .handler(async ({ data }) => {
    await requireCapability(data.passcode, data.capability, "upload-teachers", data.batch);
    const sb = await admin();
    const { data: existing, error } = await sb.from("school_roster").select("id,full_name,stream").eq("kind", "teacher");
    if (error) throw new Error("Could not read teachers.");
    const taken = new Set((existing ?? []).map(r => r.id));
    const names = new Set((existing ?? []).map(r => `${normalizeName(r.full_name)}|${r.stream}`));
    const inserts: TablesInsert<"school_roster">[] = [];
    let skipped = 0;
    for (const r of data.rows) {
      const key = `${normalizeName(r.full_name)}|${r.stream}`;
      if (names.has(key)) { skipped++; continue; }
      names.add(key);
      const prefix = r.stream === "Natural Science" ? "T-NAT-" : "T-SOC-";
      let n = 1;
      while (taken.has(`${prefix}${String(n).padStart(2, "0")}`)) n++;
      const id = `${prefix}${String(n).padStart(2, "0")}`;
      taken.add(id);
      inserts.push({ ...r, id, kind: "teacher", grade: "12", section: "", batch: data.batch });
    }
    if (inserts.length) {
      const { error: saveError } = await sb.from("school_roster").insert(inserts);
      if (saveError) throw new Error("Could not add teachers. Please try again.");
    }
    return { added: inserts.length, skipped };
  });

/** Permanently remove a student or teacher from the school list. */
export const adminDeletePerson = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), capability: z.string().min(10).max(200), id: z.string().min(3).max(40) }).parse(d))
  .handler(async ({ data }) => {
    await requireCapability(data.passcode, data.capability, "delete-person", data.id);
    const sb = await admin();
    const { data: person } = await sb.from("school_roster").select("id,kind").eq("id", data.id).maybeSingle();
    if (!person) throw new Error("This person is not in the school list.");
    if (person.kind === "teacher") {
      const { data: st } = await sb.from("exam_settings").select("exam_live,active_bank_id").eq("id", 1).single();
      const { data: banks } = await sb.from("question_banks").select("id").eq("teacher_id", data.id);
      if (st?.exam_live && (banks ?? []).some((b) => b.id === st.active_bank_id)) throw new Error("This teacher's paper is live. Close the exam first.");
      const unlink = await sb.from("question_banks").update({ teacher_id: null }).eq("teacher_id", data.id);
      if (unlink.error) throw new Error("Could not remove this teacher.");
      await sb.from("staff_credentials").delete().eq("role", teacherCredentialKey(data.id));
    } else {
      const { data: reg } = await sb.from("registered_students").select("photo_path").eq("student_code", data.id).maybeSingle();
      for (const table of ["exam_events", "round_results", "exam_attempts"] as const) {
        const { error } = await sb.from(table).delete().eq("student_code", data.id);
        if (error) throw new Error("Could not remove this student's exam records.");
      }
      await sb.from("telegram_users").update({ student_code: null, id_confirmed: false, state: "await_login_id", state_data: {} }).eq("student_code", data.id);
      const { error } = await sb.from("registered_students").delete().eq("student_code", data.id);
      if (error) throw new Error("Could not remove this student's registration.");
      if (reg?.photo_path) await sb.storage.from(BUCKET).remove([reg.photo_path, thumbPath(reg.photo_path)]);
    }
    const { error } = await sb.from("school_roster").delete().eq("id", data.id);
    if (error) throw new Error("Could not remove this person.");
    return { ok: true };
  });

export const adminEditTeacher = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), id: z.string().min(3).max(40), details: teacherDetailsSchema }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    const sb = await admin();
    const { error, data: row } = await sb.from("school_roster").update({ ...data.details, section: data.details.section.toUpperCase() }).eq("id", data.id).eq("kind", "teacher").select("id").maybeSingle();
    if (error || !row) throw new Error("Could not save the teacher's details.");
    return { ok: true };
  });

/** IT Admin edits a student's class details and, when registered, their registration date. */
export const adminEditStudent = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), capability: z.string().min(10).max(200), id: z.string().min(3).max(30), details: studentDetailsSchema }).parse(d))
  .handler(async ({ data }) => {
    await requireCapability(data.passcode, data.capability, "edit-student", data.id);
    const sb = await admin();
    const { registeredAt, ...d } = data.details;
    const section = d.section.toUpperCase();
    const { data: row, error } = await sb.from("school_roster").update({ ...d, section }).eq("id", data.id).eq("kind", "student").select("id").maybeSingle();
    if (error || !row) throw new Error("Could not save this student's details.");
    const reg: TablesUpdate<"registered_students"> = { grade: d.grade, section, stream: d.stream, gender: d.gender };
    if (registeredAt) reg.created_at = new Date(registeredAt).toISOString();
    const { error: regError } = await sb.from("registered_students").update(reg).eq("student_code", data.id);
    if (regError) throw new Error("Saved the school list, but could not update the registration. Please try again.");
    return { ok: true };
  });

export const adminResetResultPin = createServerFn({ method: "POST" })
 .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), capability: z.string().min(10).max(200), id: z.string().min(3).max(30) }).parse(d))
 .handler(async ({ data }) => {
   await requireCapability(data.passcode, data.capability, "reset-result-pin", data.id); const sb = await admin();
   const pin = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 900000));
   const { data: row, error } = await sb.from("registered_students").update({ results_pin_hash: await hashResultPin(data.id,pin), pin_failures: 0, pin_locked_until: null }).eq("student_code",data.id).select("id").maybeSingle();
   if (error || !row) throw new Error("Could not reset this student's result passcode."); return { ok: true, pin };
 });
export const adminSetStaffVisibility = createServerFn({ method: "POST" })
 .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), capability: z.string().min(10).max(200), hidden: z.array(z.enum(["director","it-admin","teacher"])).max(3) }).parse(d))
 .handler(async ({ data }) => { await requireCapability(data.passcode, data.capability, "staff-visibility", [...data.hidden].sort().join(",")); const sb = await admin(); const { error } = await sb.from("exam_settings").update({ hidden_staff_roles: data.hidden }).eq("id",1); if(error) throw new Error("Could not change page visibility."); return { ok:true }; });

/** IT Admin live sign-in monitor: every registered student with online status, device and last activity. */
export const adminLiveMonitor = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200) }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    const sb = await admin();
    const [{ data: rows }, { data: exams }, { data: quizzes }, { data: cfg }] = await Promise.all([
      sb.from("registered_students").select("student_code,full_name,grade,section,stream,session_token,session_seen_at,last_ping_at,client_kind,client_version,web_bypass_until").order("student_code"),
      sb.from("exam_attempts").select("student_code,last_seen_at").eq("status", "in_progress"),
      sb.from("quiz_attempts").select("student_code,last_seen_at").eq("status", "in_progress"),
      sb.from("exam_settings").select("expected_concurrency").eq("id", 1).maybeSingle(),
    ]);
    const writing = new Map<string, string | null>();
    for (const a of [...(exams ?? []), ...(quizzes ?? [])]) writing.set(a.student_code, latest(writing.get(a.student_code), a.last_seen_at));
    const time = Date.now();
    const students = (rows ?? []).map((r) => {
      const lastActive = latest(r.last_ping_at, r.session_seen_at, writing.get(r.student_code));
      return {
        code: r.student_code, name: r.full_name, section: `${r.grade}${r.section}`, stream: r.stream,
        signedIn: !!r.session_token, online: !!r.session_token && isOnline(lastActive, time), inExam: writing.has(r.student_code),
        client: r.client_kind ? `${r.client_kind}${r.client_version ? ` v${r.client_version}` : ""}` : null,
        webAccess: !!r.web_bypass_until && Date.parse(r.web_bypass_until) > time, lastActive,
      };
    });
    return { now: new Date(time).toISOString(), concurrency: cfg?.expected_concurrency ?? null, students };
  });

/** Expected concurrency (20/40/60/80/All): 60+ switches exam devices to jittered 25s heartbeats. */
export const adminSetConcurrency = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), capability: z.string().min(10).max(200), level: z.number().int().nullable() }).refine((v) => (CONCURRENCY_LEVELS as readonly (number | null)[]).includes(v.level), "Choose 20, 40, 60, 80 or All").parse(d))
  .handler(async ({ data }) => {
    await requireCapability(data.passcode, data.capability, "concurrency", String(data.level));
    const sb = await admin();
    const { error } = await sb.from("exam_settings").update({ expected_concurrency: data.level }).eq("id", 1);
    if (error) throw new Error("Could not save the cohort size.");
    return { ok: true };
  });

/** IT Admin frees a student's phone binding (broken or replaced phone) so another account may sign in on it. */
export const adminClearDeviceBinding = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), id: z.string().min(3).max(30) }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    const sb = await admin();
    const { data: row, error } = await sb.from("registered_students").update({ device_binding_reset_at: new Date().toISOString() }).eq("student_code", data.id.toUpperCase()).select("id").maybeSingle();
    if (error || !row) throw new Error("Could not clear this student's device binding.");
    return { ok: true };
  });

/** IT Admin mission control: database health, recent student requests and the master traffic switch. */
export const adminServerControl = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200) }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    const sb = await admin();
    const [metrics, cfg, pings, exams, quizzes] = await Promise.all([
      sb.rpc("server_metrics"),
      sb.from("exam_settings").select("traffic_paused,expected_concurrency").eq("id", 1).maybeSingle(),
      sb.from("registered_students").select("student_code,grade,section,last_ping_at").not("last_ping_at", "is", null).order("last_ping_at", { ascending: false }).limit(25),
      sb.from("exam_attempts").select("student_code,last_seen_at").not("last_seen_at", "is", null).order("last_seen_at", { ascending: false }).limit(25),
      sb.from("quiz_attempts").select("student_code,last_seen_at").not("last_seen_at", "is", null).order("last_seen_at", { ascending: false }).limit(25),
    ]);
    const m = (metrics.data ?? {}) as { started_at?: string; xact_commit?: number; xact_rollback?: number; connections?: number; active?: number; max_connections?: number };
    const sections = new Map((pings.data ?? []).map((p) => [p.student_code, `${p.grade}${p.section}`]));
    const stream = [
      ...(pings.data ?? []).map((p) => ({ at: p.last_ping_at!, path: "/api/studentPing", code: p.student_code })),
      ...(exams.data ?? []).map((a) => ({ at: a.last_seen_at!, path: "/api/studentSync", code: a.student_code })),
      ...(quizzes.data ?? []).map((a) => ({ at: a.last_seen_at!, path: "/api/studentQuizSync", code: a.student_code })),
    ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30).map((r) => ({ ...r, section: sections.get(r.code) ?? "" }));
    return {
      now: new Date().toISOString(),
      startedAt: m.started_at ?? null,
      transactions: Number(m.xact_commit ?? 0) + Number(m.xact_rollback ?? 0),
      connections: Number(m.connections ?? 0),
      activeConnections: Number(m.active ?? 0),
      maxConnections: Number(m.max_connections ?? 0),
      poolSize: 200,
      trafficPaused: !!cfg.data?.traffic_paused,
      concurrency: cfg.data?.expected_concurrency ?? null,
      stream,
    };
  });

export const adminSetTraffic = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: z.string().min(1).max(200), paused: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    checkPasscode(data.passcode);
    const sb = await admin();
    const { error } = await sb.from("exam_settings").update({ traffic_paused: data.paused, updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) throw new Error("Could not change the traffic switch.");
    return { ok: true };
  });
