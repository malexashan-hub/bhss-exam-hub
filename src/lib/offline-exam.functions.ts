import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { student, requireExamDevice } from "@/lib/exam.functions";

export const studentDeliverSeal = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({
    id: z.string().min(3).max(30), name: z.string().min(1).max(100), token: z.string().uuid(),
    receipt: z.string().uuid(), answers: z.record(z.string().max(60), z.number().int().min(0).max(3)),
    sealedAt: z.string().datetime(), reason: z.enum(["submitted", "timeup", "blocked"]), violations: z.number().int().min(0).max(100),
  }).parse(d))
  .handler(async ({ data }) => {
    const st = await student(data);
    requireExamDevice(st);
    const { supabaseAdmin: sb } = await import("@/integrations/supabase/client.server");
    const { data: status, error } = await sb.rpc("deliver_offline_exam", { p_receipt: data.receipt, p_code: st.student_code, p_token: data.token, p_answers: data.answers, p_sealed: data.sealedAt, p_reason: data.reason, p_violations: data.violations });
    if (error) throw new Error(/sign in/i.test(error.message) ? "Please sign in again on your authorized device." : "Staff review required. Your sealed answers remain saved on this device.");
    return { status };
  });