/** Short-lived, single-purpose IT Admin approvals: a signed token naming the action, its target and an expiry. */
export const ADMIN_ACTIONS = ["reset-face", "staff-visibility", "concurrency", "upload-teachers", "delete-person", "edit-student", "reset-result-pin", "reset-staff-password", "bot-settings", "bot-unlink", "bot-remove-help"] as const;
export type AdminAction = (typeof ADMIN_ACTIONS)[number];
export const CAPABILITY_TTL_MS = 2 * 60_000;

async function sign(secret: string, payload: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`bh-admin-cap:${payload}`)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function issueCapability(secret: string, action: AdminAction, target: string, now = Date.now()) {
  const exp = now + CAPABILITY_TTL_MS;
  return `${exp}.${await sign(secret, `${action}|${target}|${exp}`)}`;
}

export async function verifyCapability(secret: string, token: string, action: AdminAction, target: string, now = Date.now()) {
  const [expStr, sig] = token.split(".");
  const exp = Number(expStr);
  if (!sig || !Number.isFinite(exp) || exp < now || exp > now + CAPABILITY_TTL_MS) return false;
  return sig === (await sign(secret, `${action}|${target}|${exp}`));
}
