import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { studentDeliverSeal } from "@/lib/offline-exam.functions";
import { acknowledgeSeal, SEAL_CHANGED, sealedExams, type SealedExam } from "@/lib/offline-exam";

export function useOfflineSubmissions(studentId: string | undefined) {
  const deliver = useServerFn(studentDeliverSeal);
  const [pending, setPending] = useState<SealedExam[]>([]);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const retry = useRef<() => void>(() => {});
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => { if (live) setPending(sealedExams().filter((x) => x.studentId === studentId)); };
    const flush = async () => {
      refresh();
      if (busy.current || !navigator.onLine || !studentId) return;
      busy.current = true;
      try {
        for (const record of sealedExams().filter((x) => x.studentId === studentId)) {
          const result = await deliver({ data: { id: record.studentId, name: record.name, token: record.token, receipt: record.receipt, answers: record.answers, sealedAt: record.sealedAt, reason: record.reason, violations: record.violations } });
          if (result.status !== "submitted" && result.status !== "blocked") throw new Error("Completion not acknowledged.");
          localStorage.removeItem(`bh-exam-backup-${record.attemptId}`);
          acknowledgeSeal(record.receipt);
          window.dispatchEvent(new CustomEvent("bh-seal-delivered", { detail: { attemptId: record.attemptId, status: result.status } }));
          if (live) setError("");
        }
      } catch (e) {
        if (live) setError(e instanceof Error && /sign in|staff review/i.test(e.message) ? e.message : "Waiting for connection. Your sealed answers are saved on this device.");
      } finally { busy.current = false; refresh(); }
    };
    const wake = () => {
      refresh();
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void flush(); }, 300 + Math.random() * 3700);
    };
    retry.current = () => { void flush(); };
    refresh(); wake();
    const interval = setInterval(wake, 30000);
    window.addEventListener("online", wake); window.addEventListener(SEAL_CHANGED, wake);
    return () => { live = false; clearInterval(interval); if (timer) clearTimeout(timer); window.removeEventListener("online", wake); window.removeEventListener(SEAL_CHANGED, wake); };
  }, [studentId]);
  return { pending, error, retry: () => retry.current() };
}