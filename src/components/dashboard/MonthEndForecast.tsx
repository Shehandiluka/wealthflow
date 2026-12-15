import { useMemo, useState } from "react";
import { CalendarClock, ChevronDown, AlertTriangle } from "lucide-react";
import { useAccounts } from "@/hooks/useAccounts";
import { useRecurringTransactions } from "@/hooks/useRecurring";
import { useTransactions } from "@/hooks/useTransactions";
import { useDebts, computeMonthlyInterest } from "@/hooks/useDebts";
import { formatCurrency, Currency } from "@/lib/data";
import { forecastMonthEnd } from "@/lib/forecast";

/** "By the end of the month each wallet will have about…" — with what goes in and out. */
export function MonthEndForecast() {
  const { data: accounts = [] } = useAccounts();
  const { data: recurring = [] } = useRecurringTransactions();
  const { data: txs = [] } = useTransactions();
  const { data: debts = [] } = useDebts();
  const [open, setOpen] = useState<string | null>(null);

  const f = useMemo(
    () =>
      forecastMonthEnd(
        new Date(),
        accounts.map((a) => ({ id: a.id, name: a.name, balance: Number(a.balance), currency: a.currency })),
        recurring,
        txs,
        debts.map((d) => ({
          id: d.id, name: d.name, due_date: d.due_date, currency: d.currency, is_hidden: d.is_hidden,
          remaining_amount: Number(d.remaining_amount),
          monthlyPayment: Number(d.emi_amount || 0) + computeMonthlyInterest(d),
        })),
      ),
    [accounts, recurring, txs, debts],
  );

  const shown = f.wallets.filter((w) => w.today !== 0 || w.end !== 0 || w.items.length);
  if (!shown.length) return null;
  const endLabel = new Date(f.monthEnd + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const fmtDay = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

  return (
    <div className="glass-card p-5">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-muted-foreground flex items-center gap-2">
          <CalendarClock className="h-4 w-4" /> By {endLabel}
        </h3>
        <span className="text-[11px] text-muted-foreground">{f.daysLeft} days left</span>
      </div>
      <div className="space-y-2">
        {shown.map((w) => {
          const cur = w.account.currency as Currency;
          const low = w.end < 0;
          const isOpen = open === w.account.id;
          return (
            <div key={w.account.id} className="rounded-lg bg-secondary/40">
              <button type="button" onClick={() => setOpen(isOpen ? null : w.account.id)} className="w-full flex items-center gap-3 p-3 text-left">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{w.account.name}</p>
                  <p className="text-[11px] text-muted-foreground font-mono">now {formatCurrency(w.today, cur)}</p>
                </div>
                <div className="text-right">
                  <p className={`text-sm font-bold font-mono ${low ? "text-destructive" : ""}`}>≈ {formatCurrency(w.end, cur)}</p>
                  {low && <p className="text-[11px] text-destructive flex items-center gap-1 justify-end"><AlertTriangle className="h-3 w-3" /> will run short</p>}
                </div>
                <ChevronDown className={`h-4 w-4 text-muted-foreground shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} />
              </button>
              {isOpen && (
                <div className="px-3 pb-3 space-y-1.5 text-xs">
                  {w.items.map((it, i) => (
                    <div key={i} className="flex justify-between gap-2">
                      <span className="text-muted-foreground truncate">{fmtDay(it.date)} · {it.label}</span>
                      <span className={`font-mono shrink-0 ${it.amount >= 0 ? "text-success" : ""}`}>{it.amount >= 0 ? "+" : "−"}{formatCurrency(Math.abs(it.amount), cur)}</span>
                    </div>
                  ))}
                  {w.everyday > 0 && (
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">Usual spending still to come this month</span>
                      <span className="font-mono shrink-0">−{formatCurrency(w.everyday, cur)}</span>
                    </div>
                  )}
                  {!w.items.length && !w.everyday && <p className="text-muted-foreground">Nothing expected in or out.</p>}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {f.debtsDue.length > 0 && (
        <div className="mt-3 pt-3 border-t border-border space-y-1 text-xs">
          <p className="font-medium text-muted-foreground">Also due this month</p>
          {f.debtsDue.map((d) => (
            <div key={d.name} className="flex justify-between gap-2">
              <span className="truncate">{fmtDay(d.date)} · {d.name}</span>
              <span className="font-mono shrink-0 text-warning">{formatCurrency(d.amount, d.currency as Currency)}</span>
            </div>
          ))}
        </div>
      )}
      <p className="text-[11px] text-muted-foreground mt-3">An estimate from your bills, recurring items and last 3 months' spending. Tap a wallet for details.</p>
    </div>
  );
}
