import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CloudOff, RefreshCw } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { flushOfflineQueue } from "@/hooks/useTransactions";
import { isOffline, onQueueChange, readQueue } from "@/lib/offline";
import { useToast } from "@/hooks/use-toast";

/**
 * Shows a small strip when the phone is offline or has entries waiting, and
 * pushes queued transactions to the server as soon as the signal is back.
 */
export function OfflineSync() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [offline, setOffline] = useState(isOffline());
  const [pending, setPending] = useState(() => readQueue(user?.id).length);
  const [syncing, setSyncing] = useState(false);
  const busy = useRef(false);

  const sync = useCallback(async () => {
    if (!user || busy.current || isOffline() || !readQueue(user.id).length) return;
    busy.current = true;
    setSyncing(true);
    try {
      const n = await flushOfflineQueue(user.id);
      if (n > 0) {
        toast({ title: `Synced ${n} offline ${n === 1 ? "entry" : "entries"}` });
        qc.invalidateQueries({ queryKey: ["transactions"] });
        qc.invalidateQueries({ queryKey: ["accounts"] });
        qc.invalidateQueries({ queryKey: ["debts"] });
      }
    } catch (e) {
      toast({ title: "Couldn't sync an offline entry", description: (e as Error).message, variant: "destructive" });
    } finally {
      busy.current = false;
      setSyncing(false);
    }
  }, [user, qc, toast]);

  useEffect(() => {
    setPending(readQueue(user?.id).length);
    const offQueue = onQueueChange(() => setPending(readQueue(user?.id).length));
    const goOnline = () => {
      setOffline(false);
      void sync();
    };
    const goOffline = () => setOffline(true);
    const onVisible = () => document.visibilityState === "visible" && void sync();
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    document.addEventListener("visibilitychange", onVisible);
    void sync();
    return () => {
      offQueue();
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user?.id, sync]);

  // Something was queued while the phone still looked online (a dropped
  // connection): try again shortly instead of waiting for the next "online" event.
  useEffect(() => {
    if (offline || pending === 0) return;
    const t = setTimeout(() => void sync(), 5000);
    return () => clearTimeout(t);
  }, [offline, pending, sync]);

  if (!offline && pending === 0) return null;

  return (
    <div
      role="status"
      className="sticky top-[env(safe-area-inset-top,0px)] z-40 flex items-center justify-center gap-2 bg-amber-500/95 px-3 py-1.5 text-xs font-medium text-amber-950 shadow-sm"
    >
      {offline ? <CloudOff className="h-3.5 w-3.5" /> : <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />}
      <span>
        {offline ? "Offline — showing saved data" : syncing ? "Syncing…" : "Waiting to sync"}
        {pending > 0 && ` · ${pending} new ${pending === 1 ? "entry" : "entries"} to sync`}
      </span>
      {!offline && pending > 0 && !syncing && (
        <button onClick={() => void sync()} className="underline underline-offset-2">
          Retry
        </button>
      )}
    </div>
  );
}
