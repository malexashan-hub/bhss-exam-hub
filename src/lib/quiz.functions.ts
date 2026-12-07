import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { teacherStream } from "@/lib/admin-rules";
import { readmitDeadline, remainingSeconds, mergeAnswers, HELP_COOLDOWN_SEC } from "@/lib/exam-timing";
import { shuffle } from "@/lib/identity";
import { groupByPassage } from "@/lib/paper";
import { syncPlan } from "@/lib/room-rules";
import { canTakeQuiz, classLabel, quizScore, QUIZ_EXTEND_MINUTES, quizShouldBlock, QUIZ_MAX_MINUTES, QUIZ_MIN_MINUTES, QUIZ_MAX_QUESTIONS, QUIZ_ENTRY_SECONDS, quizEntryState } from "@/lib/quiz-rules";
import { teacher, student, requireExamDevice, figureLinks, validateRoomEntry, issueOfflineReceipt, type Question } from "@/lib/exam.functions";

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
const now = () => new Date().toISOString();
const pass = z.string().min(1).max(200);
const tid = z.string().max(30);
const who = z.object({ name: z.string().min(1).max(100), id: z.string().min(3).max(30), token: z.string().uuid() });
type Quiz = { id: string; teacher_id: string; subject: string; title: string; stream: string; sections: string[]; duration_sec: number; questions: unknown; given: string | null; status: string; results_released: boolean; created_at: string; closed_at: string | null; entry_window_sec: number | null; selected_codes: string[] | null; bonus_questions: string[] };
const qs = (q: Quiz) => q.questions as Question[];

/** Marks and closes every running attempt whose time is up (or whose quiz was closed). */
async function settle(quizzes: Quiz[]) {
  if (!quizzes.length) return;
  const sb = await admin();
  const byId = new Map(quizzes.map((q) => [q.id, q]));
  const closedIds = quizzes.filter((q) => q.status !== "live").map((q) => q.id);
  const liveIds = quizzes.filter((q) => q.status === "live").map((q) => q.id);
  const expired: { id: string; quiz_id: string; answers: unknown }[] = [];
  if (closedIds.length) {
    const { data } = await sb.from("quiz_attempts").select("id,quiz_id,answers").in("quiz_id", closedIds).eq("status", "in_progress");
    if (data) expired.push(...data);
  }
  if (liveIds.length) {
    const { data } = await sb.from("quiz_attempts").select("id,quiz_id,answers").in("quiz_id", liveIds).eq("status", "in_progress").lte("deadline_at", now());
    if (data) expired.push(...data);
  }
  for (const a of expired) {
    const q = byId.get(a.quiz_id);
    if (!q) continue;
    const { score, total } = quizScore(qs(q), a.answers as Record<string, number>, q.bonus_questions);
    await sb.from("quiz_attempts").update({ status: "submitted", score, total, submitted_at: now() }).eq("id", a.id).eq("status", "in_progress");
  }
}

/* ---------------- Teacher ---------------- */
export const teacherQuizzes = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid }).parse(d))
  .handler(async ({ data }) => {
    const t = await teacher(data.passcode, data.teacherId);
    const sb = await admin();
    const stream = teacherStream(t.stream, t.id);
    const [{ data: quizzes }, { data: roster }] = await Promise.all([
      sb.from("class_quizzes").select("*").eq("teacher_id", t.id).order("created_at", { ascending: false }).limit(60),
      sb.from("school_roster").select("grade,section").eq("kind", "student").eq("stream", stream),
    ]);
    const list = (quizzes ?? []) as Quiz[];
    await settle(list.filter((q) => q.status === "live"));
    const { data: attempts } = list.length ? await sb.from("quiz_attempts").select("*").in("quiz_id", list.map((q) => q.id)) : { data: [] };
    const { data: people } = await sb.from("registered_students").select("student_code,full_name,grade,section,stream").eq("stream", stream).eq("face_verified", true);
    const { data: permissions } = list.length ? await sb.from("quiz_entry_permissions").select("quiz_id,student_code").in("quiz_id", list.map((q) => q.id)) : { data: [] };
    const { data: requests } = list.length ? await sb.from("quiz_requests").select("*").in("quiz_id", list.map((q) => q.id)).is("dismissed_at", null).order("created_at", { ascending: false }) : { data: [] };
    const who = new Map((people ?? []).map((p) => [p.student_code, p]));
    const sections = [...new Set((roster ?? []).filter((r) => r.section).map((r) => classLabel(r.grade, r.section)))].sort();
    return {
      stream, sections,
      students: (people ?? []).map((p) => ({ code: p.student_code, name: p.full_name, section: classLabel(p.grade, p.section) })).sort((a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name)),
      quizzes: list.map((q) => ({
        requests: (requests ?? []).filter((r) => r.quiz_id === q.id),
        selectedCount: q.selected_codes?.length ?? null,
        bonus: q.bonus_questions,
        questions: qs(q).map((x, i) => {
          const done = (attempts ?? []).filter((a) => a.quiz_id === q.id && a.status !== "in_progress");
          const right = done.filter((a) => (a.answers as Record<string, number>)[x.id] === x.answer).length;
          return { id: x.id, n: i + 1, text: x.text, marks: x.marks, options: x.options, answer: x.answer, right, attempted: done.length };
        }),
        id: q.id, title: q.title, subject: q.subject, sections: q.sections, minutes: Math.round(q.duration_sec / 60), count: qs(q).length,
        entryWindowSec: q.entry_window_sec,
        lateStudents: q.status === "live" && quizEntryState(q.created_at, q.entry_window_sec, Date.now()).locked
          ? (people ?? []).filter((p) => canTakeQuiz(p, q) && !(attempts ?? []).some((a) => a.quiz_id === q.id && a.student_code === p.student_code)).map((p) => ({ code: p.student_code, name: p.full_name, section: classLabel(p.grade, p.section), permitted: (permissions ?? []).some((x) => x.quiz_id === q.id && x.student_code === p.student_code) })) : [],
        marks: qs(q).reduce((s, x) => s + x.marks, 0), status: q.status, released: q.results_released, createdAt: q.created_at,
        attempts: (attempts ?? []).filter((a) => a.quiz_id === q.id).map((a) => {
          const p = who.get(a.student_code);
          return { code: a.student_code, name: p?.full_name ?? a.student_code, section: p ? classLabel(p.grade, p.section) : "", status: a.status, score: a.score, total: a.total, violations: a.violations, submittedAt: a.submitted_at, secondsLeft: a.status === "in_progress" ? remainingSeconds(a.deadline_at) : 0 };
        }).sort((a, b) => (b.total ? (b.score ?? 0) / b.total : -1) - (a.total ? (a.score ?? 0) / a.total : -1)),
      })),
    };
  });

export const teacherStartQuiz = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({
    passcode: pass, teacherId: tid, bankId: z.string().uuid(), title: z.string().trim().min(1).max(120),
    sections: z.array(z.string().regex(/^\d{1,2}[A-Z]{1,2}$/)).min(1).max(20), minutes: z.number().int().min(QUIZ_MIN_MINUTES).max(QUIZ_MAX_MINUTES),
    entryWindowSec: z.number().int().min(60).max(7200).nullable().optional(),
    selectedCodes: z.array(z.string().max(30)).min(1).max(300).optional(),
  }).parse(d))
  .handler(async ({ data }) => {
    const t = await teacher(data.passcode, data.teacherId);
    const sb = await admin();
    const { data: bank } = await sb.from("question_banks").select("*").eq("id", data.bankId).eq("teacher_id", t.id).neq("status", "archived").maybeSingle();
    if (!bank) throw new Error("Question bank not found.");
    const questions = bank.questions as Question[];
    if (!questions.length) throw new Error("This question bank has no questions yet.");
    if (questions.length > QUIZ_MAX_QUESTIONS) throw new Error(`A class quiz can have at most ${QUIZ_MAX_QUESTIONS} questions.`);
    const stream = teacherStream(t.stream, t.id);
    const { data: roster } = await sb.from("school_roster").select("grade,section").eq("kind", "student").eq("stream", stream);
    const allowed = new Set((roster ?? []).filter((r) => r.section).map((r) => classLabel(r.grade, r.section)));
    const sections = [...new Set(data.sections)];
    if (sections.some((s) => !allowed.has(s))) throw new Error("You can only give a quiz to sections of your own stream.");
    // The questions are copied, so later edits to the bank never change a quiz students already took.
    const entryWindow = data.entryWindowSec === undefined ? QUIZ_ENTRY_SECONDS : data.entryWindowSec;
    let selected: string[] | null = null;
    if (data.selectedCodes) {
      const codes = [...new Set(data.selectedCodes.map((c) => c.toUpperCase()))];
      const { data: picked } = await sb.from("registered_students").select("student_code,grade,section,stream").in("student_code", codes).eq("face_verified", true);
      const ok = (picked ?? []).filter((p) => p.stream === stream && sections.includes(classLabel(p.grade, p.section)));
      if (ok.length !== codes.length) throw new Error("Pick only verified students from the chosen sections.");
      selected = codes;
    }
    const { data: row, error } = await sb.from("class_quizzes").insert({ teacher_id: t.id, bank_id: bank.id, subject: bank.subject, title: data.title, stream, sections, duration_sec: data.minutes * 60, questions, given: bank.given, entry_window_sec: entryWindow, selected_codes: selected }).select("id").single();
    if (error || !row) throw new Error("Could not start the quiz.");
    return { id: row.id };
  });

export const teacherQuizAction = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid, quizId: z.string().uuid(), action: z.enum(["close", "reopen", "release", "hide", "delete"]) }).parse(d))
  .handler(async ({ data }) => {
    const t = await teacher(data.passcode, data.teacherId);
    const sb = await admin();
    const { data: q } = await sb.from("class_quizzes").select("*").eq("id", data.quizId).eq("teacher_id", t.id).maybeSingle();
    if (!q) throw new Error("Quiz not found.");
    if (data.action === "delete") {
      // Help/report requests do not cascade, so remove them first; attempts and permissions cascade with the quiz.
      const r1 = await sb.from("quiz_requests").delete().eq("quiz_id", q.id);
      const r2 = r1.error ? r1 : await sb.from("class_quizzes").delete().eq("id", q.id).eq("teacher_id", q.teacher_id);
      if (r2.error) throw new Error("Could not delete the test.");
      return { ok: true };
    }
    const patch = data.action === "close" ? { status: "closed", closed_at: now() }
      : data.action === "reopen" ? { status: "live", closed_at: null }
      : { results_released: data.action === "release" };
    const { error } = await sb.from("class_quizzes").update(patch).eq("id", q.id);
    if (error) throw new Error("Could not update the quiz.");
    if (data.action === "close") await settle([{ ...(q as Quiz), status: "closed" }]);
    return { ok: true };
  });

/** Lets a blocked student back in with the time they still had when blocked. */
export const teacherQuizReadmit = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid, quizId: z.string().uuid(), studentCode: z.string().max(30) }).parse(d))
  .handler(async ({ data }) => {
    const t = await teacher(data.passcode, data.teacherId);
    const sb = await admin();
    const { data: q } = await sb.from("class_quizzes").select("id,status,duration_sec").eq("id", data.quizId).eq("teacher_id", t.id).maybeSingle();
    if (!q) throw new Error("Quiz not found.");
    if (q.status !== "live") throw new Error("Open the quiz again before re-admitting a student.");
    const { data: a } = await sb.from("quiz_attempts").select("*").eq("quiz_id", q.id).eq("student_code", data.studentCode).eq("status", "blocked").maybeSingle();
    if (!a) throw new Error("This student is not blocked.");
    const deadline = readmitDeadline(a.deadline_at, a.blocked_at, Date.now(), q.duration_sec);
    const { error } = await sb.from("quiz_attempts").update({ status: "in_progress", violations: 0, score: null, total: null, submitted_at: null, blocked_at: null, deadline_at: deadline, last_seen_at: now() }).eq("id", a.id).eq("status", "blocked");
    if (error) throw new Error("Could not re-admit the student.");
    return { ok: true };
  });

/** Permit a late student only for this teacher's live test and chosen classes. */
export const teacherQuizPermit = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid, quizId: z.string().uuid(), studentCode: z.string().max(30) }).parse(d))
  .handler(async ({ data }) => {
    const t = await teacher(data.passcode, data.teacherId);
    const sb = await admin();
    const { data: q } = await sb.from("class_quizzes").select("*").eq("id", data.quizId).eq("teacher_id", t.id).maybeSingle();
    if (!q || q.status !== "live") throw new Error("Open your test before permitting entry.");
    const { data: p } = await sb.from("registered_students").select("grade,section,stream").eq("student_code", data.studentCode).eq("face_verified", true).maybeSingle();
    if (!p || !canTakeQuiz(p, q)) throw new Error("This student is not in the test's selected classes.");
    const { error } = await sb.from("quiz_entry_permissions").upsert({ quiz_id: q.id, student_code: data.studentCode });
    if (error) throw new Error("Could not permit entry.");
    return { ok: true };
  });

/** Permit all unstarted students in this teacher's live test at once. */
export const teacherQuizPermitAll = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid, quizId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const t = await teacher(data.passcode, data.teacherId);
    const sb = await admin();
    const { data: q } = await sb.from("class_quizzes").select("*").eq("id", data.quizId).eq("teacher_id", t.id).maybeSingle();
    if (!q || q.status !== "live") throw new Error("Open your test before permitting entry.");
    const quiz = q as Quiz;
    const [{ data: people }, { data: attempts }] = await Promise.all([
      sb.from("registered_students").select("student_code,grade,section,stream").eq("stream", quiz.stream).eq("face_verified", true),
      sb.from("quiz_attempts").select("student_code").eq("quiz_id", quiz.id),
    ]);
    const started = new Set((attempts ?? []).map((a) => a.student_code));
    const rows = (people ?? []).filter((p) => canTakeQuiz(p, quiz) && !started.has(p.student_code)).map((p) => ({ quiz_id: quiz.id, student_code: p.student_code }));
    if (rows.length) {
      const { error } = await sb.from("quiz_entry_permissions").upsert(rows);
      if (error) throw new Error("Could not permit all late students.");
    }
    return { ok: true, count: rows.length };
  });

async function ownQuiz(passcode: string, teacherId: string, quizId: string) {
  const t = await teacher(passcode, teacherId);
  const sb = await admin();
  const { data: q } = await sb.from("class_quizzes").select("*").eq("id", quizId).eq("teacher_id", t.id).maybeSingle();
  if (!q) throw new Error("Quiz not found.");
  return { sb, q: q as Quiz };
}

/** +5 / +10 minutes for every writing student, or for one student with device or network trouble. */
export const teacherQuizExtend = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid, quizId: z.string().uuid(), studentCode: z.string().max(30).nullable(), minutes: z.number().int().refine((m) => (QUIZ_EXTEND_MINUTES as readonly number[]).includes(m), "Choose 5 or 10 minutes") }).parse(d))
  .handler(async ({ data }) => {
    const { sb, q } = await ownQuiz(data.passcode, data.teacherId, data.quizId);
    if (q.status !== "live") throw new Error("Open the quiz again before adding time.");
    // p_code NULL extends every writing student (the generated type omits the nullable case).
    const args = { p_quiz: q.id, p_minutes: data.minutes, p_code: data.studentCode } as { p_quiz: string; p_minutes: number; p_code: string };
    const { data: n, error } = await sb.rpc("quiz_extend_time", args);
    if (error) throw new Error("Could not add time.");
    if (!n) throw new Error(data.studentCode ? "This student is not writing right now." : "No student is writing right now.");
    return { ok: true, count: n };
  });

/** Clears one student's attempt so they can sit the test again; other students are untouched. */
export const teacherQuizRetake = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid, quizId: z.string().uuid(), studentCode: z.string().max(30) }).parse(d))
  .handler(async ({ data }) => {
    const { sb, q } = await ownQuiz(data.passcode, data.teacherId, data.quizId);
    if (q.status !== "live") throw new Error("Open the quiz again before allowing a retake.");
    const { data: removed, error } = await sb.from("quiz_attempts").delete().eq("quiz_id", q.id).eq("student_code", data.studentCode).select("id");
    if (error || !removed?.length) throw new Error("This student has no attempt to reset.");
    // A retake must not be stopped by the late-entry cutoff.
    await sb.from("quiz_entry_permissions").upsert({ quiz_id: q.id, student_code: data.studentCode });
    return { ok: true };
  });

/** Full credit on one question (typo, wrong key, unclear figure) for everyone who sat the test; marks are recalculated. */
export const teacherQuizAward = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid, quizId: z.string().uuid(), questionId: z.string().max(60), undo: z.boolean().optional() }).parse(d))
  .handler(async ({ data }) => {
    const { sb, q } = await ownQuiz(data.passcode, data.teacherId, data.quizId);
    if (!qs(q).some((x) => x.id === data.questionId)) throw new Error("Question not found.");
    const bonus = data.undo ? q.bonus_questions.filter((id) => id !== data.questionId) : [...new Set([...q.bonus_questions, data.questionId])];
    const { error } = await sb.from("class_quizzes").update({ bonus_questions: bonus }).eq("id", q.id);
    if (error) throw new Error("Could not award the marks.");
    const { data: done } = await sb.from("quiz_attempts").select("id,answers").eq("quiz_id", q.id).neq("status", "in_progress");
    for (const a of done ?? []) {
      const { score, total } = quizScore(qs(q), a.answers as Record<string, number>, bonus);
      await sb.from("quiz_attempts").update({ score, total }).eq("id", a.id);
    }
    return { ok: true, updated: done?.length ?? 0 };
  });

/* ---------------- Student ---------------- */
async function quizFor(st: { grade: string; section: string; stream: string }, quizId: string) {
  const sb = await admin();
  const { data } = await sb.from("class_quizzes").select("*").eq("id", quizId).maybeSingle();
  const q = data as Quiz | null;
  if (!q || !canTakeQuiz(st, q)) throw new Error("This quiz is not for your class.");
  return q;
}

export const studentQuizList = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => who.parse(d))
  .handler(async ({ data }) => {
    const st = await student(data);
    const sb = await admin();
    const { data: rows } = await sb.from("class_quizzes").select("*").eq("stream", st.stream).contains("sections", [classLabel(st.grade, st.section)]).order("created_at", { ascending: false }).limit(40);
    const list = (rows ?? []) as Quiz[];
    await settle(list.filter((q) => q.status === "live"));
    const { data: mine } = list.length ? await sb.from("quiz_attempts").select("quiz_id,status,score,total").eq("student_code", st.student_code).in("quiz_id", list.map((q) => q.id)) : { data: [] };
    const { data: permissions } = list.length ? await sb.from("quiz_entry_permissions").select("quiz_id").eq("student_code", st.student_code).in("quiz_id", list.map((q) => q.id)) : { data: [] };
    const att = new Map((mine ?? []).map((a) => [a.quiz_id, a]));
    return list.filter((q) => canTakeQuiz(st, q) && (q.status === "live" || att.has(q.id))).map((q) => {
      const a = att.get(q.id);
      return { entry: quizEntryState(q.created_at, q.entry_window_sec, Date.now(), (permissions ?? []).some((p) => p.quiz_id === q.id), !!a), entryDeadline: q.entry_window_sec === null ? null : Date.parse(q.created_at) + q.entry_window_sec * 1000, id: q.id, title: q.title, subject: q.subject, minutes: Math.round(q.duration_sec / 60), count: qs(q).length, live: q.status === "live", status: a?.status ?? null, released: q.results_released, score: q.results_released ? a?.score ?? null : null, total: q.results_released ? a?.total ?? null : null };
    });
  });

async function paperOf(q: Quiz, code: string) {
  const ordered = shuffle(groupByPassage(qs(q)), code + q.id).flat();
  const links = await figureLinks(ordered.map((x) => x.figure), q.teacher_id);
  return ordered.map((x) => ({
    id: x.id, text: x.text, marks: x.marks, passage: x.passage ?? null, figureUrl: x.figure ? links[x.figure] ?? null : null,
    choices: shuffle([0, 1, 2, 3], code + x.id + q.id).map((orig) => ({ value: orig, label: x.options[orig] })),
  }));
}

export const studentQuizOpen = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => who.extend({ quizId: z.string().uuid(), room: z.string().max(4).optional() }).parse(d))
  .handler(async ({ data }) => {
    const st = await student(data);
    requireExamDevice(st);
    const q = await quizFor(st, data.quizId);
    const sb = await admin();
    await settle([q]);
    let { data: a } = await sb.from("quiz_attempts").select("*").eq("quiz_id", q.id).eq("student_code", st.student_code).maybeSingle();
    if (!a) {
      if (q.status !== "live") throw new Error("This quiz is closed.");
      await validateRoomEntry(st, data.room, false);
      const ins = await sb.from("quiz_attempts").insert({ quiz_id: q.id, student_code: st.student_code, deadline_at: new Date(Date.now() + q.duration_sec * 1000).toISOString(), last_seen_at: now() }).select("*").single();
      if (ins.error) {
        const again = await sb.from("quiz_attempts").select("*").eq("quiz_id", q.id).eq("student_code", st.student_code).single();
        if (!again.data) throw new Error(ins.error.message.includes("Late entry") ? "Late entry locked. Ask your teacher to permit entry." : "Could not start the quiz.");
        a = again.data;
      } else a = ins.data;
    }
    const { data: cfg } = await sb.from("exam_settings").select("expected_concurrency,traffic_paused").eq("id", 1).maybeSingle();
    return { offlineReceipt: await issueOfflineReceipt("quiz", a, st.student_code, data.token), trafficPaused: !!cfg?.traffic_paused, sync: syncPlan(cfg?.expected_concurrency ?? null), attemptId: a.id, currentQuestion: a.current_question, pauseReason: null as string | null, paused: false, attemptStatus: a.status, answers: a.answers as Record<string, number>, violations: a.violations, secondsLeft: a.status === "in_progress" ? remainingSeconds(a.deadline_at) : 0, examLive: q.status === "live", title: q.title, subject: q.subject, given: q.given, practice: false, paper: await paperOf(q, st.student_code) };
  });

export const studentQuizSync = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => who.extend({
    quizId: z.string().uuid(), answers: z.record(z.string().max(60), z.number().int().min(0).max(3)),
    localViolations: z.number().int().min(0).max(100).optional(), violation: z.enum(["fullscreen", "focus"]).optional(), submit: z.boolean().optional(), connectionLost: z.boolean().optional(), current: z.number().int().min(0).max(1000).optional(),
  }).parse(d))
  .handler(async ({ data }) => {
    const st = await student(data);
    requireExamDevice(st);
    const q = await quizFor(st, data.quizId);
    const sb = await admin();
    const { data: a } = await sb.from("quiz_attempts").select("*").eq("quiz_id", q.id).eq("student_code", st.student_code).maybeSingle();
    if (!a) throw new Error("Quiz not started.");
    const { data: gate } = await sb.from("exam_settings").select("traffic_paused").eq("id", 1).maybeSingle();
    const base = { pauseReason: null as string | null, paused: false, examLive: q.status === "live", trafficPaused: !!gate?.traffic_paused };
    const left = remainingSeconds(a.deadline_at);
    if (a.status !== "in_progress") return { ...base, status: a.status, violations: a.violations, secondsLeft: 0, timeUp: false };
    const mergedAnswers = mergeAnswers(a.answers as Record<string, number>, data.answers);
    const violations = Math.max(a.violations + (data.violation ? 1 : 0), data.localViolations ?? 0);
    const { score, total } = quizScore(qs(q), mergedAnswers, q.bonus_questions);
    if (quizShouldBlock(violations)) {
      await sb.from("quiz_attempts").update({ status: "blocked", answers: mergedAnswers, violations, score, total, submitted_at: now(), blocked_at: now() }).eq("id", a.id).eq("status", "in_progress");
      return { ...base, status: "blocked", violations, secondsLeft: left, timeUp: false };
    }
    const timeUp = left <= 0 || q.status !== "live";
    if (data.submit || timeUp) {
      await sb.from("quiz_attempts").update({ status: "submitted", answers: mergedAnswers, violations, score, total, submitted_at: now() }).eq("id", a.id).eq("status", "in_progress");
      return { ...base, status: "submitted", violations, secondsLeft: left, timeUp: timeUp && !data.submit };
    }
    await sb.from("quiz_attempts").update({ answers: mergedAnswers, violations, last_seen_at: now(), ...(data.current !== undefined ? { current_question: data.current } : {}) }).eq("id", a.id).eq("status", "in_progress");
    return { ...base, status: "in_progress", violations, secondsLeft: left, timeUp: false };
  });

/** After the teacher releases results: the student's score with every right answer. */
export const studentQuizReview = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => who.extend({ quizId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const st = await student(data);
    const q = await quizFor(st, data.quizId);
    if (!q.results_released) throw new Error("Your teacher has not released the results yet.");
    const sb = await admin();
    const { data: a } = await sb.from("quiz_attempts").select("*").eq("quiz_id", q.id).eq("student_code", st.student_code).maybeSingle();
    if (!a || a.status === "in_progress") throw new Error("You have no finished attempt for this quiz.");
    const paper = await paperOf(q, st.student_code);
    const correct = Object.fromEntries(qs(q).map((x) => [x.id, x.answer]));
    const notes = Object.fromEntries(qs(q).filter((x) => x.unit || x.explanation).map((x) => [x.id, { unit: x.unit ?? "", explanation: x.explanation ?? "" }]));
    return { title: q.title, subject: q.subject, notes, studentName: st.full_name, studentCode: st.student_code, section: `${st.grade}${st.section}`, score: a.score ?? 0, total: a.total ?? 0, blocked: a.status === "blocked", answers: a.answers as Record<string, number>, correct, paper };
  });


export const studentQuizRequest = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => who.extend({ quizId: z.string().uuid(), kind: z.enum(["help", "flag"]), questionId: z.string().max(60), note: z.string().max(300).optional() }).parse(d))
  .handler(async ({ data }) => {
    const st = await student(data);
    const q = await quizFor(st, data.quizId);
    const sb = await admin();
    const { data: a } = await sb.from("quiz_attempts").select("status,deadline_at").eq("quiz_id", q.id).eq("student_code", st.student_code).maybeSingle();
    if (!a || a.status !== "in_progress" || q.status !== "live" || remainingSeconds(a.deadline_at) <= 0) throw new Error("Requests can only be sent during your test.");
    const question = qs(q).find((x) => x.id === data.questionId);
    if (!question) throw new Error("Question not found.");
    const { data: recent } = await sb.from("quiz_requests").select("id").eq("quiz_id", q.id).eq("student_code", st.student_code).eq("kind", data.kind).gte("created_at", new Date(Date.now() - HELP_COOLDOWN_SEC * 1000).toISOString()).limit(1);
    if (recent?.length) return { ok: true };
    const { error } = await sb.from("quiz_requests").insert({ quiz_id: q.id, student_code: st.student_code, kind: data.kind, question_id: question.id, message: `${st.full_name} · ${st.student_code} · ${st.grade}${st.section} · ${data.kind === "help" ? "Help requested" : "Question reported"}: ${question.text.slice(0, 100)}${data.note ? ` — ${data.note}` : ""}` });
    if (error) throw new Error("Could not send your request.");
    return { ok: true };
  });

export const teacherDismissQuizRequest = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid, quizId: z.string().uuid(), requestId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { sb, q } = await ownQuiz(data.passcode, data.teacherId, data.quizId);
    const { error } = await sb.from("quiz_requests").update({ dismissed_at: now() }).eq("id", data.requestId).eq("quiz_id", q.id);
    if (error) throw new Error("Could not remove this request.");
    return { ok: true };
  });
