// Face ID / Touch ID unlock (iPhone app only). The choice is kept on this
// device; the PIN always still works.
import { Capacitor, registerPlugin } from "@capacitor/core";

interface BiometricPlugin {
  check(): Promise<{ available: boolean; type: "faceId" | "touchId" | "none" }>;
  authenticate(o: { reason: string }): Promise<{ ok: boolean; error?: string }>;
}
const Biometric = registerPlugin<BiometricPlugin>("Biometric");

const key = (userId: string) => `wf-biometric-${userId}`;

export async function biometricType(): Promise<"faceId" | "touchId" | null> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("Biometric")) return null;
  try {
    const r = await Biometric.check();
    return r.available && r.type !== "none" ? r.type : null;
  } catch {
    return null;
  }
}

export const biometricLabel = (t: "faceId" | "touchId" | null) => (t === "touchId" ? "Touch ID" : "Face ID");

export function biometricEnabled(userId: string) {
  try {
    return localStorage.getItem(key(userId)) === "1";
  } catch {
    return false;
  }
}

export function setBiometricEnabled(userId: string, on: boolean) {
  try {
    if (on) localStorage.setItem(key(userId), "1");
    else localStorage.removeItem(key(userId));
  } catch {
    /* ignore */
  }
}

export async function biometricUnlock(reason = "Unlock WealthFlow"): Promise<boolean> {
  try {
    return (await Biometric.authenticate({ reason })).ok;
  } catch {
    return false;
  }
}
