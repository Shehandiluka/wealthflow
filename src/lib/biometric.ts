// Face ID / Touch ID unlock (iPhone app only), through the native
// BiometricPlugin (Apple LocalAuthentication). This only replaces typing the
// PIN on this device; signing in to the account is still done by Supabase.
import { Capacitor, registerPlugin } from "@capacitor/core";

export type BioType = "faceId" | "touchId";
export type BioCode = "" | "cancel" | "fallback" | "lockout" | "notEnrolled" | "notAvailable" | "passcodeNotSet" | "failed";

interface BiometricPlugin {
  check(): Promise<{ available: boolean; type: BioType | "none"; reason: BioCode }>;
  authenticate(o: { reason: string; allowPasscode?: boolean }): Promise<{ ok: boolean; code: BioCode }>;
  status(o: { userId: string }): Promise<{ enabled: boolean; changed: boolean }>;
  enable(o: { userId: string; reason?: string }): Promise<{ ok: boolean; code: BioCode }>;
  disable(o: { userId: string }): Promise<void>;
}
const Biometric = registerPlugin<BiometricPlugin>("Biometric");

const native = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("Biometric");

export async function biometricType(): Promise<BioType | null> {
  if (!native()) return null;
  try {
    const r = await Biometric.check();
    return r.available && r.type !== "none" ? r.type : null;
  } catch {
    return null;
  }
}

export const biometricLabel = (t: BioType | null) => (t === "touchId" ? "Touch ID" : "Face ID");

/** Is the lock on for this user? `changed` = faces were added/removed, so it was switched off. */
export async function biometricStatus(userId: string): Promise<{ enabled: boolean; changed: boolean }> {
  if (!native()) return { enabled: false, changed: false };
  try {
    return await Biometric.status({ userId });
  } catch {
    return { enabled: false, changed: false };
  }
}

/** Shows Face ID; the iPhone passcode is offered if Face ID can't be used. */
export async function biometricUnlock(reason = "Unlock WealthFlow"): Promise<{ ok: boolean; code: BioCode }> {
  if (!native()) return { ok: false, code: "notAvailable" };
  try {
    return await Biometric.authenticate({ reason, allowPasscode: true });
  } catch {
    return { ok: false, code: "failed" };
  }
}

export async function enableBiometric(userId: string, label = "Face ID") {
  if (!native()) return { ok: false, code: "notAvailable" as BioCode };
  try {
    return await Biometric.enable({ userId, reason: `Turn on ${label} for WealthFlow` });
  } catch {
    return { ok: false, code: "failed" as BioCode };
  }
}

export async function disableBiometric(userId: string) {
  if (!native()) return;
  try {
    await Biometric.disable({ userId });
  } catch {
    /* ignore */
  }
}

/** A short, plain explanation for each way Face ID can fail. */
export function biometricMessage(code: BioCode, label = "Face ID"): string | null {
  switch (code) {
    case "":
    case "cancel":
    case "fallback":
      return null;
    case "lockout":
      return `${label} is locked after too many tries. Unlock your iPhone with its passcode, or use your PIN.`;
    case "notEnrolled":
      return `${label} isn't set up on this iPhone. Set it up in iPhone Settings, or use your PIN.`;
    case "passcodeNotSet":
      return `This iPhone has no passcode, so ${label} can't be used. Use your PIN.`;
    case "notAvailable":
      return `${label} isn't available right now. Use your PIN.`;
    default:
      return `${label} didn't recognise you. Try again or use your PIN.`;
  }
}

// ---------- when to lock again after leaving the app ----------

export type LockAfter = "immediately" | "1m" | "5m" | "15m";
export const LOCK_AFTER_MS: Record<LockAfter, number> = { immediately: 0, "1m": 60_000, "5m": 300_000, "15m": 900_000 };
const lockKey = (userId: string) => `wf-lock-after-${userId}`;

/** Default: 1 minute in the iPhone app, 15 minutes in a browser tab. */
export function getLockAfter(userId: string | undefined): LockAfter {
  const fallback: LockAfter = Capacitor.isNativePlatform() ? "1m" : "15m";
  try {
    const v = userId ? (localStorage.getItem(lockKey(userId)) as LockAfter | null) : null;
    return v && v in LOCK_AFTER_MS ? v : fallback;
  } catch {
    return fallback;
  }
}
export function setLockAfter(userId: string, v: LockAfter) {
  try {
    localStorage.setItem(lockKey(userId), v);
  } catch {
    /* ignore */
  }
}

// Old builds kept an on/off flag in localStorage; it's moved into the iPhone keychain now.
export function legacyBiometricFlag(userId: string) {
  try {
    const k = `wf-biometric-${userId}`;
    const on = localStorage.getItem(k) === "1";
    localStorage.removeItem(k);
    return on;
  } catch {
    return false;
  }
}
