import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Activity, Search, Gauge, Smartphone, Monitor } from "lucide-react";
import { Panel, Btn } from "@/components/Shell";
import { PhonePermission } from "@/components/PhonePermission";
import { RoomCodes } from "@/components/RoomCodes";
import { adminLiveMonitor, adminSetConcurrency, adminApproveAction } from "@/lib/students.functions";
import { agoLabel, CONCURRENCY_LEVELS, syncPlan, matchesSection } from "@/lib/room-rules";

/** IT Admin: who is online, on which device/app version and when they were last heard from. */
export function LiveMonitor({ passcode }: { passcode: string }) {
  const fn = useServerFn(adminLiveMonitor);
  const setLevel = useServerFn(adminSetConcurrency);
  const approve = useServerFn(adminApproveAction);
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ["live-monitor"], queryFn: () => fn({ data: { passcode } }), refetchInterval: 5000 });
  const [section, setSection] = useState("all");
  const [q, setQ] = useState(""); const [only, setOnly] = useState<"all" | "online" | "offline">("all");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  if (error) return <p role="alert" className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load the monitor."}</p>;
  if (!data) return <p className="text-muted-foreground">Loading live monitor…</p>;
  const term = q.trim().toLowerCase().replace(/[\s-]/g, "");
  const time = Date.parse(data.now);
  const sectionStudents = data.students.filter((s) => matchesSection(s.section, section));
  const rows = sectionStudents
    .filter((s) => only === "all" || (only === "online" ? s.online : !s.online))
    .filter((s) => !term || `${s.code}${s.name}`.toLowerCase().replace(/[\s-]/g, "").includes(term))
    .sort((a, b) => Number(b.online) - Number(a.online) || (Date.parse(b.lastActive ?? "0") - Date.parse(a.lastActive ?? "0")));
  const online = sectionStudents.filter((s) => s.online).length;
  const plan = syncPlan(data.concurrency);
  return (
    <div className="space-y-4">
      <Panel title="Cohort scale & speed optimizer" icon={<Gauge className="h-4 w-4" />}>
        <p className="mb-3 text-xs text-muted-foreground">How many students will be online at once? For 60, 80 or All, exam phones sync every 25 s with random spacing instead of every 15 s, cutting server load by about 40% while live status stays accurate. Submissions always go first.</p>
        <div className="flex flex-wrap gap-2">
          {CONCURRENCY_LEVELS.map((l) => { const on = data.concurrency === l; return (
            <Btn key={String(l)} variant={on ? "primary" : "ghost"} className="px-4 py-1.5" disabled={busy} aria-pressed={on} onClick={async () => { setBusy(true); setErr(""); try { const { token } = await approve({ data: { passcode, action: "concurrency", target: String(l) } }); await setLevel({ data: { passcode, capability: token, level: l } }); await qc.invalidateQueries({ queryKey: ["live-monitor"] }); } catch (e) { setErr(e instanceof Error ? e.message : "Could not save."); } finally { setBusy(false); } }}>{l ?? "All"}</Btn>
          ); })}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Now: heartbeat every {plan.heartbeatMs / 1000} s with up to {plan.jitterMs / 1000} s random spacing.</p>
        {err && <p role="alert" className="mt-2 text-sm text-destructive">{err}</p>}
      </Panel>
      <RoomCodes auth={{ role: "it-admin", passcode }} />
      <PhonePermission passcode={passcode} students={data.students} />
      <Panel title={`Live sign-in monitor · ${online} online / ${sectionStudents.length}`} icon={<Activity className="h-4 w-4" />}>
        <div role="tablist" aria-label="Live student sections" className="mb-4 flex flex-wrap gap-2">
          {["all", ...new Set(data.students.map((s) => s.section))].sort((a, b) => a === "all" ? -1 : b === "all" ? 1 : a.localeCompare(b)).map((s) => <Btn key={s} role="tab" aria-selected={section === s} variant={section === s ? "primary" : "ghost"} onClick={() => setSection(s)}>{s === "all" ? "All sections" : s}</Btn>)}
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-xs"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" /><input aria-label="Search by student ID or name" className="field pl-9" placeholder="Student ID or name" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="flex gap-1 rounded-full border border-border bg-card backdrop-blur-xl p-1">
            {(["all", "online", "offline"] as const).map((k) => <Btn key={k} variant={only === k ? "primary" : "ghost"} onClick={() => setOnly(k)} className="px-3 py-1.5 text-xs capitalize" aria-pressed={only === k}>{k}</Btn>)}
          </div>
          <span className="ml-auto text-xs text-muted-foreground">Updates every 5 s</span>
        </div>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted-foreground"><th className="p-2">Status</th><th className="p-2">Student</th><th className="p-2">Sec</th><th className="p-2">Client</th><th className="p-2">Last active</th></tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.code} className="border-t border-border transition-colors hover:bg-primary/5">
              <td className="p-2"><span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs ${s.online ? "border-accent/50 text-accent" : "border-border text-muted-foreground"}`}><span className={`h-2 w-2 rounded-full ${s.online ? "bg-accent" : "bg-muted-foreground/50"}`} />{s.online ? (s.inExam ? "In exam" : "Online") : s.signedIn ? "Idle" : "Offline"}</span></td>
              <td className="p-2"><div className="break-words">{s.name}</div><div className="font-mono text-xs text-muted-foreground">{s.code}</div></td>
              <td className="p-2">{s.section}</td>
              <td className="p-2 text-xs">{s.client ? <span className="inline-flex items-center gap-1">{/App/.test(s.client) || /Mobile/.test(s.client) ? <Smartphone className="h-3.5 w-3.5" /> : <Monitor className="h-3.5 w-3.5" />}{s.client}</span> : <span className="text-muted-foreground">—</span>}{s.webAccess && <span className="ml-1 rounded-full border border-warning/50 px-1.5 text-[11px] text-warning">web unlock</span>}</td>
              <td className="p-2 font-mono text-xs">{agoLabel(s.lastActive, time)}</td>
            </tr>
          ))}</tbody>
        </table>{!rows.length && <p className="py-6 text-center text-sm text-muted-foreground">No matching students.</p>}</div>
      </Panel>
    </div>
  );
}
