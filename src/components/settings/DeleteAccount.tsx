import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { disableBiometric } from "@/lib/biometric";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader, ResponsiveDialogTitle } from "@/components/ui/responsive-dialog";

/** Settings → Delete account: removes the account and everything in it, for good. */
export function DeleteAccount() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (text.trim().toUpperCase() !== "DELETE" || !user) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase.functions.invoke("delete-account", { body: { confirm: "DELETE" } });
    if (err || !data?.ok) {
      setBusy(false);
      setError(data?.error ?? err?.message ?? "Something went wrong. Nothing was deleted from this phone — try again.");
      return;
    }
    await disableBiometric(user.id);
    try {
      for (const k of Object.keys(localStorage)) if (k.includes(user.id) || k.startsWith("wf-")) localStorage.removeItem(k);
      sessionStorage.clear();
    } catch {
      /* ignore */
    }
    await signOut().catch(() => undefined);
    toast({ title: "Your account was deleted", description: "Everything in it has been removed." });
    navigate("/auth", { replace: true });
  };

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-destructive">Delete account</p>
          <p className="text-xs text-muted-foreground">Permanently delete your account and all your data. This can't be undone.</p>
        </div>
        <Button variant="outline" size="sm" className="shrink-0 border-destructive/40 text-destructive" onClick={() => { setText(""); setError(null); setOpen(true); }}>
          Delete
        </Button>
      </div>
      <ResponsiveDialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <ResponsiveDialogContent className="glass-card border-glass-border">
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>Delete your account?</ResponsiveDialogTitle>
          </ResponsiveDialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              This removes your account ({user?.email}) and everything in it — wallets, transactions, budgets, goals, loans,
              projects, documents and settings — from our servers. It can't be undone. You may want to export a backup first
              (Settings → Backup).
            </p>
            <div className="space-y-1.5">
              <label htmlFor="del-confirm" className="text-xs font-medium">Type DELETE to confirm</label>
              <Input id="del-confirm" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoCapitalize="characters" className="bg-secondary h-11 text-base" />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button variant="destructive" className="w-full h-11 gap-2" disabled={busy || text.trim().toUpperCase() !== "DELETE"} onClick={() => void run()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Delete my account
            </Button>
          </div>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    </>
  );
}
