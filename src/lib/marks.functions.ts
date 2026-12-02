import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { teacherStream } from "@/lib/admin-rules";
import { classLabel, quizScore } from "@/lib/quiz-rules";
import { teacher, type Question } from "@/lib/exam.functions";

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
const pass = z.string().min(1).max(200);
const tid = z.string().max(30);

export type MarksColumn = { key: string; kind: "exam" | "quiz" | "manual"; label: string; title: string; max: number; createdAt: string; testId?: string; round?: number };

/** One table of the teacher's own students: Director exam papers of their subject, their class quizzes and hand-recorded tests. */
export const teacherMarksTable = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid }).parse(d))
  .handler(async ({ data }) => {
    const t = await teacher(data.passcode, data.teacherId);
    const stream = teacherStream(t.stream, t.id);
    const sb = await admin();
    const subjects = t.subjects.length ? t.subjects : ["-"];
    const [{ data: people }, { data: quizzes }, { data: manual }, { data: banks }, { data: hidden }] = await Promise.all([
      sb.from("registered_students").select("student_code,full_name,grade,section").eq("stream", stream).eq("face_verified", true),
      sb.from("class_quizzes").select("id,title,questions,bonus_questions,created_at").eq("teacher_id", t.id).order("created_at"),
      sb.from("teacher_tests").select("*").eq("teacher_id", t.id).order("created_at"),
      sb.from("question_banks").select("id,title,questions").in("subject", subjects).eq("target_stream", stream),
      sb.from("exam_rounds").select("round").not("archived_at", "is", null),
    ]);
    const students = (people ?? []).map((p) => ({ code: p.student_code, name: p.full_name, section: classLabel(p.grade, p.section) })).sort((a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name));
    const codes = new Set(students.map((s) => s.code));
    const columns: MarksColumn[] = [];
    const marks: Record<string, Record<string, number>> = {};

    const archived = new Set((hidden ?? []).map((r) => r.round));
    const bankIds = (banks ?? []).map((b) => b.id);
    if (bankIds.length) {
      const { data: atts } = await sb.from("exam_attempts").select("round,bank_id,student_code,score,total,submitted_at").in("bank_id", bankIds).neq("status", "in_progress").is("results_reset_at", null).limit(5000);
      const byBank = new Map((banks ?? []).map((b) => [b.id, b]));
      for (const a of atts ?? []) {
        if (archived.has(a.round) || !codes.has(a.student_code)) continue;
        const b = byBank.get(a.bank_id); if (!b) continue;
        const key = `exam:${a.bank_id}:${a.round}`;
        if (!marks[key]) {
          marks[key] = {};
          columns.push({ key, kind: "exam", round: a.round, label: `Exam R${a.round}`, title: b.title, max: (b.questions as Question[]).reduce((s, q) => s + q.marks, 0), createdAt: a.submitted_at ?? "" });
        }
        marks[key]![a.student_code] = a.score ?? 0;
      }
    }
    const tests: MarksColumn[] = [];
    const quizIds = (quizzes ?? []).map((q) => q.id);
    const { data: qa } = quizIds.length ? await sb.from("quiz_attempts").select("quiz_id,student_code,answers,status").in("quiz_id", quizIds).neq("status", "in_progress") : { data: [] };
    for (const q of quizzes ?? []) {
      const key = `quiz:${q.id}`; const qs = q.questions as Question[];
      tests.push({ key, kind: "quiz", label: "", title: q.title, max: qs.reduce((s, x) => s + x.marks, 0), createdAt: q.created_at, testId: q.id });
      marks[key] = {};
      for (const a of (qa ?? []).filter((x) => x.quiz_id === q.id && codes.has(x.student_code))) marks[key]![a.student_code] = quizScore(qs, a.answers as Record<string, number>, q.bonus_questions).score;
    }
    const manualIds = (manual ?? []).map((m) => m.id);
    const { data: mm } = manualIds.length ? await sb.from("teacher_test_marks").select("test_id,student_code,mark").in("test_id", manualIds) : { data: [] };
    for (const m of manual ?? []) {
      const key = `manual:${m.id}`;
      tests.push({ key, kind: "manual", label: "", title: m.title, max: m.max_marks, createdAt: m.created_at, testId: m.id });
      marks[key] = {};
      for (const x of (mm ?? []).filter((r) => r.test_id === m.id && codes.has(r.student_code))) marks[key]![x.student_code] = Number(x.mark);
    }
    // Continuous assessment columns are numbered Test 1, Test 2 … in the order they were given.
    tests.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).forEach((c, i) => { c.label = `Test ${i + 1}`; });
    columns.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { stream, subjects: t.subjects, students, columns: [...columns, ...tests], marks };
  });

export const teacherAddTest = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid, title: z.string().trim().min(1).max(80), maxMarks: z.number().int().min(1).max(1000) }).parse(d))
  .handler(async ({ data }) => {
    const t = await teacher(data.passcode, data.teacherId);
    const sb = await admin();
    const { data: row, error } = await sb.from("teacher_tests").insert({ teacher_id: t.id, subject: t.subjects[0] ?? "", stream: teacherStream(t.stream, t.id), title: data.title, max_marks: data.maxMarks }).select("id").single();
    if (error || !row) throw new Error("Could not add the test.");
    return { id: row.id };
  });

/** Records (or clears, with null) one student's mark on the teacher's own hand-recorded test. */
export const teacherSetTestMark = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid, testId: z.string().uuid(), studentCode: z.string().max(30), mark: z.number().min(0).max(1000).nullable() }).parse(d))
  .handler(async ({ data }) => {
    const t = await teacher(data.passcode, data.teacherId);
    const sb = await admin();
    const { data: test } = await sb.from("teacher_tests").select("id,max_marks,stream").eq("id", data.testId).eq("teacher_id", t.id).maybeSingle();
    if (!test) throw new Error("Test not found.");
    if (data.mark !== null && data.mark > test.max_marks) throw new Error(`The mark cannot be more than ${test.max_marks}.`);
    const { data: st } = await sb.from("registered_students").select("student_code").eq("student_code", data.studentCode).eq("stream", test.stream).maybeSingle();
    if (!st) throw new Error("This student is not in your stream.");
    const { error } = data.mark === null
      ? await sb.from("teacher_test_marks").delete().eq("test_id", test.id).eq("student_code", st.student_code)
      : await sb.from("teacher_test_marks").upsert({ test_id: test.id, student_code: st.student_code, mark: data.mark, updated_at: new Date().toISOString() });
    if (error) throw new Error("Could not save the mark.");
    return { ok: true };
  });

export const teacherDeleteTest = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ passcode: pass, teacherId: tid, testId: z.string().uuid(), kind: z.enum(["manual", "quiz"]).default("manual") }).parse(d))
  .handler(async ({ data }) => {
    const t = await teacher(data.passcode, data.teacherId);
    const sb = await admin();
    if (data.kind === "quiz") {
      const { data: q } = await sb.from("class_quizzes").select("id").eq("id", data.testId).eq("teacher_id", t.id).maybeSingle();
      if (!q) throw new Error("Test not found.");
      // Requests do not cascade; attempts and entry permissions cascade with the quiz.
      const r1 = await sb.from("quiz_requests").delete().eq("quiz_id", q.id);
      const r2 = r1.error ? r1 : await sb.from("class_quizzes").delete().eq("id", q.id).eq("teacher_id", t.id);
      if (r2.error) throw new Error("Could not delete the test.");
      return { ok: true };
    }
    const { data: gone, error } = await sb.from("teacher_tests").delete().eq("id", data.testId).eq("teacher_id", t.id).select("id");
    if (error || !gone?.length) throw new Error("Could not delete the test.");
    return { ok: true };
  });
