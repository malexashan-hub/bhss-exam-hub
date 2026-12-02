import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { DoorOpen, Copy, RefreshCw, Check } from "lucide-react";
import { Panel, Btn } from "@/components/Shell";
import { staffRoomCodes } from "@/lib/exam.functions";

export type StaffAuth = { role: "director"; passcode: string } | { role: "it-admin"; passcode: string } | { role: "teacher"; passcode: string; teacherId: string };

/** IT Admin room codes, checked before a new exam/test attempt starts. */
export function RoomCodes({ auth }: { auth: StaffAuth }) {
  const fn = useServerFn(staffRoomCodes);
  const qc = useQueryClient();
  const key = ["room-codes", auth.role];
  const { data, error } = useQuery({ queryKey: key, queryFn: () => fn({ data: { auth } }), refetchInterval: 30000 });
  const [busy, setBusy] = useState(""); const [copied, setCopied] = useState(""); const [err, setErr] = useState("");
  const regen = async (section: string) => {
    setBusy(section); setErr("");
    try { const r = await fn({ data: { auth, regenerate: section } }); qc.setQueryData(key, r); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not regenerate."); } finally { setBusy(""); }
  };
  const copy = async (section: string, code: string) => {
    try { await navigator.clipboard.writeText(code); setCopied(section); setTimeout(() => setCopied(""), 1500); } catch { setErr("Copy is blocked on this device — read the code from the screen."); }
  };
  return (
    <Panel title="Room access codes" icon={<DoorOpen className="h-4 w-4" />}
      action={<Btn variant="ghost" className="px-2.5 py-1 text-xs" disabled={!!busy || !data} onClick={() => regen("all")}><RefreshCw className={`h-3.5 w-3.5 ${busy === "all" ? "animate-spin" : ""}`} />New codes for all</Btn>}>
      <p className="mb-3 text-xs text-muted-foreground">Students enter their section’s code only when starting an open exam or class test. A 12A student cannot enter with the 12B or 12C code.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load the codes."}</p>}
      {err && <p role="alert" className="mb-2 text-sm text-destructive">{err}</p>}
      {!data && !error && <p className="text-sm text-muted-foreground">Loading codes…</p>}
      {data && <div className="grid gap-2 sm:grid-cols-3">
        {data.codes.map((c) => (
          <div key={c.section} className="rounded-xl border border-border bg-secondary/40 p-3">
            <div className="text-xs text-muted-foreground">Section {c.section}</div>
            <div className="my-1 font-mono text-2xl font-bold tracking-[0.3em] text-primary">{c.code || "----"}</div>
            <div className="flex gap-1.5">
              <Btn variant="ghost" className="flex-1 px-2 py-1 text-xs" aria-label={`Copy ${c.section} code`} onClick={() => copy(c.section, c.code)}>{copied === c.section ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copied === c.section ? "Copied" : "Copy"}</Btn>
              <Btn variant="ghost" className="flex-1 px-2 py-1 text-xs" aria-label={`Regenerate ${c.section} code`} disabled={!!busy} onClick={() => regen(c.section)}><RefreshCw className={`h-3.5 w-3.5 ${busy === c.section ? "animate-spin" : ""}`} />New</Btn>
            </div>
          </div>
        ))}
      </div>}
    </Panel>
  );
}
