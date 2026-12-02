import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Server, Power, Activity, Database, Cable, Terminal } from "lucide-react";
import { Panel, Btn } from "@/components/Shell";
import { adminServerControl, adminSetTraffic } from "@/lib/students.functions";

function uptime(fromIso: string | null, nowMs: number) {
  if (!fromIso) return "—";
  let s = Math.max(0, Math.floor((nowMs - Date.parse(fromIso)) / 1000));
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60); s %= 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d ? `${d}d ` : ""}${pad(h)}:${pad(m)}:${pad(s)}`;
}
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour12: false });

/** IT Admin: live server health, recent student requests and the master traffic switch. */
export function ServerControl({ passcode }: { passcode: string }) {
  const fn = useServerFn(adminServerControl);
  const setTraffic = useServerFn(adminSetTraffic);
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ["server-control"], queryFn: () => fn({ data: { passcode } }), refetchInterval: 5000 });
  const [tick, setTick] = useState(() => Date.now());
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  useEffect(() => { const t = setInterval(() => setTick(Date.now()), 1000); return () => clearInterval(t); }, []);
  if (error) return <p role="alert" className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load server status."}</p>;
  if (!data) return <p className="text-muted-foreground">Loading server status…</p>;
  // Keep the uptime counter smooth between refreshes by offsetting the server clock.
  const skew = Date.parse(data.now) - Date.now();
  const pool = Math.min(100, Math.round((data.connections / data.poolSize) * 100));
  const metrics = [
    { label: "Uptime", value: uptime(data.startedAt, tick + skew), icon: Activity },
    { label: "Database transactions", value: data.transactions.toLocaleString(), icon: Database },
    { label: "Active connections", value: `${data.activeConnections} / ${data.connections}`, icon: Cable },
    { label: "Connection pool", value: `${data.connections} of ${data.poolSize} · ${pool}%`, icon: Server },
  ];
  const flip = async (paused: boolean) => {
    if (paused && !confirm("Pause exam server traffic? Student devices stop syncing and keep answers on the device until you turn it back on.")) return;
    setBusy(true); setErr("");
    try { await setTraffic({ data: { passcode, paused } }); await qc.invalidateQueries({ queryKey: ["server-control"] }); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not change the switch."); }
    finally { setBusy(false); }
  };
  return (
    <Panel title="Server Control & Traffic Gate" icon={<Server className="h-4 w-4" />}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {metrics.map((m) => <div key={m.label} className="rounded-xl border border-border bg-secondary/30 p-3">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><m.icon className="h-3.5 w-3.5 text-primary" />{m.label}</div>
          <div className="mt-1 font-mono text-lg font-semibold terminal-glow">{m.value}</div>
        </div>)}
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary" aria-label={`Connection pool ${pool}% used`}><div className={`h-full rounded-full ${pool > 80 ? "bg-destructive" : pool > 50 ? "bg-warning" : "bg-accent"}`} style={{ width: `${pool}%` }} /></div>

      <div className={`mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border p-4 ${data.trafficPaused ? "border-warning/50 bg-warning/10" : "border-accent/40 bg-accent/5"}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold"><Power className={`h-4 w-4 ${data.trafficPaused ? "text-warning" : "text-accent"}`} />Master traffic switch · {data.trafficPaused ? "OFF" : "ON"}</div>
          <p className="mt-1 text-xs text-muted-foreground">{data.trafficPaused
            ? "Devices see “Exam server traffic paused by Admin — continue working offline”. They keep answers on the device and check back about once a minute."
            : "Devices send normal heartbeats. Turning it back on lets them flush their saved answers with staggered timing."}</p>
        </div>
        <div className="flex shrink-0 gap-1 rounded-full border border-border bg-secondary/50 p-1" role="group" aria-label="Master traffic switch">
          <Btn variant={data.trafficPaused ? "ghost" : "accent"} className="px-4 py-1.5 text-xs" aria-pressed={!data.trafficPaused} disabled={busy || !data.trafficPaused} onClick={() => flip(false)}>ON</Btn>
          <Btn variant={data.trafficPaused ? "danger" : "ghost"} className="px-4 py-1.5 text-xs" aria-pressed={data.trafficPaused} disabled={busy || data.trafficPaused} onClick={() => flip(true)}>OFF</Btn>
        </div>
      </div>
      {err && <p role="alert" className="mt-2 text-sm text-destructive">{err}</p>}

      <div className="mt-4">
        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><Terminal className="h-3.5 w-3.5 text-primary" />Request stream</div>
        <div className="terminal max-h-72 overflow-y-auto p-3" aria-label="Recent student requests">
          {data.stream.length ? data.stream.map((r, i) => <div key={`${r.code}-${r.path}-${i}`} className="whitespace-nowrap terminal-glow">
            <span className="text-muted-foreground">[{clock(r.at)}]</span> ⇄ POST {r.path} <span className="text-accent">●</span> {r.section ? `${r.section}/` : ""}{r.code} <span className="text-accent">[200 OK]</span>
          </div>) : <div className="text-muted-foreground">No student requests yet.</div>}
        </div>
      </div>
    </Panel>
  );
}
