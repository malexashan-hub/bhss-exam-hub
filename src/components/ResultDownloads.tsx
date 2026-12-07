import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Download, FileText } from "lucide-react";
import { Btn } from "@/components/Shell";
import { MathText } from "@/components/MathText";
import { studentReview } from "@/lib/exam.functions";
import { downloadPaperPdf } from "@/lib/paper-pdf";
import type { PublicStudent } from "@/lib/students.functions";

type Paper = Awaited<ReturnType<typeof studentReview>>["papers"][number];
type Job = { kind: "card" } | { kind: "review"; papers: Paper[]; name: string };
const L = "ABCD";

/** Download buttons under the scorecard: the official result slip, and marked papers per subject or all at once. */
export function ResultDownloads({ student, pin, round, subjects, scores, total, max }: { student: PublicStudent; pin: string; round: number; subjects: string[]; scores: Record<string, number>; total: number; max: number }) {
  const review = useServerFn(studentReview);
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(""); const [err, setErr] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!job || !ref.current) return;
    const file = job.kind === "card" ? `Scorecard-${student.id}-Round${round}.pdf` : `${job.name}-${student.id}-Round${round}.pdf`;
    downloadPaperPdf(ref.current, file).catch(() => setErr("Could not create the PDF. Try again.")).finally(() => { setJob(null); setBusy(""); });
  }, [job]);

  const getReview = async (subject?: string) => {
    if (busy) return; setErr(""); setBusy(subject ?? "all");
    try {
      const r = await review({ data: { name: student.name, id: student.id, token: student.sessionToken ?? "", round, pin } });
      const papers = subject ? r.papers.filter((p) => p.subject === subject) : r.papers;
      if (!papers.length) { setErr("No marked paper is available for this yet."); setBusy(""); return; }
      setJob({ kind: "review", papers, name: subject ? subject.replace(/\s+/g, "-") : "All-papers" });
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load your paper."); setBusy(""); }
  };

  return (
    <div className="mt-5 border-t border-border pt-4">
      <div className="flex flex-wrap gap-2">
        <Btn disabled={!!busy} onClick={() => { setErr(""); setBusy("card"); setJob({ kind: "card" }); }}><Download className="h-4 w-4" />{busy === "card" ? "Preparing…" : "Download scorecard"}</Btn>
        {subjects.length > 1 && <Btn variant="ghost" disabled={!!busy} onClick={() => getReview()}><FileText className="h-4 w-4" />{busy === "all" ? "Preparing…" : "Download all papers"}</Btn>}
      </div>
      {!!subjects.length && <div className="mt-3 flex flex-wrap gap-2">
        {subjects.map((s) => <Btn key={s} variant="ghost" className="py-1 text-sm" disabled={!!busy} onClick={() => getReview(s)}><FileText className="h-4 w-4" />{busy === s ? "Preparing…" : `${s} paper`}</Btn>)}
      </div>}
      {err && <p role="alert" className="mt-2 text-sm text-destructive">{err}</p>}

      {job && <div aria-hidden="true" style={{ position: "fixed", left: -10000, top: 0, width: 760 }}>
        <div ref={ref} style={{ background: "#fff", color: "#111", fontFamily: "Arial, sans-serif" }}>
          <div data-pdf-block style={{ padding: 16, borderBottom: "3px solid #1e3a8a", display: "flex", gap: 14, alignItems: "center" }}>
            <img src="/school-logo.jpg" alt="" style={{ width: 56, height: 56, objectFit: "contain" }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 18, fontWeight: 700 }}>Burka Harbu Secondary School</div>
              <div style={{ fontSize: 13, color: "#444" }}>{job.kind === "card" ? `Official Scorecard · Round ${round}` : `Marked Exam Paper · Round ${round}`}</div>
            </div>
            {job.kind === "card" && student.photoUrl && <img src={student.photoUrl} alt="" crossOrigin="anonymous" style={{ width: 70, height: 70, objectFit: "cover", borderRadius: 8 }} />}
          </div>
          <div data-pdf-block style={{ padding: "12px 16px", fontSize: 13 }}>
            <b>{student.name}</b> · {student.id} · Grade {student.grade}{student.section} · {student.stream}
          </div>
          {job.kind === "card" ? <div data-pdf-block style={{ padding: "0 16px 16px" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead><tr style={{ background: "#1e3a8a", color: "#fff" }}><th style={{ textAlign: "left", padding: 8 }}>Subject</th><th style={{ textAlign: "right", padding: 8 }}>Mark</th><th style={{ textAlign: "right", padding: 8 }}>Status</th></tr></thead>
              <tbody>{subjects.map((s, i) => { const v = scores[s] ?? 0; return <tr key={s} style={{ background: i % 2 ? "#f3f4f6" : "#fff" }}><td style={{ padding: 8 }}>{s}</td><td style={{ padding: 8, textAlign: "right", fontFamily: "monospace" }}>{v}/100</td><td style={{ padding: 8, textAlign: "right", color: v >= 50 ? "#15803d" : "#b91c1c" }}>{v >= 50 ? "Pass" : "Below 50"}</td></tr>; })}</tbody>
              <tfoot><tr style={{ borderTop: "2px solid #111", fontWeight: 700 }}><td style={{ padding: 8 }}>Total</td><td style={{ padding: 8, textAlign: "right" }}>{total}/{max}</td><td style={{ padding: 8, textAlign: "right" }}>{max ? ((total / max) * 100).toFixed(1) : "0.0"}%</td></tr></tfoot>
            </table>
            <p style={{ marginTop: 12, fontSize: 11, color: "#666" }}>Downloaded {new Date().toLocaleString()}</p>
          </div> : job.papers.map((p) => {
            const right = p.questions.filter((q) => q.mine === q.answer).length;
            return [
              <div key={p.subject + "h"} data-pdf-block style={{ padding: "12px 16px", background: "#eef2ff", fontSize: 15, fontWeight: 700 }}>{p.subject} · {right}/{p.questions.length} correct</div>,
              ...p.questions.map((q, i) => {
                const ok = q.mine === q.answer;
                return <div key={p.subject + q.id} data-pdf-block style={{ padding: "10px 16px", borderLeft: `4px solid ${ok ? "#16a34a" : "#dc2626"}`, margin: "6px 0", fontSize: 13 }}>
                  {q.passage && <div style={{ fontSize: 12, color: "#444", marginBottom: 6 }}><MathText text={q.passage} /></div>}
                  <div style={{ display: "flex", gap: 6 }}><b>{i + 1}.</b><div style={{ flex: 1 }}><MathText text={q.text} /></div><span style={{ color: ok ? "#16a34a" : "#dc2626", fontWeight: 700 }}>{ok ? "✓ Correct" : q.mine === null ? "Not answered" : "✗ Wrong"}</span></div>
                  <div style={{ marginTop: 6 }}>{q.options.map((o, j) => <div key={j} style={{ padding: "3px 8px", borderRadius: 4, background: j === q.answer ? "#dcfce7" : j === q.mine ? "#fee2e2" : "transparent" }}><b>{L[j]}.</b> <MathText text={o} />{j === q.answer ? "  ✓ correct answer" : j === q.mine ? "  ✗ your answer" : ""}</div>)}</div>
                  {q.explanation && <div style={{ marginTop: 6, fontSize: 12, color: "#333" }}><b>Explanation:</b> <MathText text={q.explanation} /></div>}
                </div>;
              }),
            ];
          })}
        </div>
      </div>}
    </div>
  );
}
