import { useMemo, useState } from "react";
import { Radar, BellPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTransactions } from "@/hooks/useTransactions";
import { useRecurringTransactions, useCreateRecurring } from "@/hooks/useRecurring";
import { useConvertToBase } from "@/hooks/useExchangeRates";
import { useToast } from "@/hooks/use-toast";
import { formatCurrency, Currency } from "@/lib/data";
import { detectSubscriptions } from "@/lib/subscriptions";
import { errorMessage } from "@/lib/utils";

const HIDE_KEY = "wf-hidden-subscriptions";
const fmt = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** Payments that look like subscriptions or regular bills, with one tap to turn them into reminders. */
export function DetectedSubscriptions() {
  const { data: txs = [] } = useTransactions();
  const { data: recurring = [] } = useRecurringTransactions();
  const create = useCreateRecurring();
  const convert = useConvertToBase();
  const { toast } = useToast();
  const [hidden, setHidden] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(HIDE_KEY) || "[]"); } catch { return []; }
  });

  const found = useMemo(() => detectSubscriptions(txs, recurring).filter((s) => !hidden.includes(s.key)), [txs, recurring, hidden]);
  if (!found.length) return null;
  const total = found.reduce((s, f) => s + convert(f.monthlyCost, f.currency as Currency), 0);

  const hide = (key: string) => {
    const next = [...hidden, key];
    setHidden(next);
    try { localStorage.setItem(HIDE_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  };

  return (
    <div className="glass-card p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold flex items-center gap-2"><Radar className="h-4 w-4 text-primary" /> Looks like regular payments</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Found in your last 6 months · about {formatCurrency(total)} a month together</p>
        </div>
      </div>
      <div className="divide-y divide-border">
        {found.map((s) => (
          <div key={s.key} className="flex items-center gap-3 py-2.5">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate">{s.label}</p>
              <p className="text-[11px] text-muted-foreground truncate">
                {s.frequency} · {s.count}× · last {fmt(s.lastDate)} · next ≈ {fmt(s.nextDate)}
              </p>
            </div>
            <p className="text-sm font-mono shrink-0">{formatCurrency(s.amount, s.currency as Currency)}</p>
            <Button size="icon" variant="ghost" className="h-10 w-10 shrink-0 text-primary" aria-label={`Remind me about ${s.label}`}
              disabled={create.isPending}
              onClick={() => create.mutate({
                account_id: s.account_id, to_account_id: null, type: "expense", amount: s.amount, currency: s.currency,
                category: s.category, description: s.label, frequency: s.frequency, next_due: s.nextDate, debt_id: null, remind_only: true,
              }, {
                onSuccess: () => toast({ title: "Reminder added", description: `You'll be reminded about ${s.label} — nothing is added automatically.` }),
                onError: (err) => toast({ title: "Error", description: errorMessage(err), variant: "destructive" }),
              })}>
              <BellPlus className="h-4 w-4" />
            </Button>
            <Button size="icon" variant="ghost" className="h-10 w-10 shrink-0 -ml-2 text-muted-foreground" aria-label={`Not a regular payment: ${s.label}`} onClick={() => hide(s.key)}>
              <X className="h-4 w-4" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
