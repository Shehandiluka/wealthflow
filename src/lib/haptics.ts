// Native taps on iPhone; nothing on the web.
import { Capacitor, registerPlugin } from "@capacitor/core";

type Kind = "light" | "medium" | "select" | "success" | "warning" | "error";
const Haptics = registerPlugin<{ play(o: { kind: Kind }): Promise<void> }>("WFHaptics");

export function haptic(kind: Kind = "light") {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("WFHaptics")) return;
  void Haptics.play({ kind }).catch(() => undefined);
}
