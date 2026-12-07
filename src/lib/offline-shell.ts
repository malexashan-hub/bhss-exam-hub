/** App-shell caching is published-only; never cache RPCs, results or private media. */
export function offlineShellAllowed(host: string, production: boolean, framed: boolean, disabled: boolean): boolean {
  host = host.toLowerCase();
  if (!production || framed || disabled) return false;
  const platform = /\.(lovable\.app|gpt-eng\.com|gptengineer\.run)$/.test(host);
  const first = host.split(".")[0] ?? "";
  if (platform && (/^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/.test(first) || /^project--.+-dev$/.test(first))) return false;
  return !/(^|\.)(lovableproject\.com|lovableproject-dev\.com|beta\.lovable\.dev)$/.test(host);
}
export async function prepareOfflineShell() {
  if (!("serviceWorker" in navigator)) return;
  const allowed = offlineShellAllowed(location.hostname, import.meta.env.PROD, window.self !== window.top, new URLSearchParams(location.search).get("sw") === "off");
  if (!allowed) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.filter((r) => [r.active, r.waiting, r.installing].some((w) => w && new URL(w.scriptURL).pathname === "/sw.js")).map((r) => r.unregister()));
    return;
  }
  const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  if (location.pathname === "/student") {
    const cache = await caches.open(`workbox-runtime-${registration.scope}`);
    if (!(await cache.match("/student"))) await cache.add("/student").catch(() => {});
  }
}