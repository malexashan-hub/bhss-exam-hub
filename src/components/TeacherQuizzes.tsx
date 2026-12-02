import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BookCheck, Play, Square, Eye, EyeOff, Trash2, RotateCcw, UserCheck, Download, Timer, Award, Users, Search, ChevronDown, Plus, X, LifeBuoy, Flag } from "lucide-react";
import { MathText } from "@/components/MathText";
import { Panel, Btn } from "@/components/Shell";
import { fmt } from "@/lib/identity";
import { QUIZ_MAX_MINUTES, QUIZ_MIN_MINUTES, QUIZ_ENTRY_SECONDS, QUIZ_ENTRY_OPTIONS } from "@/lib/quiz-rules";
import { teacherQuizzes, teacherStartQuiz, teacherQuizAction, teacherQuizReadmit, teacherQuizPermit, teacherQuizPermitAll, teacherQuizExtend, teacherQuizRetake, teacherQuizAward, teacherDismissQuizRequest } from "@/lib/quiz.functions";
import { QUIZ_EXTEND_MINUTES } from "@/lib/quiz-rules";

import { downloadQuizExcel } from "@/lib/quiz-export";

type Auth = { tid: string; pw: string };
type Bank = { id: string; title: string; subject: string; questions: unknown[] };

/** A teacher's own quizzes: pick a question bank and sections, start it, release results, re-admit blocked students. */
export function TeacherQuizzes({ auth, banks }: { auth: Auth; banks: Bank[] }) {
  const list = useServerFn(teacherQuizzes);
  const start = useServerFn(teacherStartQuiz);
  const act = useServerFn(teacherQuizAction);
  const readmit = useServerFn(teacherQuizReadmit);
  const permit = useServerFn(teacherQuizPermit);
  const permitAll = useServerFn(teacherQuizPermitAll);
  const extend = useServerFn(teacherQuizExtend);
  const retake = useServerFn(teacherQuizRetake);
  const award = useServerFn(teacherQuizAward);
  const dismissRequest = useServerFn(teacherDismissQuizRequest);
  const [creating, setCreating] = useState(false);
  const [viewTest, setViewTest] = useState("");
  const [who, setWho] = useState<"sections" | "students">("sections");
  const [picked, setPicked] = useState<string[]>([]);
  const [find, setFind] = useState("");
  const [confirmRetake, setConfirmRetake] = useState<string | null>(null);
  const [openQs, setOpenQs] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const qc = useQueryClient();
  const cred = { passcode: auth.pw, teacherId: auth.tid };
  const { data } = useQuery({ queryKey: ["teacher-quizzes", auth.tid], queryFn: () => list({ data: cred }), refetchInterval: 5000 });
  const usable = banks.filter((b) => b.questions.length);
  const [bankId, setBankId] = useState(""); const [title, setTitle] = useState(""); const [minutes, setMinutes] = useState(20);
  const [entryWindowSec, setEntryWindowSec] = useState<number | null>(QUIZ_ENTRY_SECONDS);
  const [sections, setSections] = useState<string[]>([]);
  const [msg, setMsg] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const bank = usable.find((b) => b.id === bankId);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setErr(""); setMsg(""); setBusy(true);
    try { await fn(); setMsg(done); await qc.invalidateQueries({ queryKey: ["teacher-quizzes"] }); }
    catch (e) { setErr(e instanceof Error ? e.message : "Action failed."); } finally { setBusy(false); }
  };
  if (!data) return <p className="text-muted-foreground">Loading quizzes…</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-lg font-semibold">Class tests</h2>
        <Btn onClick={() => setCreating(true)}><Plus className="h-4 w-4" />Add Test</Btn>
      </div>
      {creating && <div role="dialog" aria-modal="true" aria-label="Add class test" className="fixed inset-0 z-50 overflow-y-auto bg-background/90 p-4 backdrop-blur-sm">
      <div className="mx-auto max-w-lg">
      <Panel title="Add class test" icon={<Play className="h-4 w-4" />} action={<Btn variant="ghost" title="Close Add Test" aria-label="Close Add Test" onClick={() => setCreating(false)}><X className="h-4 w-4" /></Btn>}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!bank) return; run(async () => { const chosen = who === "students" ? picked.filter((c) => data.students.some((p) => p.code === c && sections.includes(p.section))) : [];
            const created = await start({ data: { ...cred, bankId: bank.id, title: title.trim() || bank.title, sections, minutes, entryWindowSec, ...(who === "students" ? { selectedCodes: chosen } : {}) } }); setViewTest(created.id); setCreating(false); setBankId(""); setTitle(""); setSections([]); setPicked([]); setWho("sections"); }, who === "students" ? "Quiz started for the selected students only." : "Quiz started. Students of the chosen sections can open it now."); }}>
          <label className="block text-xs text-muted-foreground">Question bank
            <select className="field mt-1" value={bankId} onChange={(e) => { setBankId(e.target.value); setTitle(usable.find((b) => b.id === e.target.value)?.title ?? ""); }} required>
              <option value="">Choose one of your banks</option>
              {usable.map((b) => <option key={b.id} value={b.id}>{b.title} · {b.questions.length} Q</option>)}
            </select>
          </label>
          {!usable.length && <p className="text-xs text-warning">Upload a paper under “Question banks” first.</p>}
          <label className="block text-xs text-muted-foreground">Quiz name<input className="field mt-1" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Chapter 3 quiz" /></label>
          <div className="text-xs text-muted-foreground">Sections that may take it ({data.stream})
            <div className="mt-1 flex flex-wrap gap-2">
              {data.sections.map((s) => { const on = sections.includes(s); return (
                <button type="button" key={s} onClick={() => setSections(on ? sections.filter((x) => x !== s) : [...sections, s])} className={`rounded-full border px-3 py-1.5 text-sm font-medium ${on ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:border-primary"}`}>Grade {s}</button>
              ); })}
            </div>
          </div>
          <div className="text-xs text-muted-foreground">Who takes it
            <div className="mt-1 grid grid-cols-2 gap-1 rounded-full border border-border bg-secondary/50 p-1">
              <button type="button" onClick={() => setWho("sections")} className={`rounded-full px-3 py-1.5 text-xs font-medium ${who === "sections" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>Full sections</button>
              <button type="button" onClick={() => setWho("students")} className={`flex items-center justify-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium ${who === "students" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}><Users className="h-3.5 w-3.5" />Selected students</button>
            </div>
          </div>
          {who === "students" && (() => {
            const term = find.trim().toLowerCase();
            const pool = data.students.filter((p) => sections.includes(p.section) && (!term || `${p.name} ${p.code}`.toLowerCase().includes(term)));
            const count = picked.filter((c) => data.students.some((p) => p.code === c && sections.includes(p.section))).length;
            return <div className="space-y-2 rounded-xl border border-border bg-secondary/30 p-2">
              {!sections.length ? <p className="text-xs text-warning">Choose the sections first, then tick the students (makeup, absent or small-group tests).</p> : <>
                <div className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><input className="field py-2 pl-9" placeholder="Search name or ID" aria-label="Search students to select" value={find} onChange={(e) => setFind(e.target.value)} /></div>
                <div className="flex items-center justify-between text-xs"><span className="text-muted-foreground">{count} selected</span>
                  <span className="flex gap-2"><button type="button" className="text-primary" onClick={() => setPicked([...new Set([...picked, ...pool.map((p) => p.code)])])}>Select shown</button><button type="button" className="text-muted-foreground" onClick={() => setPicked(picked.filter((c) => !pool.some((p) => p.code === c)))}>Clear shown</button></span></div>
                <ul className="max-h-56 space-y-1 overflow-y-auto pr-1">{pool.map((p) => <li key={p.code}><label className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-sm hover:bg-secondary/60"><input type="checkbox" checked={picked.includes(p.code)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.code] : picked.filter((c) => c !== p.code))} /><span className="min-w-0 flex-1 truncate">{p.name}</span><span className="shrink-0 font-mono text-xs text-muted-foreground">{p.section}</span></label></li>)}</ul>
                {!pool.length && <p className="text-xs text-muted-foreground">No verified students match.</p>}
              </>}
            </div>;
          })()}
          <label className="block text-xs text-muted-foreground">Time (minutes)<input type="number" className="field mt-1" min={QUIZ_MIN_MINUTES} max={QUIZ_MAX_MINUTES} value={minutes} onChange={(e) => setMinutes(Math.min(QUIZ_MAX_MINUTES, Math.max(QUIZ_MIN_MINUTES, +e.target.value || QUIZ_MIN_MINUTES)))} /></label>
          <label className="block text-xs text-muted-foreground">Late entry window
            <select className="field mt-1" value={entryWindowSec === null ? "none" : String(entryWindowSec)} onChange={(e) => setEntryWindowSec(e.target.value === "none" ? null : Number(e.target.value))}>
              {QUIZ_ENTRY_OPTIONS.map((opt) => <option key={opt === null ? "none" : opt} value={opt === null ? "none" : String(opt)}>{opt === null ? "No cutoff (students may start any time)" : `${opt / 60} minutes after start${opt === QUIZ_ENTRY_SECONDS ? " (default)" : ""}`}</option>)}
            </select>
          </label>
          {entryWindowSec !== null && <p className="text-xs text-warning">Entry closes {entryWindowSec / 60} minutes after you start this test. You can admit late students in one click.</p>}
          <Btn className="w-full" disabled={busy || !bank || !sections.length || (who === "students" && !picked.some((c) => data.students.some((p) => p.code === c && sections.includes(p.section))))}><Play className="h-4 w-4" />Start quiz</Btn>
          <p className="text-xs text-muted-foreground">Only the chosen sections see it. Fullscreen is strict: a student who leaves it more than 2 times is blocked until you re-admit them. Students see their score only after you release results.</p>
        </form>
      </Panel>
      </div></div>}
      <div className="space-y-4">
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
        {msg && <p role="status" className="text-sm text-accent">{msg}</p>}
        {!data.quizzes.length && <Panel title="My class quizzes" icon={<BookCheck className="h-4 w-4" />}><p className="text-sm text-muted-foreground">No quizzes yet.</p></Panel>}
        {!!data.quizzes.length && <div className="flex flex-wrap items-center gap-3 border-b border-border pb-3">
          <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold">Test
            <select aria-label="Select class test" className="field w-auto max-w-full" value={data.quizzes.some((q) => q.id === viewTest) ? viewTest : data.quizzes[0]?.id ?? ""} onChange={(e) => setViewTest(e.target.value)}>
              {data.quizzes.map((q, i) => <option key={q.id} value={q.id}>Test {data.quizzes.length - i} · {q.title} · {new Date(q.createdAt).toLocaleDateString()}</option>)}
            </select>
          </label>
          <Btn variant="ghost" className="ml-auto" disabled={!data.quizzes.some((q) => selected.includes(q.id))} onClick={() => downloadQuizExcel(data.quizzes.filter((q) => selected.includes(q.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)))}><Download className="h-4 w-4" />Download selected tests</Btn>
        </div>}
        {data.quizzes.filter((q) => q.id === (data.quizzes.some((x) => x.id === viewTest) ? viewTest : data.quizzes[0]?.id)).map((q) => {
          const done = q.attempts.filter((a) => a.status !== "in_progress");
          const avg = done.length ? Math.round(done.reduce((s, a) => s + (a.total ? (a.score ?? 0) / a.total : 0), 0) * 100 / done.length) : null;
          return (
            <Panel key={q.id} title={q.title} icon={<BookCheck className="h-4 w-4" />}
              action={<span className={`rounded-full border px-2.5 py-0.5 text-xs ${q.status === "live" ? "border-accent/50 text-accent" : "border-border text-muted-foreground"}`}>{q.status === "live" ? "Open" : "Closed"}</span>}>
              {!!q.requests.length && <section aria-label="Test help and question reports" className="mb-4 border-b border-border pb-4">
                <h3 className="mb-2 flex items-center gap-2 font-semibold"><LifeBuoy className="h-4 w-4 text-warning" />Help &amp; question reports ({q.requests.length})</h3>
                <ul className="space-y-2">{[...q.requests.filter((r) => r.kind === "help"), ...q.requests.filter((r) => r.kind !== "help")].map((r) => <li key={r.id} className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3">
                  {r.kind === "help" ? <LifeBuoy className="mt-1 h-4 w-4 shrink-0 text-warning" /> : <Flag className="mt-1 h-4 w-4 shrink-0 text-warning" />}
                  <div className="min-w-0 flex-1 text-sm"><p className="break-words">{r.message}</p><time className="text-xs text-muted-foreground">{new Date(r.created_at).toLocaleString()}</time></div>
                  <Btn variant="danger" className="shrink-0 px-2.5 py-1 text-xs" title="Remove request" aria-label="Remove test request" disabled={busy} onClick={() => run(() => dismissRequest({ data: { ...cred, quizId: q.id, requestId: r.id } }), "Request removed.")}><Trash2 className="h-3.5 w-3.5" />Remove</Btn>
                </li>)}</ul>
              </section>}
              <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" aria-label={`Select ${q.title} for Excel`} checked={selected.includes(q.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, q.id] : selected.filter((id) => id !== q.id))} />Select for Excel</label>
              <div className="mb-3 text-xs text-muted-foreground">{q.subject} · Grade {q.sections.join(", ")}{q.selectedCount !== null ? ` · ${q.selectedCount} selected student(s)` : ""} · {q.count} Q · {q.marks} marks · {q.minutes} min · {new Date(q.createdAt).toLocaleString()}</div>
              {q.status === "live" && q.attempts.some((a) => a.status === "in_progress") && <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 p-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-primary"><Timer className="h-3.5 w-3.5" />Extra time for everyone writing</span>
                {QUIZ_EXTEND_MINUTES.map((m) => <Btn key={m} variant="ghost" className="px-2.5 py-1 text-xs" disabled={busy} onClick={() => run(() => extend({ data: { ...cred, quizId: q.id, studentCode: null, minutes: m } }), `+${m} minutes added for every student still writing.`)}>+{m} min</Btn>)}
              </div>}
              <div className="mb-3 flex flex-wrap gap-2">
                <Btn variant="ghost" className="py-1 text-xs" onClick={() => downloadQuizExcel([q])}><Download className="h-3.5 w-3.5" />Download Excel</Btn>
                {q.status === "live"
                  ? <Btn variant="ghost" className="py-1 text-xs" disabled={busy} onClick={() => run(() => act({ data: { ...cred, quizId: q.id, action: "close" } }), "Quiz closed. Unfinished students were submitted.")}><Square className="h-3.5 w-3.5" />Close quiz</Btn>
                  : <Btn variant="ghost" className="py-1 text-xs" disabled={busy} onClick={() => run(() => act({ data: { ...cred, quizId: q.id, action: "reopen" } }), "Quiz opened again.")}><RotateCcw className="h-3.5 w-3.5" />Open again</Btn>}
                {q.released
                  ? <Btn variant="ghost" className="py-1 text-xs" disabled={busy} onClick={() => run(() => act({ data: { ...cred, quizId: q.id, action: "hide" } }), "Results hidden from students.")}><EyeOff className="h-3.5 w-3.5" />Hide results</Btn>
                  : <Btn className="py-1 text-xs" disabled={busy} onClick={() => run(() => act({ data: { ...cred, quizId: q.id, action: "release" } }), "Results released. Students can see their score and the right answers.")}><Eye className="h-3.5 w-3.5" />Release results</Btn>}
                {confirmDel === q.id
                  ? <><Btn variant="danger" className="py-1 text-xs" disabled={busy} onClick={() => run(() => act({ data: { ...cred, quizId: q.id, action: "delete" } }), "Quiz deleted.")}>Yes, delete with its marks</Btn><Btn variant="ghost" className="py-1 text-xs" onClick={() => setConfirmDel(null)}>Cancel</Btn></>
                  : <Btn variant="danger" className="py-1 text-xs" onClick={() => setConfirmDel(q.id)}><Trash2 className="h-3.5 w-3.5" />Delete</Btn>}
                <span className="ml-auto self-center text-xs text-muted-foreground">{done.length} finished · {q.attempts.length - done.length} writing{avg !== null ? ` · average ${avg}%` : ""}</span>
              </div>
              {!!q.lateStudents.length && <div className="mb-4 border-y border-border py-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-warning">Late / unstarted students ({q.lateStudents.length})</h3>
                  {q.lateStudents.some((p) => !p.permitted) && (
                    <Btn variant="ghost" className="px-2.5 py-1 text-xs" disabled={busy} onClick={() => run(() => permitAll({ data: { ...cred, quizId: q.id } }), "All late students have been permitted to start the test.")}>
                      <UserCheck className="h-3.5 w-3.5" />Admit all late students
                    </Btn>
                  )}
                </div>
                <ul className="space-y-2">{q.lateStudents.map((p) => <li key={p.code} className="flex flex-wrap items-center gap-2 text-sm"><span className="min-w-0 flex-1 break-words">{p.name} · {p.section}</span>{p.permitted ? <span className="text-xs text-accent">Entry permitted</span> : <Btn variant="ghost" className="px-2 py-1 text-xs" disabled={busy} onClick={() => run(() => permit({ data: { ...cred, quizId: q.id, studentCode: p.code } }), `${p.name} can now start the test.`)}><UserCheck className="h-3.5 w-3.5" />Permit entry</Btn>}</li>)}</ul>
              </div>}
              <div className="overflow-x-auto"><table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-muted-foreground"><th className="p-2">#</th><th className="p-2">Student</th><th className="p-2">Sec</th><th className="p-2">Status</th><th className="p-2">Marks</th><th className="p-2">%</th><th className="p-2 text-right">Retake</th></tr></thead>
                <tbody>{q.attempts.map((a, i) => {
                  const pct = a.total ? Math.round((a.score ?? 0) * 100 / a.total) : null;
                  return <tr key={a.code} className="border-t border-border">
                    <td className="p-2 font-mono text-xs text-muted-foreground">{i + 1}</td>
                    <td className="p-2"><div className="break-words">{a.name}</div><div className="font-mono text-xs text-muted-foreground">{a.code}</div></td>
                    <td className="p-2">{a.section}</td>
                    <td className="p-2 text-xs">{a.status === "in_progress" ? <span className="flex flex-wrap items-center gap-1.5 text-primary">writing · {fmt(a.secondsLeft)} left · {a.violations} warn{q.status === "live" && QUIZ_EXTEND_MINUTES.map((m) => <Btn key={m} variant="ghost" className="px-1.5 py-0.5 text-[11px]" aria-label={`Add ${m} minutes for ${a.name}`} disabled={busy} onClick={() => run(() => extend({ data: { ...cred, quizId: q.id, studentCode: a.code, minutes: m } }), `+${m} minutes for ${a.name}.`)}>+{m}</Btn>)}</span>
                      : a.status === "blocked" ? <span className="flex flex-wrap items-center gap-2 text-destructive">blocked{q.status === "live" && <Btn variant="ghost" className="px-2 py-0.5 text-xs" disabled={busy} onClick={() => run(() => readmit({ data: { ...cred, quizId: q.id, studentCode: a.code } }), `${a.name} re-admitted with the time they had left.`)}><UserCheck className="h-3.5 w-3.5" />Re-admit</Btn>}</span>
                      : <span className="text-accent">submitted</span>}</td>
                    <td className="p-2 font-mono">{a.total ? `${a.score ?? 0}/${a.total}` : "—"}</td>
                    <td className={`p-2 font-semibold ${pct === null ? "" : pct >= 50 ? "text-accent" : "text-destructive"}`}>{pct ?? "—"}</td>
                    <td className="p-2 text-right">{q.status === "live" && a.status !== "in_progress" && (confirmRetake === `${q.id}:${a.code}`
                      ? <span className="flex justify-end gap-1"><Btn variant="danger" className="px-2 py-0.5 text-xs" disabled={busy} onClick={() => { setConfirmRetake(null); void run(() => retake({ data: { ...cred, quizId: q.id, studentCode: a.code } }), `${a.name}'s attempt was reset. They can sit the test again.`); }}>Reset</Btn><Btn variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setConfirmRetake(null)}>No</Btn></span>
                      : <button type="button" title="Allow retake" aria-label={`Allow ${a.name} to retake`} className="rounded-lg p-1.5 text-muted-foreground hover:bg-secondary hover:text-primary" onClick={() => setConfirmRetake(`${q.id}:${a.code}`)}><RotateCcw className="h-4 w-4" /></button>)}</td>
                  </tr>;
                })}</tbody>
              </table>{!q.attempts.length && <p className="py-4 text-center text-sm text-muted-foreground">No student has opened this quiz yet.</p>}</div>
              <div className="mt-3 border-t border-border pt-3">
                <button type="button" onClick={() => setOpenQs(openQs === q.id ? null : q.id)} className="flex w-full items-center gap-2 text-sm font-semibold"><Award className="h-4 w-4 text-primary" />Questions &amp; bonus marks{q.bonus.length ? <span className="rounded-full border border-accent/50 px-2 text-xs text-accent">{q.bonus.length} awarded</span> : null}<ChevronDown className={`ml-auto h-4 w-4 transition ${openQs === q.id ? "rotate-180" : ""}`} /></button>
                {openQs === q.id && <ol className="mt-3 space-y-2">{q.questions.map((x) => { const on = q.bonus.includes(x.id); return (
                  <li key={x.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-xl border p-2 ${on ? "border-accent/50 bg-accent/5" : "border-border"}`}>
                    <div className="min-w-0 text-sm"><div className="text-xs text-muted-foreground">Q{x.n} · {x.marks} mark(s) · key: {String.fromCharCode(65 + x.answer)} · {x.attempted ? `${x.right}/${x.attempted} right` : "no answers yet"}</div><div className="line-clamp-2 break-words"><MathText text={x.text} /></div></div>
                    <Btn variant={on ? "accent" : "ghost"} className="shrink-0 px-2 py-1 text-xs" disabled={busy} title={on ? "Remove the bonus" : "Give full marks for this question to everyone who sat the test"} onClick={() => run(() => award({ data: { ...cred, quizId: q.id, questionId: x.id, ...(on ? { undo: true } : {}) } }), on ? `Bonus removed from Q${x.n}; marks recalculated.` : `Full marks for Q${x.n} given to everyone who sat the test.`)}><Award className="h-3.5 w-3.5" />{on ? "Awarded" : "Award mark"}</Btn>
                  </li>
                ); })}</ol>}
              </div>
            </Panel>
          );
        })}
      </div>
    </div>
  );
}
