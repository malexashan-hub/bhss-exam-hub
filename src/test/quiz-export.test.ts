import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { quizWorkbook, marksWorkbook, totalsFor, marksColumnsFor, type ExportQuiz } from "../lib/quiz-export";

const test1: ExportQuiz = { id: "1", title: "Test 1", subject: "Mathematics", createdAt: "2026-11-28", marks: 20,
  attempts: [{ code: "BH-12A-01", name: "Student One", section: "12A", status: "submitted", score: 18, total: 20, submittedAt: "2026-11-28T06:30:00Z" }] };
const test2: ExportQuiz = { ...test1, id: "2", title: "Test 2", attempts: [{ ...test1.attempts[0] as NonNullable<typeof test1.attempts[number]>, score: 15 }] };

describe("selected class-test Excel export", () => {
  it("exports only the selected test", () => {
    const wb = quizWorkbook([test2]);
    const summary = wb.Sheets["Selected tests summary"];
    if (!summary) throw new Error("Missing summary");
    expect(XLSX.utils.sheet_to_json(summary, { header: 1 })).toEqual([
      ["Student ID", "Full name", "Section", "Test 2 (20)", "Total", "Average %"], ["BH-12A-01", "Student One", "12A", 15, 15, 75],
    ]);
    expect(wb.SheetNames).toEqual(["Selected tests summary", "Test 1"]);
  });
  it("combines Test 1 and Test 2 side by side and produces a readable xlsx", () => {
    const bytes = XLSX.write(quizWorkbook([test1, test2]), { type: "array", bookType: "xlsx" });
    const wb = XLSX.read(bytes, { type: "array" });
    const summary = wb.Sheets["Selected tests summary"];
    if (!summary) throw new Error("Missing summary");
    expect(XLSX.utils.sheet_to_json(summary, { header: 1 })[1]).toEqual(["BH-12A-01", "Student One", "12A", 18, 15, 33, 83]);
  });
  it("does not report unfinished marks as final results", () => {
    const wb = quizWorkbook([{ ...test1, attempts: test1.attempts.map((a) => ({ ...a, status: "in_progress", score: null })) }]);
    const summary = wb.Sheets["Selected tests summary"];
    if (!summary) throw new Error("Missing summary");
    const rows = XLSX.utils.sheet_to_json<unknown[]>(summary, { header: 1 });
    expect(rows[1]?.[3]).toBe("");
  });
});
describe("unified marks export", () => {
  const columns = [
    { key: "exam", kind: "exam" as const, label: "Round 1", title: "Official", max: 100, mark: 80 },
    { key: "quiz", kind: "quiz" as const, label: "Quiz 1", title: "Pop quiz", max: 10, mark: 2 },
    { key: "manual", kind: "manual" as const, label: "Test 1", title: "Paper test", max: 20, mark: 15 },
  ];
  it("keeps class quizzes and manual tests out of Director exam totals", () => {
    const visible = marksColumnsFor(columns, "exam");
    expect(visible.map((c) => c.key)).toEqual(["exam"]);
    expect(totalsFor(visible.map((c) => c.mark), visible.map((c) => c.max))).toEqual({ total: 80, outOf: 100, average: 80 });
  });
  it("shows class quiz marks separately", () => {
    expect(marksColumnsFor(columns, "quiz").map((c) => c.key)).toEqual(["quiz"]);
  });
  it("shows manual tests separately", () => {
    expect(marksColumnsFor(columns, "manual").map((c) => c.key)).toEqual(["manual"]);
  });
  it("retains the optional complete marks view", () => {
    expect(marksColumnsFor(columns, "all").map((c) => c.key)).toEqual(["exam", "quiz", "manual"]);
  });
  it("exports only the current category even if another category was selected earlier", () => {
    const picked = ["exam", "quiz"];
    const visible = marksColumnsFor(columns, "exam").filter((c) => picked.includes(c.key));
    const wb = marksWorkbook({ columns: visible, rows: [{ code: "BH-12A-01", name: "Student One", section: "12A", marks: visible.map((c) => c.mark) }] });
    const sheet = wb.Sheets["Marks"]; if (!sheet) throw new Error("Missing sheet");
    expect(XLSX.utils.sheet_to_json(sheet, { header: 1 })[1]).toEqual(["BH-12A-01", "Student One", "12A", 80, 80, 100, 80]);
  });
  it("adds total and average over the tests a student has marks for", () => {
    expect(totalsFor([8, null, 15], [10, 10, 20])).toEqual({ total: 23, outOf: 30, average: 77 });
  });
  it("writes one consolidated sheet with each selected test", () => {
    const wb = marksWorkbook({ columns: [{ label: "Test 1", title: "Quiz", max: 10 }, { label: "Test 2", title: "Lab", max: 20 }], rows: [{ code: "BH-12A-01", name: "Student One", section: "12A", marks: [8, 15] }] });
    const sheet = wb.Sheets["Marks"]; if (!sheet) throw new Error("Missing sheet");
    expect(XLSX.utils.sheet_to_json(sheet, { header: 1 })[1]).toEqual(["BH-12A-01", "Student One", "12A", 8, 15, 23, 30, 77]);
  });
});
