import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { KeyRound, Copy, ShieldOff, RefreshCw } from "lucide-react";
import { Panel, Btn } from "@/components/Shell";
import { adminIssueWebPermission } from "@/lib/exam.functions";

export function PhonePermission({ passcode, students }: { passcode: string; students: { code: string; name: string; section: string }[] }) {
  const issue = useServerFn(adminIssueWebPermission);
  const [studentId, setStudentId] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof adminIssueWebPermission>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const run = async (revoke = false) => {
    setBusy(true); setError(""); setCopied(false); setResult(null);
    try { setResult(await issue({ data: { passcode, studentId, revoke } })); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not update permission."); }
    finally { setBusy(false); }
  };
  return <Panel title="Phone web permission" icon={<KeyRound className="h-4 w-4" />}>
    <div className="flex flex-wrap items-end gap-3">
      <label className="min-w-0 flex-1 text-xs text-muted-foreground">Student
        <select aria-label="Phone permission student" className="field mt-1" value={studentId} onChange={(e) => { setStudentId(e.target.value); setResult(null); setError(""); }}>
          <option value="">Select a student</option>
          {students.map((s) => <option key={s.code} value={s.code}>{s.section} · {s.name} · {s.code}</option>)}
        </select>
      </label>
      <Btn disabled={!studentId || busy} onClick={() => run()}><RefreshCw className="h-4 w-4" />Generate code</Btn>
      <Btn variant="ghost" disabled={!studentId || busy} onClick={() => run(true)} title="Revoke phone web permission"><ShieldOff className="h-4 w-4" />Revoke</Btn>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
    {result && <div role="status" className="mt-4 border-t border-border pt-3">
      <p className="text-sm font-semibold">{result.name}</p>
      {result.code ? <>
        <div className="mt-2 flex items-center gap-3"><strong className="font-mono text-3xl text-primary">{result.code}</strong><Btn variant="ghost" title="Copy permission code" aria-label="Copy permission code" onClick={async () => { try { await navigator.clipboard.writeText(result.code ?? ""); setCopied(true); } catch { setError("Read the code from the screen; copying is unavailable."); } }}><Copy className="h-4 w-4" />{copied ? "Copied" : "Copy"}</Btn></div>
        <p className="mt-2 text-xs text-muted-foreground">One use for this student · valid for 30 minutes · phone web access lasts 6 hours after use.</p>
      </> : <p className="mt-2 text-sm text-accent">Phone web permission revoked.</p>}
    </div>}
  </Panel>;
}