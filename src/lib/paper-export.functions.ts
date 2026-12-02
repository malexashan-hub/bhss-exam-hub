import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { dir, teacher, figureLinks, type Question } from "@/lib/exam.functions";

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** A clean printable copy of one question bank (no answers) for the Director or the teacher who owns it. */
export const staffPaperPdf = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({
    role: z.enum(["director", "teacher"]), passcode: z.string().min(1).max(200),
    teacherId: z.string().max(100).optional(), bankId: z.string().uuid(),
  }).parse(d))
  .handler(async ({ data }) => {
    const owner = data.role === "director" ? (await dir(data.passcode), null) : (await teacher(data.passcode, data.teacherId ?? "")).id;
    const sb = await admin();
    const { data: bank } = await sb.from("question_banks").select("id,title,subject,target_stream,teacher_id,questions,given").eq("id", data.bankId).maybeSingle();
    if (!bank || (owner !== null && bank.teacher_id !== owner)) throw new Error("Paper not found.");
    const questions = bank.questions as Question[];
    const links = await figureLinks(questions.map((q) => q.figure), bank.teacher_id);
    return {
      title: bank.title, subject: bank.subject, stream: bank.target_stream ?? "", given: bank.given ?? null,
      questions: questions.map((q) => ({ id: q.id, text: q.text, marks: q.marks, passage: q.passage ?? null, options: q.options, figureUrl: q.figure ? links[q.figure] ?? null : null })),
    };
  });
