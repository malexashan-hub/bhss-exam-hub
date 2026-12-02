/** One phone or browser belongs to one student: the first student who signs in binds it. */
export const DEVICE_BINDING_KEY = "bh_bound_student_id";
export type DeviceBinding = { id: string; name: string; boundAt: string };

/** Returns the block message when `binding` belongs to a different student and IT Admin has not cleared it since. */
export function deviceBindingBlock(binding: DeviceBinding | null | undefined, signingInId: string, resetAt: string | null | undefined): string | null {
  if (!binding?.id) return null;
  if (binding.id.toUpperCase() === signingInId.trim().toUpperCase()) return null;
  if (resetAt && Date.parse(resetAt) >= Date.parse(binding.boundAt)) return null;
  return `This device is registered to ${binding.name || binding.id} (${binding.id}). You cannot sign in with a different account on this device.`;
}

export function readDeviceBinding(): DeviceBinding | null {
  try {
    const raw = localStorage.getItem(DEVICE_BINDING_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<DeviceBinding>;
    return v && typeof v.id === "string" && typeof v.boundAt === "string" ? { id: v.id, name: v.name ?? "", boundAt: v.boundAt } : null;
  } catch { return null; }
}
export function writeDeviceBinding(id: string, name: string) {
  try { localStorage.setItem(DEVICE_BINDING_KEY, JSON.stringify({ id: id.toUpperCase(), name, boundAt: new Date().toISOString() })); } catch { /* storage blocked */ }
}
