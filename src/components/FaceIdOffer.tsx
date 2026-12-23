import { useEffect, useState } from "react";
import { ScanFace } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { biometricLabel, biometricMessage, biometricStatus, biometricType, enableBiometric, type BioType } from "@/lib/biometric";
import { haptic } from "@/lib/haptics";
import { Button } from "@/components/ui/button";
import { ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader, ResponsiveDialogTitle } from "@/components/ui/responsive-dialog";

const askedKey = (id: string) => `wf-faceid-offered-${id}`;

/** Once, after unlocking with the PIN on an iPhone with Face ID: "Use Face ID next time?" */
export function FaceIdOffer() {
  const { user } = useAuth();
  const [type, setType] = useState<BioType | null>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    try {
      if (localStorage.getItem(askedKey(user.id))) return;
    } catch {
      return;
    }
    let cancelled = false;
    void (async () => {
      const t = await biometricType();
      if (!t || cancelled) return;
      const st = await biometricStatus(user.id);
      if (st.enabled || cancelled) return;
      setType(t);
      setOpen(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const close = () => {
    if (user) {
      try {
        localStorage.setItem(askedKey(user.id), "1");
      } catch {
        /* ignore */
      }
    }
    setOpen(false);
  };

  const turnOn = async () => {
    if (!user) return;
    setBusy(true);
    const r = await enableBiometric(user.id, biometricLabel(type));
    setBusy(false);
    if (r.ok) {
      haptic("success");
      close();
    } else {
      setNote(biometricMessage(r.code, biometricLabel(type)));
    }
  };

  if (!type) return null;
  const label = biometricLabel(type);
  return (
    <ResponsiveDialog open={open} onOpenChange={(o) => !o && close()}>
      <ResponsiveDialogContent className="glass-card border-glass-border">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>Use {label} next time?</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <div className="space-y-4 text-center">
          <ScanFace className="h-12 w-12 mx-auto text-primary" />
          <p className="text-sm text-muted-foreground">
            Open WealthFlow with {label} instead of typing your PIN. Your PIN still works, and you can turn this off in Settings.
          </p>
          {note && <p className="text-xs text-destructive" role="alert">{note}</p>}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" className="h-11" onClick={close}>Not now</Button>
            <Button className="h-11" disabled={busy} onClick={() => void turnOn()}>Turn on {label}</Button>
          </div>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
