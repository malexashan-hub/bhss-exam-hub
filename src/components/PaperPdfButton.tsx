import { useRef, useState, type RefObject } from "react";
import { useServerFn } from "@tanstack/react-start";
import { FileDown, Loader2 } from "lucide-react";
import { Btn } from "@/components/Shell";
import { MathText, GivenSheet } from "@/components/MathText";
import { downloadPaperPdf } from "@/lib/paper-pdf";
import { staffPaperPdf } from "@/lib/paper-export.functions";

type PaperData = Awaited<ReturnType<typeof staffPaperPdf>>;

/** Downloads a clean printable PDF of one question bank (questions and choices, no answers). */
export function PaperPdfButton({ bankId, role, passcode, teacherId, compact = false }: { bankId: string; role: "director" | "teacher"; passcode: string; teacherId?: string; compact?: boolean }) {
  const load = useServerFn(staffPaperPdf);
  const ref = useRef<HTMLDivElement>(null);
  const [paper, setPaper] = useState<PaperData | null>(null);
  const [state, setState] = useState<"idle" | "making" | "error">("idle");
  const make = async () => {
    if (state === "making") return;
    setState("making");
    try {
      const p = await load({ data: { role, passcode, bankId, ...(teacherId ? { teacherId } : {}) } });
      setPaper(p);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (ref.current) await downloadPaperPdf(ref.current, `${p.title.replace(/[^\w\- ]+/g, "").trim() || "exam"} - ${p.subject}.pdf`);
      setState("idle");
    } catch { setState("error"); }
    finally { setPaper(null); }
  };
  return <>
    <Btn variant="ghost" className={compact ? "shrink-0 px-2" : "px-3"} disabled={state === "making"} onClick={() => void make()} title={state === "error" ? "Could not make the PDF — try again" : "Download exam PDF"} aria-label="Download exam PDF">
      {state === "making" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className={`h-4 w-4 ${state === "error" ? "text-destructive" : ""}`} />}{!compact && <span>Exam PDF</span>}
    </Btn>
    {paper && <PrintableExam data={paper} refEl={ref} />}
  </>;
}

function PrintableExam({ data, refEl }: { data: PaperData; refEl: RefObject<HTMLDivElement | null> }) {
  const marks = data.questions.reduce((s, q) => s + q.marks, 0);
  let lastPassage: string | null = null;
  return (
    <div ref={refEl} aria-hidden style={{ position: "fixed", left: -10000, top: 0, width: 760, background: "#ffffff", color: "#111827", padding: 8, fontSize: 14, lineHeight: 1.45 }}>
      <div data-pdf-block style={{ padding: "8px 4px 12px", borderBottom: "2px solid #1e3a8a", display: "flex", gap: 14, alignItems: "center" }}>
        <img src="/school-logo.jpg" alt="" style={{ width: 64, height: 64, objectFit: "contain" }} />
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 18, fontWeight: 700, color: "#1e3a8a" }}>Burka Harbu Special Secondary School</div>
          <div style={{ fontWeight: 600 }}>{data.title} · {data.subject}</div>
          <div style={{ color: "#4b5563" }}>{data.stream ? `${data.stream} · ` : ""}{data.questions.length} questions · {marks} marks</div>
        </div>
      </div>
      <div data-pdf-block style={{ padding: "8px 4px", color: "#4b5563", fontSize: 13 }}>Name: ____________________________ &nbsp; ID: ______________ &nbsp; Section: ______</div>
      {data.given && <div data-pdf-block style={{ padding: 8, margin: "4px 0", border: "1px solid #cbd5e1", borderRadius: 6 }}><div style={{ fontWeight: 700, marginBottom: 4 }}>Given</div><GivenSheet text={data.given} /></div>}
      {data.questions.map((q, i) => {
        const showPassage = !!q.passage && q.passage !== lastPassage; lastPassage = q.passage;
        return (
          <div key={q.id} data-pdf-block style={{ padding: "10px 4px", borderBottom: "1px solid #e5e7eb" }}>
            {showPassage && <div style={{ marginBottom: 8, padding: 8, background: "#f3f4f6", borderRadius: 6 }}><MathText text={q.passage ?? ""} /></div>}
            {q.figureUrl && <img src={q.figureUrl} alt="" style={{ maxHeight: 260, maxWidth: "100%", marginBottom: 6 }} />}
            <div style={{ display: "flex", gap: 6 }}><b>{i + 1}.</b><div style={{ flex: 1 }}><MathText text={q.text} /></div><span style={{ fontSize: 12, color: "#4b5563" }}>({q.marks} mark{q.marks === 1 ? "" : "s"})</span></div>
            <div style={{ marginTop: 4, paddingLeft: 18 }}>{q.options.map((o, j) => <div key={j} style={{ padding: "2px 6px" }}><b>{"ABCD"[j]}.</b> <MathText text={o} /></div>)}</div>
          </div>
        );
      })}
    </div>
  );
}
