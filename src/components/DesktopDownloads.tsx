import { Monitor } from "lucide-react";
import { DESKTOP_APPS } from "@/lib/desktop-apps";

/** Computer download buttons for the BHSSS Exam desktop app; `only` limits them to one system. */
export function DesktopDownloads({ only }: { only?: "windows" | "mac" | "linux" }) {
  const apps = DESKTOP_APPS.filter((a) => !only || a.os === only);
  return (
    <div className="space-y-2 rounded-xl border border-border bg-secondary/40 p-3 text-left">
      <div className="flex items-center gap-1.5 text-sm font-semibold"><Monitor className="h-4 w-4 text-primary" />Computer app (laptop / PC)</div>
      <div className="grid gap-2 sm:grid-cols-2">
        {apps.map((a) => (
          <a key={a.url} href={a.url} download={a.file} className="inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-background/40 px-3 py-2 text-sm font-semibold transition hover:bg-secondary">
            <Monitor className="h-4 w-4 shrink-0" />{a.label}
          </a>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Unzip, then open <b>BHSSS-Exam</b>. Windows may say “unknown publisher”: choose More info → Run anyway. On Linux, run <span className="font-mono">./BHSSS-Exam</span> inside the folder.</p>
    </div>
  );
}
