import * as XLSX from "xlsx";

export type MarksCategory = "all" | "exam" | "quiz" | "manual";

/** Keep table totals and Excel selection scoped to the same visible category. */
export function marksColumnsFor<T extends { kind: Exclude<MarksCategory, "all"> }>(columns: T[], category: MarksCategory) {
  return columns.filter((column) => category === "all" || column.kind === category);
}

export type RoundFilter = "all" | number;
/** Rounds that have Director exam marks, oldest first, for the [All Rounds] [Round 1] … selector. */
export function marksRounds<T extends { round?: number | undefined }>(columns: T[]) {
  return [...new Set(columns.map((c) => c.round).filter((r): r is number => typeof r === "number"))].sort((a, b) => a - b);
}
/** A chosen round keeps only that round's Director exam columns, so the table, totals and Excel all match it. */
export function marksColumnsForRound<T extends { kind: Exclude<MarksCategory, "all">; round?: number | undefined }>(columns: T[], category: MarksCategory, round: RoundFilter) {
  const inCategory = marksColumnsFor(columns, category);
  return round === "all" ? inCategory : inCategory.filter((c) => c.kind === "exam" && c.round === round);
}

type Attempt = { code: string; name: string; section: string; status: string; score: number | null; total: number | null; submittedAt: string | null };
export type ExportQuiz = { id: string; title: string; subject: string; createdAt: string; marks: number; attempts: Attempt[] };

export function quizWorkbook(quizzes: ExportQuiz[]) {
  const workbook = XLSX.utils.book_new();
  const students = new Map<string, { code: string; name: string; section: string }>();
  for (const quiz of quizzes) for (const a of quiz.attempts) students.set(a.code, a);
  const summary = [...students.values()].sort((a, b) => a.name.localeCompare(b.name)).map((a) => {
    const marks = quizzes.map((q) => { const attempt = q.attempts.find((x) => x.code === a.code); return attempt?.status === "submitted" ? attempt.score ?? null : null; });
    const t = totalsFor(marks, quizzes.map((q) => q.marks));
    return [a.code, a.name, a.section, ...marks.map((m) => m ?? ""), t.total, t.average ?? ""];
  });
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ["Student ID", "Full name", "Section", ...quizzes.map((q) => `${q.title} (${q.marks})`), "Total", "Average %"], ...summary,
  ]), "Selected tests summary");
  quizzes.forEach((q, i) => {
    const rows = q.attempts.map((a) => [a.code, a.name, a.section, a.status === "submitted" ? a.score ?? "" : "", q.marks,
      a.status === "submitted" && a.total ? Math.round((a.score ?? 0) * 100 / a.total) : "", a.status, a.submittedAt ?? ""]);
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      [q.title, q.subject, q.createdAt],
      ["Student ID", "Full name", "Section", "Score", "Total", "Percentage", "Status", "Completed at"], ...rows,
    ]), `Test ${i + 1}`);
  });
  return workbook;
}

export function downloadQuizExcel(quizzes: ExportQuiz[]) {
  if (!quizzes.length) return;
  const bytes = XLSX.write(quizWorkbook(quizzes), { type: "array", bookType: "xlsx" });
  const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "BHSSS-class-test-results.xlsx";
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
/** Total and average percentage across the tests a student has a mark for (missing marks are skipped). */
export function totalsFor(marks: (number | null | undefined)[], maxes: number[]) {
  let got = 0, max = 0;
  marks.forEach((m, i) => { if (typeof m === "number") { got += m; max += maxes[i] ?? 0; } });
  return { total: got, outOf: max, average: max ? Math.round((got * 100) / max) : null };
}

export type MarksExport = { columns: { label: string; title: string; max: number }[]; rows: { code: string; name: string; section: string; marks: (number | null)[] }[] };
/** One consolidated sheet: ID, name, section, each chosen test's mark, then total and average. */
export function marksWorkbook(m: MarksExport) {
  const wb = XLSX.utils.book_new();
  const maxes = m.columns.map((c) => c.max);
  const head = ["Student ID", "Full name", "Section", ...m.columns.map((c) => `${c.label} · ${c.title} (${c.max})`), "Total", "Out of", "Average %"];
  const body = m.rows.map((r) => { const t = totalsFor(r.marks, maxes); return [r.code, r.name, r.section, ...r.marks.map((x) => x ?? ""), t.total, t.outOf, t.average ?? ""]; });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head, ...body]), "Marks");
  return wb;
}
export function downloadMarksExcel(m: MarksExport, name = "BHSSS-marks.xlsx") {
  const bytes = XLSX.write(marksWorkbook(m), { type: "array", bookType: "xlsx" });
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a"); link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
