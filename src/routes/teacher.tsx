import { createFileRoute } from "@tanstack/react-router";
import { PaperPdfButton } from "@/components/PaperPdfButton";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { teacherMarksTable, teacherAddTest, teacherSetTestMark, teacherDeleteTest } from "@/lib/marks.functions";
import { downloadMarksExcel, totalsFor, marksColumnsForRound, marksRounds, type MarksCategory, type RoundFilter } from "@/lib/quiz-export";
import { FileUp, Download, PenSquare, Send, Trash2, Plus, Lock, Save, Flag, KeyRound, LogOut, Table2, Search, Loader2, BookOpen, ImagePlus, X, Sigma, Calculator, ListX, BookCheck } from "lucide-react";
import { MathText, FigureImage, GivenSheet } from "@/components/MathText";
import { hasMath } from "@/lib/math-text";
import { PAPER_ACCEPT, MAX_PAPER_BYTES, MAX_GIVEN, type ScannedQuestion } from "@/lib/paper";
import { Shell, Panel, Btn } from "@/components/Shell";
import { TeacherQuizzes } from "@/components/TeacherQuizzes";
import { teacherDashboard, teacherSaveBank, teacherRemoveBank, teacherRemoveFlag, teacherChangePassword, teacherScanPaper, teacherUploadFigure, teacherFigureUrls, type Question } from "@/lib/exam.functions";

export const Route = createFileRoute("/teacher")({
  head: () => ({
    meta: [
      { title: "Teacher Portal — Burka Harbu Exams" },
      { name: "description", content: "Build subject question banks and submit them to the Director's exam queue." },
      { property: "og:title", content: "Teacher Portal — Burka Harbu Exams" },
      { property: "og:description", content: "Subject-locked question bank editor for Burka Harbu teachers." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Teacher,
});

type Draft = { id?: string; subject: string; title: string; status: "draft" | "queued"; questions: Question[]; given: string };
type BankRow = { id: string; subject: string; title: string; status: string; questions: Question[]; given: string | null };
const toDraft = (b: BankRow): Draft => ({ id: b.id, subject: b.subject, title: b.title, status: b.status as Draft["status"], questions: b.questions, given: b.given ?? "" });

function Teacher() {
  const dash = useServerFn(teacherDashboard);
  const [tid, setTid] = useState("");
  const [pw, setPw] = useState("");
  const [auth, setAuth] = useState<{ tid: string; pw: string } | null>(null);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  if (!auth) return (
    <Shell title="Teacher Portal" subtitle="Subject specialist workspace" help>
      <form className="tile mx-auto max-w-sm space-y-3" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr("");
        try { const res = await dash({ data: { passcode: pw, teacherId: tid.trim() } }); setAuth({ tid: res.teacher.id, pw }); setPw(""); }
        catch (e) { setErr(e instanceof Error ? e.message : "Could not sign in."); } finally { setBusy(false); }
      }}>
        <img src="/school-logo.jpg" alt="Burka Harbu logo" className="mx-auto h-20 w-20 rounded-full ring-2 ring-primary/40 glow" />
        <h2 className="text-center font-semibold">Teacher sign in</h2>
        <input className="field" placeholder="Teacher ID (e.g. T-NAT-04) or full name" aria-label="Teacher ID or full name" value={tid} onChange={(e) => setTid(e.target.value)} maxLength={100} required />
        <input type="password" className="field" placeholder="Teacher password" aria-label="Teacher password" value={pw} onChange={(e) => setPw(e.target.value)} required />
        {err && <p role="alert" className="text-xs text-destructive">{err}</p>}
        <Btn className="w-full" disabled={busy || !tid.trim() || !pw}>{busy ? "Checking…" : "Sign in"}</Btn>
      </form>
    </Shell>
  );
  return <Workspace auth={auth} onOut={() => setAuth(null)} onPassword={(next) => setAuth({ ...auth, pw: next })} />;
}

function Workspace({ auth, onOut, onPassword }: { auth: { tid: string; pw: string }; onOut: () => void; onPassword: (p: string) => void }) {
  const dash = useServerFn(teacherDashboard);
  const save = useServerFn(teacherSaveBank);
  const removeBank = useServerFn(teacherRemoveBank);
  const removeFlag = useServerFn(teacherRemoveFlag);
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["teacher", auth.tid], queryFn: () => dash({ data: { passcode: auth.pw, teacherId: auth.tid } }), refetchInterval: 5000 });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  const [picked, setPicked] = useState("");
  const [view, setView] = useState<"banks" | "marks" | "quizzes">("banks");
  const subjects = data?.teacher.subjects ?? [];
  const subject = subjects.includes(picked) ? picked : subjects[0] ?? "";
  useEffect(() => { if (data && !draft && data.banks[0]) setDraft(toDraft(data.banks[0])); }, [data, draft]);
  if (!data) return <Shell title="Teacher Portal" subtitle="Loading…"><p className="text-muted-foreground">Loading…</p></Shell>;
  const newBank = (title = `${subject} Mock ${data.banks.filter((b) => b.subject === subject).length + 1}`, questions: Question[] = [], given = "") => setDraft({ subject, title, status: "draft", questions, given });
  const persist = async (status: Draft["status"], d: Draft | null = draft, done?: string) => {
    if (!d) return; setErr(""); setMsg("");
    try { const r = await save({ data: { passcode: auth.pw, teacherId: auth.tid, ...d, status } }); setDraft({ ...d, id: r.id, status }); setMsg(done ?? (status === "queued" ? "Submitted to the Director." : "Saved.")); qc.invalidateQueries({ queryKey: ["teacher"] }); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not save."); }
  };
  // Empties the open bank (questions and Given sheet) and saves it as a draft, so it leaves the Director's queue until refilled.
  const removeAll = () => {
    if (!draft || !draft.questions.length) return;
    if (!confirm(`Remove all ${draft.questions.length} questions from "${draft.title}"? The bank stays, empty, as a draft so you can upload or type new questions. Students' saved marks are kept.`)) return;
    persist("draft", { ...draft, questions: [], given: "" }, "All questions removed. Upload a paper or add questions, then submit again.");
  };
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setErr(""); setMsg("");
    try { await fn(); setMsg(done); await qc.invalidateQueries({ queryKey: ["teacher"] }); }
    catch (e) { setErr(e instanceof Error ? e.message : "Action failed."); }
  };
  return (
    <Shell title="Teacher Portal" subtitle={data.teacher.full_name} help>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs text-primary"><Lock className="h-3 w-3" />Locked to {data.teacher.subjects.join(", ")}</span>
        <div className="flex gap-1 rounded-full border border-border bg-secondary/50 p-1">
          <button type="button" onClick={() => setView("banks")} className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${view === "banks" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}><PenSquare className="h-3.5 w-3.5" />Question banks</button>
          <button type="button" onClick={() => setView("marks")} className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${view === "marks" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}><Table2 className="h-3.5 w-3.5" />My students' marks</button>
          <button type="button" onClick={() => setView("quizzes")} className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${view === "quizzes" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}><BookCheck className="h-3.5 w-3.5" />Class quizzes</button>
        </div>
        <Btn variant="ghost" className="ml-auto" onClick={onOut}><LogOut className="h-4 w-4" />Sign out</Btn>
      </div>
      {view === "marks" ? <Marks auth={auth} /> : view === "quizzes" ? <TeacherQuizzes auth={auth} banks={data.banks} /> : <>
      {err && <p role="alert" className="mb-3 text-sm text-destructive">{err}</p>}
      {msg && <p role="status" className="mb-3 text-sm text-accent">{msg}</p>}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4">
          <Panel title="Question banks" icon={<PenSquare className="h-4 w-4" />} action={<Btn variant="ghost" className="px-2 py-1 text-xs" onClick={() => newBank()}><Plus className="h-3 w-3" />New {subject}</Btn>}>
            {subjects.length > 1 && <label className="mb-3 block text-xs text-muted-foreground">Subject for the next new bank
              <select aria-label="Subject to upload" className="field mt-1" value={subject} onChange={(e) => setPicked(e.target.value)}>{subjects.map((x) => <option key={x}>{x}</option>)}</select>
            </label>}
            <div className="space-y-2">
              {data.banks.length === 0 && <p className="text-sm text-muted-foreground">No banks yet.</p>}
              {data.banks.map((b) => (
                <div key={b.id} className={`flex items-stretch gap-1 rounded-lg border ${draft?.id === b.id ? "border-primary glow" : "border-border"}`}>
                  <button onClick={() => setDraft(toDraft(b))} className="min-w-0 flex-1 p-3 text-left">
                    <div className="break-words text-sm font-medium">{b.title}</div>
                    <div className="text-xs text-muted-foreground">{b.subject} · {b.questions.length} questions · <span className={b.status === "draft" ? "text-warning" : "text-accent"}>{b.status === "queued" ? "submitted" : "draft"}</span></div>
                  </button>
                  <PaperPdfButton compact role="teacher" passcode={auth.pw} teacherId={auth.tid} bankId={b.id} />
                  <button aria-label={`Remove ${b.title}`} title="Remove question bank" className="px-3 text-muted-foreground hover:text-destructive" onClick={() => confirm(`Remove "${b.title}"? It is taken off the Director's queue too. Students' saved marks are kept.`) && run(async () => { await removeBank({ data: { passcode: auth.pw, teacherId: auth.tid, id: b.id } }); if (draft?.id === b.id) setDraft(null); }, "Question bank removed.")}><Trash2 className="h-4 w-4" /></button>
                </div>
              ))}
            </div>
          </Panel>
          <Panel title="Flagged questions" icon={<Flag className="h-4 w-4" />}>
            <ul className="max-h-64 space-y-2 overflow-y-auto text-sm">
              {data.flags.map((f) => <li key={f.id} className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-2"><div className="min-w-0 flex-1"><div className="text-xs text-muted-foreground">{new Date(f.created_at).toLocaleString()} · {f.student_code}</div><div className="break-words">{f.message}</div></div><button aria-label="Remove flag" title="Remove flag" className="inline-flex shrink-0 items-center gap-1 rounded-md border border-destructive/70 bg-destructive/15 px-2 py-1 text-xs font-semibold text-destructive hover:bg-destructive hover:text-destructive-foreground" onClick={() => run(() => removeFlag({ data: { passcode: auth.pw, teacherId: auth.tid, id: f.id } }), "Flag removed.")}><Trash2 className="h-3.5 w-3.5" />Remove</button></li>)}
              {!data.flags.length && <li className="text-muted-foreground">No flags from students.</li>}
            </ul>
          </Panel>
          <Importer auth={auth} subject={subject} onImport={(title, qs, given) => { newBank(title, qs, given); setMsg(`${qs.length} questions placed in a new bank${given ? " with its Given sheet" : ""}. Check them, then press “Submit to Director”.`); }} />
          <TeacherPassword tid={auth.tid} onChanged={onPassword} />
        </div>
        <div className="lg:col-span-2">{draft ? <Editor auth={auth} draft={draft} setDraft={setDraft} onSave={(st) => persist(st)} onRemoveAll={removeAll} /> : <Panel title="Editor"><p className="text-sm text-muted-foreground">Create a bank to begin.</p></Panel>}</div>
      </div>
      </>}
    </Shell>
  );
}

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp"]);
/** Pictures cut from a paper this session, shown at once before their storage links are fetched. */
const localFigureUrls = new Map<string, string>();
type Auth = { tid: string; pw: string };

function useFigureUrls(auth: Auth, paths: (string | undefined)[]) {
  const get = useServerFn(teacherFigureUrls);
  const need = [...new Set(paths.filter((p): p is string => !!p && !localFigureUrls.has(p)))].sort();
  const { data = {} } = useQuery({ queryKey: ["figures", auth.tid, need.join("|")], enabled: need.length > 0, staleTime: 60_000, queryFn: () => get({ data: { passcode: auth.pw, teacherId: auth.tid, paths: need } }) });
  return (path?: string) => (path ? localFigureUrls.get(path) ?? data[path] : undefined);
}

type Preview = ScannedQuestion & { figurePath?: string | undefined; figureSrc?: string | undefined };

function Importer({ auth, subject, onImport }: { auth: Auth; subject: string; onImport: (title: string, q: Question[], given: string) => void }) {
  const scan = useServerFn(teacherScanPaper);
  const upload = useServerFn(teacherUploadFigure);
  const [busy, setBusy] = useState(""); const [err, setErr] = useState("");
  const [preview, setPreview] = useState<{ name: string; qs: Preview[]; notes: string[]; given: string | null } | null>(null);
  const load = async (f: File) => {
    setErr(""); setPreview(null);
    const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
    if (!f.size) return setErr("This file is empty.");
    if (f.size > MAX_PAPER_BYTES) return setErr("This file is too large. Please upload a paper under 25 MB.");
    if (ext === "doc") return setErr("Old Word (.doc) files can't be read. In Word, choose “Save As” → .docx or PDF, then upload again.");
    const notes: string[] = [];
    try {
      setBusy("Opening the paper…");
      const pp = await import("@/lib/paper-pages");
      let pages: HTMLCanvasElement[] = [], embedded: HTMLCanvasElement[] = [];
      let payload: { pages?: string[]; text?: string; figures?: string[] };
      if (ext === "pdf") { pages = await pp.pdfToCanvases(f); payload = { pages: pages.map((c) => pp.canvasBase64(c)) }; }
      else if (IMAGE_EXT.has(ext)) { pages = [await pp.imageToCanvas(f)]; payload = { pages: pages.map((c) => pp.canvasBase64(c)) }; }
      else if (ext === "docx") {
        const d = await pp.readDocx(f);
        if (d.text.replace(/\[FIGURE \d+\]/g, "").trim().length < 40 && d.figures.length) { pages = d.figures; payload = { pages: pages.map((c) => pp.canvasBase64(c)) }; }
        else {
          if (!d.text.trim()) throw new Error("No text was found in this file. If it is a scanned paper, upload it as a PDF or photo instead.");
          embedded = d.figures; payload = { text: d.text, figures: embedded.map((c) => pp.canvasBase64(c)) };
          if (d.hasEquations) notes.push("This Word file has equations made with Word's equation tool, which can't be read from Word. For maths, physics or chemistry papers, choose “Save As → PDF” in Word and upload the PDF so every formula comes through.");
        }
      } else if (ext === "txt" || ext === "md") {
        const text = await f.text();
        if (!text.trim()) throw new Error("This file is empty.");
        payload = { text };
      } else throw new Error("Please upload a PDF, Word (.docx), photo (JPG/PNG) or text file.");
      setBusy("Reading every question, formula, passage and figure… this can take a minute or two for long papers.");
      const r = await scan({ data: { passcode: auth.pw, teacherId: auth.tid, fileName: f.name, subject, ...payload } });
      const cut = new Map<string, { path: string; src: string }>();
      const qs: Preview[] = [];
      let failed = 0, done = 0;
      const figs = r.questions.filter((q) => q.figure).length;
      for (const q of r.questions) {
        let figurePath: string | undefined, figureSrc: string | undefined;
        const src = q.figure ? (q.figure.source === "page" ? pages : embedded)[q.figure.index - 1] : undefined;
        if (q.figure && src) {
          setBusy(`Cutting out the graphs and diagrams… ${++done} of ${figs}`);
          const key = `${q.figure.source}:${q.figure.index}:${q.figure.box.join(",")}`;
          let hit = cut.get(key);
          if (!hit) {
            try {
              const c = q.figure.source === "page" ? pp.cropFigure(src, q.figure.box) : src;
              const up = await upload({ data: { passcode: auth.pw, teacherId: auth.tid, base64: pp.canvasBase64(c, 0.88) } });
              hit = { path: up.path, src: pp.canvasDataUrl(c) };
              localFigureUrls.set(up.path, hit.src); cut.set(key, hit);
            } catch { failed++; }
          }
          figurePath = hit?.path; figureSrc = hit?.src;
        }
        qs.push({ ...q, figurePath, figureSrc });
      }
      if (failed) notes.push(`${failed} picture(s) could not be saved. Add them with “Add picture” in the editor.`);
      setPreview({ name: f.name, qs, notes, given: r.given });
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not read this paper."); }
    finally { setBusy(""); }
  };
  const missing = preview ? preview.qs.filter((q) => q.answer === null).length : 0;
  const withFig = preview ? preview.qs.filter((q) => q.figurePath).length : 0;
  const withPassage = preview ? preview.qs.filter((q) => q.passage).length : 0;
  const withMath = preview ? preview.qs.filter((q) => hasMath(q.text) || q.options.some(hasMath)).length : 0;
  return (
    <Panel title="Exam paper importer" icon={<FileUp className="h-4 w-4" />}>
      <label className={`block rounded-xl border-2 border-dashed border-border p-5 text-center text-sm ${busy ? "cursor-wait opacity-60" : "cursor-pointer hover:border-primary"}`}>
        {busy ? <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />{busy}</span> : <>Upload {subject} exam paper<span className="mt-1 block text-xs text-muted-foreground">PDF, Word (.docx), photo or text</span></>}
        <input type="file" accept={PAPER_ACCEPT} hidden disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) load(f); }} />
      </label>
      <p className="mt-2 text-xs text-muted-foreground">The system reads each question and puts its choices A–D in their places. Formulas and signs, reading passages, graphs, diagrams and tables are kept too. Answers are filled in when the paper shows them.</p>
      {err && <p role="alert" className="mt-2 text-xs text-destructive">{err}</p>}
      {preview && (
        <div className="mt-3 space-y-2">
          <div className="break-words text-xs font-medium">{preview.name}</div>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <span className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-accent">{preview.qs.length} questions</span>
            {withMath > 0 && <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-primary">{withMath} with formulas</span>}
            {withFig > 0 && <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-primary">{withFig} with figures</span>}
            {withPassage > 0 && <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-primary">{withPassage} with a passage</span>}
            {preview.given && <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-primary">Given sheet found</span>}
          </div>
          {preview.given && <div className="max-h-40 overflow-y-auto rounded-lg border border-primary/30 bg-primary/5 p-2 text-xs"><b className="mb-1 flex items-center gap-1 text-primary"><Calculator className="h-3.5 w-3.5" />Given (students can open it any time)</b><GivenSheet text={preview.given} className="!text-xs" /></div>}
          {preview.notes.map((n) => <p key={n} className="rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs text-warning">{n}</p>)}
          {missing > 0 && <p className="rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs text-warning">{missing} question(s) have no answer on the paper. Choose the correct answer for them in the editor before submitting.</p>}
          <ol className="max-h-96 space-y-3 overflow-y-auto rounded-lg border border-border p-2 text-xs">
            {preview.qs.map((q, i) => (
              <li key={i} className="space-y-1">
                {q.passage && (i === 0 || preview.qs[i - 1]?.passage !== q.passage) && <div className="line-clamp-3 rounded-md border border-primary/30 bg-primary/5 p-1.5 text-muted-foreground"><b className="text-primary">Passage: </b>{q.passage}</div>}
                <div className="font-medium"><span className="text-primary">{i + 1}.</span> <MathText text={q.text} /></div>
                {q.figureSrc && <img src={q.figureSrc} alt={`Figure for question ${i + 1}`} className="max-h-32 rounded border border-border" />}
                <div className="grid gap-x-3 sm:grid-cols-2">{q.options.map((o, k) => o && <span key={k} className={q.answer === k ? "text-accent" : "text-muted-foreground"}>{"ABCD"[k]}. <MathText text={o} /></span>)}</div>
              </li>
            ))}
          </ol>
          <Btn className="w-full" onClick={() => {
            const stamp = Date.now();
            onImport(preview.name.replace(/\.\w+$/, "").slice(0, 120), preview.qs.map((q, i) => ({ id: `q${stamp}${i}`, text: q.text, options: q.options, answer: q.answer ?? 0, marks: q.marks, passage: q.passage ?? undefined, figure: q.figurePath })), preview.given ?? "");
            setPreview(null);
          }}>Create bank from paper</Btn>
        </div>
      )}
    </Panel>
  );
}

function Editor({ auth, draft, setDraft, onSave, onRemoveAll }: { auth: Auth; draft: Draft; setDraft: (d: Draft) => void; onSave: (s: Draft["status"]) => void; onRemoveAll: () => void }) {
  const [givenOpen, setGivenOpen] = useState(false);
  const upload = useServerFn(teacherUploadFigure);
  const figureUrl = useFigureUrls(auth, draft.questions.map((q) => q.figure));
  const [picBusy, setPicBusy] = useState<string | null>(null); const [picErr, setPicErr] = useState("");
  const update = (fn: (qs: Question[]) => Question[]) => setDraft({ ...draft, questions: fn(draft.questions) });
  const setQ = (i: number, patch: Partial<Question>) => update((qs) => qs.map((q, j) => j === i ? { ...q, ...patch } : q));
  const addPicture = async (i: number, id: string, f: File) => {
    setPicErr(""); setPicBusy(id);
    try {
      if (!/^image\//.test(f.type)) throw new Error("Choose a photo or picture file (JPG or PNG).");
      const pp = await import("@/lib/paper-pages");
      const c = await pp.imageToCanvas(f, 1400);
      const up = await upload({ data: { passcode: auth.pw, teacherId: auth.tid, base64: pp.canvasBase64(c, 0.88) } });
      localFigureUrls.set(up.path, pp.canvasDataUrl(c));
      setQ(i, { figure: up.path });
    } catch (e) { setPicErr(e instanceof Error ? e.message : "Could not add the picture."); }
    finally { setPicBusy(null); }
  };
  const totalMarks = draft.questions.reduce((a, q) => a + q.marks, 0);
  return (
    <Panel title={`${draft.subject} · ${draft.title}`} icon={<PenSquare className="h-4 w-4" />}
      action={<div className="flex gap-2"><Btn variant="ghost" onClick={() => onSave("draft")}><Save className="h-4 w-4" />Save</Btn><Btn disabled={!draft.questions.length} onClick={() => onSave("queued")}><Send className="h-4 w-4" />Submit to Director</Btn></div>}>
      <div className="mb-4 flex items-center gap-3">
        <input className="field" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        <span className="whitespace-nowrap text-xs text-muted-foreground">{draft.questions.length} Q · {totalMarks} marks</span>
        <button type="button" disabled={!draft.questions.length} onClick={onRemoveAll} aria-label="Remove all questions" title="Remove all questions from this bank" className="flex shrink-0 items-center gap-1 rounded-full border border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:border-destructive hover:text-destructive disabled:opacity-40"><ListX className="h-4 w-4" /><span className="hidden sm:inline">Remove all</span></button>
      </div>
      <div className="mb-3 rounded-lg border border-primary/30 bg-primary/5 p-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-primary">
          <span className="flex items-center gap-1"><Calculator className="h-3.5 w-3.5" />Given — values, formulas or tables students may use during the exam</span>
          <button type="button" className="text-muted-foreground hover:text-primary" onClick={() => setGivenOpen(!givenOpen)}>{givenOpen ? "Done" : draft.given ? "Edit" : "Add"}</button>
        </div>
        {givenOpen && <>
          <textarea className="field mt-2 min-h-24 text-sm" maxLength={MAX_GIVEN} rows={Math.min(14, Math.max(4, draft.given.split("\n").length + 1))} value={draft.given} placeholder={"e.g. Take $g = 10\\,\\text{m/s}^2$\nFor a table, put each row on its own line and separate cells with |\nElement | Atomic mass\nH | 1\nO | 16"} onChange={(e) => setDraft({ ...draft, given: e.target.value })} />
          {draft.given.trim() && <div className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-primary">Students will see</div>}
        </>}
        {draft.given.trim() ? <GivenSheet text={draft.given} className="mt-1 max-h-60 overflow-y-auto" /> : !givenOpen && <p className="mt-1 text-xs text-muted-foreground">None. It is filled in by itself when the uploaded paper has a “Given” part; students open it with a “Given” button at any time.</p>}
      </div>
      <p className="mb-3 rounded-lg border border-border bg-secondary/40 p-2 text-xs text-muted-foreground"><Sigma className="mr-1 inline h-3.5 w-3.5 text-primary" />Formulas: type them between $ signs, e.g. <code>$x^2+\frac{"{1}{2}"}$</code>, <code>$\sqrt{"{3}"}$</code>, <code>$\ce{"{H2SO4}"}$</code>. A preview under the question shows exactly how students will see it.</p>
      {picErr && <p role="alert" className="mb-2 text-xs text-destructive">{picErr}</p>}
      <div className="space-y-3">
        {draft.questions.map((q, i) => {
          const url = figureUrl(q.figure);
          const showPreview = hasMath(q.text) || q.options.some(hasMath);
          return (
          <div key={q.id} className="rounded-xl border border-border p-4">
            {q.passage !== undefined && (
              <div className="mb-3 rounded-lg border border-primary/30 bg-primary/5 p-2">
                <div className="mb-1 flex items-center justify-between text-xs font-semibold text-primary"><span className="flex items-center gap-1"><BookOpen className="h-3.5 w-3.5" />Reading passage</span><button type="button" className="text-muted-foreground hover:text-destructive" onClick={() => setQ(i, { passage: undefined })}>Remove passage</button></div>
                <textarea className="field min-h-24 text-sm" rows={Math.min(16, Math.max(4, (q.passage ?? "").split("\n").length + Math.ceil((q.passage ?? "").length / 100)))} value={q.passage} placeholder="Paste or type the passage students read for this question" onChange={(e) => setQ(i, { passage: e.target.value })} />
              </div>
            )}
            <div className="flex gap-2">
              <span className="font-mono text-sm text-primary">{i + 1}.</span>
              <textarea className="field min-h-14" value={q.text} placeholder="Question text" onChange={(e) => setQ(i, { text: e.target.value })} />
              <button aria-label="Delete question" onClick={() => update((qs) => qs.filter((_, j) => j !== i))} className="self-start text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
            </div>
            {q.figure && (
              <div className="mt-3 space-y-1">
                {url ? <FigureImage src={url} className="max-h-64" /> : <div className="flex h-24 items-center justify-center rounded-lg border border-border text-xs text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /></div>}
              </div>
            )}
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {q.options.map((o, k) => (
                <label key={k} className={`flex items-center gap-2 rounded-lg border p-1.5 pl-2 ${q.answer === k ? "border-accent bg-accent/10" : "border-border"}`}>
                  <input type="radio" name={`ans-${q.id}`} checked={q.answer === k} onChange={() => setQ(i, { answer: k })} />
                  <span className="font-mono text-xs">{"ABCD"[k]}</span>
                  <input className="w-full bg-transparent text-sm outline-none" value={o} placeholder={`Option ${"ABCD"[k]}`} onChange={(e) => { const opts = [...q.options] as Question["options"]; opts[k] = e.target.value; setQ(i, { options: opts }); }} />
                </label>
              ))}
            </div>
            {(q.explanation !== undefined || q.unit !== undefined) && (
              <div className="mt-3 space-y-2 rounded-lg border border-accent/40 bg-accent/5 p-2">
                <div className="flex items-center justify-between text-xs font-semibold text-accent"><span className="flex items-center gap-1"><BookCheck className="h-3.5 w-3.5" />Textbook unit & explanation — students see it after results are released</span><button type="button" className="text-muted-foreground hover:text-destructive" onClick={() => setQ(i, { unit: undefined, explanation: undefined })}>Remove</button></div>
                <input className="field py-1.5 text-sm" maxLength={120} value={q.unit ?? ""} placeholder="Textbook unit, e.g. Grade 12 Physics · Unit 2: Two-Dimensional Motion" onChange={(e) => setQ(i, { unit: e.target.value })} />
                <textarea className="field min-h-16 text-sm" maxLength={2000} value={q.explanation ?? ""} placeholder="Why the right answer is right, following the textbook (formulas between $ signs)" onChange={(e) => setQ(i, { explanation: e.target.value })} />
              </div>
            )}
            {showPreview && (
              <div className="mt-3 rounded-lg border border-dashed border-primary/40 p-2 text-sm">
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-primary">Students will see</div>
                <MathText text={q.text} />
                <div className="mt-1 grid gap-x-3 text-muted-foreground sm:grid-cols-2">{q.options.map((o, k) => o && <span key={k}>{"ABCD"[k]}. <MathText text={o} /></span>)}</div>
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Marks <input type="number" min={1} max={10} className="field w-20 py-1" value={q.marks} onChange={(e) => setQ(i, { marks: Math.min(10, Math.max(1, +e.target.value)) })} /> · Correct answer: <b className="text-accent">{"ABCD"[q.answer]}</b>
              <span className="ml-auto flex flex-wrap gap-1.5">
                {q.explanation === undefined && q.unit === undefined && <button type="button" className="flex items-center gap-1 rounded-full border border-border px-2 py-1 hover:border-primary hover:text-primary" onClick={() => setQ(i, { unit: "", explanation: "" })}><BookCheck className="h-3.5 w-3.5" />Add explanation</button>}
                {q.passage === undefined && <button type="button" className="flex items-center gap-1 rounded-full border border-border px-2 py-1 hover:border-primary hover:text-primary" onClick={() => setQ(i, { passage: i > 0 ? draft.questions[i - 1]?.passage ?? "" : "" })}><BookOpen className="h-3.5 w-3.5" />Add passage</button>}
                <label className={`flex cursor-pointer items-center gap-1 rounded-full border border-border px-2 py-1 hover:border-primary hover:text-primary ${picBusy === q.id ? "opacity-60" : ""}`}>
                  {picBusy === q.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}{q.figure ? "Replace picture" : "Add picture"}
                  <input type="file" accept="image/*" hidden disabled={!!picBusy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) addPicture(i, q.id, f); }} />
                </label>
                {q.figure && <button type="button" className="flex items-center gap-1 rounded-full border border-border px-2 py-1 hover:border-destructive hover:text-destructive" onClick={() => setQ(i, { figure: undefined })}><X className="h-3.5 w-3.5" />Remove picture</button>}
              </span>
            </div>
          </div>
          );
        })}
        <Btn variant="ghost" className="w-full" onClick={() => update((qs) => [...qs, { id: `q${Date.now()}`, text: "", options: ["", "", "", ""], answer: 0, marks: 1 }])}><Plus className="h-4 w-4" />Add question</Btn>
      </div>
    </Panel>
  );
}

function TeacherPassword({ tid, onChanged }: { tid: string; onChanged: (p: string) => void }) {
  const change = useServerFn(teacherChangePassword);
  const [cur, setCur] = useState(""); const [next, setNext] = useState("");
  const [msg, setMsg] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  return (
    <Panel title="My password" icon={<KeyRound className="h-4 w-4" />}>
      <form className="space-y-2" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(""); setMsg("");
        try { await change({ data: { teacherId: tid, current: cur, next } }); onChanged(next); setMsg("Password changed — use it from now on."); setCur(""); setNext(""); }
        catch (e) { setErr(e instanceof Error ? e.message : "Could not change the password."); }
        finally { setBusy(false); }
      }}>
        <input type="password" autoComplete="current-password" aria-label="Current password" className="field" placeholder="Current password" value={cur} onChange={(e) => setCur(e.target.value)} required />
        <input type="password" autoComplete="new-password" aria-label="New password" className="field" placeholder="New password (min 4 characters)" value={next} onChange={(e) => setNext(e.target.value)} required minLength={4} maxLength={100} />
        {err && <p role="alert" className="text-xs text-destructive">{err}</p>}
        {msg && <p role="status" className="text-xs text-accent">{msg}</p>}
        <Btn className="w-full" disabled={busy || !cur || next.length < 4}>{busy ? "Saving…" : "Change password"}</Btn>
        <p className="text-xs text-muted-foreground">This password is only for you. If you forget it, IT Admin can reset it.</p>
      </form>
    </Panel>
  );
}

function Marks({ auth }: { auth: { tid: string; pw: string } }) {
  const fn = useServerFn(teacherMarksTable);
  const addTest = useServerFn(teacherAddTest);
  const setMark = useServerFn(teacherSetTestMark);
  const delTest = useServerFn(teacherDeleteTest);
  const qc = useQueryClient();
  const cred = { passcode: auth.pw, teacherId: auth.tid };
  const key = ["teacher-marks-table", auth.tid];
  const { data, error } = useQuery({ queryKey: key, queryFn: () => fn({ data: cred }), refetchInterval: 20000 });
  const [tab, setTab] = useState("all"); const [q, setQ] = useState("");
  const [category, setCategory] = useState<MarksCategory>("exam");
  const [picked, setPicked] = useState<string[]>([]);
  const [round, setRound] = useState<RoundFilter>("all");
  const [adding, setAdding] = useState(false); const [newTitle, setNewTitle] = useState(""); const [newMax, setNewMax] = useState(10);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [confirmDel, setConfirmDel] = useState<string | null>(null);
  if (error) return <p role="alert" className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load marks."}</p>;
  if (!data) return <p className="text-muted-foreground">Loading marks…</p>;
  const run = async (f: () => Promise<unknown>) => { setErr(""); setBusy(true); try { await f(); await qc.invalidateQueries({ queryKey: key }); } catch (e) { setErr(e instanceof Error ? e.message : "Action failed."); } finally { setBusy(false); } };
  const sections = [...new Set(data.students.map((s) => s.section))].sort();
  const term = q.trim().toLowerCase().replace(/[\s-]/g, "");
  const rows = data.students.filter((s) => (tab === "all" || s.section === tab) && (!term || `${s.name}${s.code}`.toLowerCase().replace(/[\s-]/g, "").includes(term)));
  const rounds = marksRounds(data.columns);
  const cols = marksColumnsForRound(data.columns, category, round);
  const maxes = cols.map((c) => c.max);
  const markOf = (k: string, code: string) => data.marks[k]?.[code];
  const exportCols = cols.filter((c) => picked.includes(c.key));
  const streamOf = (sec: string) => sec.endsWith("C") ? "Social Science" : "Natural Science";
  return (
    <Panel title={`My students' marks · ${data.stream}`} icon={<Table2 className="h-4 w-4" />}
      action={<Btn variant="ghost" className="px-2.5 py-1 text-xs" disabled={!exportCols.length} onClick={() => downloadMarksExcel({ columns: exportCols, rows: rows.map((s) => ({ code: s.code, name: s.name, section: s.section, marks: exportCols.map((c) => markOf(c.key, s.code) ?? null) })) })}><Download className="h-3.5 w-3.5" />Excel ({exportCols.length} selected)</Btn>}>
      <p className="mb-3 text-xs text-muted-foreground">{data.subjects.join(" and ")}</p>
      <div role="tablist" aria-label="Mark categories" className="mb-3 flex flex-wrap gap-1 rounded-2xl border border-border bg-secondary/50 p-1">
        {([
          { kind: "exam", label: "Director Exams", icon: BookOpen },
          { kind: "quiz", label: "Class Quizzes", icon: BookCheck },
          { kind: "manual", label: "Manual Tests", icon: PenSquare },
          { kind: "all", label: "All Marks", icon: Table2 },
        ] as const).map((item) => <Btn key={item.kind} role="tab" aria-selected={category === item.kind} type="button" variant={category === item.kind ? "primary" : "ghost"} className="px-3 py-1.5 text-xs" onClick={() => { setCategory(item.kind); setPicked([]); setConfirmDel(null); setAdding(false); }}><item.icon className="h-3.5 w-3.5" />{item.label}</Btn>)}
      </div>
      {rounds.length > 0 && <div role="tablist" aria-label="Exam rounds" className="mb-3 flex flex-wrap gap-1 rounded-2xl border border-border bg-secondary/50 p-1">
        {(["all", ...rounds] as RoundFilter[]).map((r) => <button key={String(r)} role="tab" aria-selected={round === r} type="button" onClick={() => { setRound(r); setPicked([]); setConfirmDel(null); if (r !== "all" && (category === "quiz" || category === "manual")) setCategory("exam"); }} className={`rounded-full px-3 py-1.5 text-xs font-medium ${round === r ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>{r === "all" ? "All Rounds" : `Round ${r}`}</button>)}
      </div>}
      <div role="tablist" aria-label="Students" className="mb-3 flex flex-wrap gap-1 rounded-2xl border border-border bg-secondary/50 p-1">
        {["all", ...sections].map((t) => <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)} className={`rounded-full px-3 py-1.5 text-xs font-medium ${tab === t ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>{t === "all" ? "All Students" : `Section ${t} · ${streamOf(t)}`}</button>)}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" /><input aria-label="Search student" className="field pl-9" placeholder="Search name or ID" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {!adding ? <Btn variant="ghost" className="px-2.5 py-1.5 text-xs" onClick={() => setAdding(true)}><Plus className="h-3.5 w-3.5" />Add Test</Btn> : (
          <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { await addTest({ data: { ...cred, title: newTitle.trim(), maxMarks: newMax } }); setAdding(false); setNewTitle(""); setCategory("manual"); setPicked([]); }); }}>
            <input className="field w-40 py-1.5" placeholder="Test name" aria-label="New test name" value={newTitle} maxLength={80} onChange={(e) => setNewTitle(e.target.value)} required />
            <label className="flex items-center gap-1 text-xs text-muted-foreground">out of<input type="number" className="field w-20 py-1.5" aria-label="Out of" min={1} max={1000} value={newMax} onChange={(e) => setNewMax(Math.max(1, Math.min(1000, +e.target.value || 1)))} /></label>
            <Btn className="px-2.5 py-1.5 text-xs" disabled={busy}>Add</Btn><Btn type="button" variant="ghost" className="px-2.5 py-1.5 text-xs" onClick={() => setAdding(false)}>Cancel</Btn>
          </form>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{rows.length} student(s)</span>
      </div>
      {err && <p role="alert" className="mb-2 text-sm text-destructive">{err}</p>}
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-left align-bottom text-xs text-muted-foreground">
          <th className="sticky left-0 bg-card p-2">Student</th><th className="p-2">Sec</th>
          {cols.map((c) => <th key={c.key} className="min-w-[6.5rem] p-2">
            <label className="flex items-center gap-1"><input type="checkbox" aria-label={`Select ${c.label} for Excel`} checked={picked.includes(c.key)} onChange={(e) => setPicked(e.target.checked ? [...picked, c.key] : picked.filter((k) => k !== c.key))} /><span className="font-semibold text-foreground">{c.label}</span></label>
            <div className="max-w-[9rem] truncate" title={c.title}>{c.title}</div><div>/{c.max}</div>{c.kind !== "exam" && c.testId && (confirmDel === c.key
              ? <div className="mt-1 flex gap-1"><button type="button" disabled={busy} className="rounded-md bg-destructive px-2 py-0.5 text-[11px] font-semibold text-destructive-foreground" onClick={() => { setConfirmDel(null); void run(() => delTest({ data: { ...cred, testId: c.testId!, kind: c.kind === "quiz" ? "quiz" : "manual" } })); }}>Delete</button><button type="button" className="rounded-md border border-border px-2 py-0.5 text-[11px]" onClick={() => setConfirmDel(null)}>Keep</button></div>
              : <button type="button" aria-label={`Delete ${c.label} ${c.title}`} title={c.kind === "quiz" ? "Delete this class test and its marks" : "Delete this test and its marks"} className="mt-1 inline-flex items-center gap-1 rounded-md border border-destructive/70 bg-destructive/15 px-1.5 py-0.5 text-[11px] font-semibold text-destructive hover:bg-destructive hover:text-destructive-foreground" onClick={() => setConfirmDel(c.key)}><Trash2 className="h-3 w-3" />Delete</button>)}
          </th>)}
          <th className="p-2">Total</th><th className="p-2">Average</th>
        </tr></thead>
        <tbody>{rows.map((s) => {
          const vals = cols.map((c) => markOf(c.key, s.code));
          const t = totalsFor(vals, maxes);
          return <tr key={s.code} className="border-t border-border">
            <td className="sticky left-0 bg-card p-2"><div className="break-words">{s.name}</div><div className="font-mono text-xs text-muted-foreground">{s.code}</div></td>
            <td className="p-2">{s.section}</td>
            {cols.map((c, i) => <td key={c.key} className="p-2 font-mono">{c.kind === "manual" && c.testId
              ? <input key={`${c.key}:${vals[i] ?? ""}`} type="number" inputMode="decimal" min={0} max={c.max} step="0.5" aria-label={`${c.label} mark for ${s.name}`} className="field w-20 px-2 py-1 font-mono" defaultValue={vals[i] ?? ""}
                  onBlur={(e) => { const raw = e.target.value.trim(); const next = raw === "" ? null : Number(raw); if (next === (vals[i] ?? null) || (next !== null && Number.isNaN(next))) return; void run(() => setMark({ data: { ...cred, testId: c.testId!, studentCode: s.code, mark: next } })); }} />
              : vals[i] ?? <span className="text-muted-foreground">—</span>}</td>)}
            <td className="p-2 font-mono">{t.outOf ? `${t.total}/${t.outOf}` : "—"}</td>
            <td className={`p-2 font-semibold ${t.average === null ? "" : t.average >= 50 ? "text-accent" : "text-destructive"}`}>{t.average === null ? "—" : `${t.average}%`}</td>
          </tr>;
        })}</tbody>
      </table>{!cols.length && <p className="py-6 text-center text-muted-foreground">No marks in this category yet.</p>}{!rows.length && <p className="py-6 text-center text-muted-foreground">No students in this list.</p>}</div>
    </Panel>
  );
}
