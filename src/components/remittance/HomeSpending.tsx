import { useMemo, useState } from "react";
import { Home } from "lucide-react";
import { useTransactions } from "@/hooks/useTransactions";
import { useAccounts } from "@/hooks/useAccounts";
import { formatCurrency, Currency } from "@/lib/data";
import { homeSpending } from "@/lib/homeSpending";
import { toLocalYearMonth } from "@/lib/utils";
import { cn } from "@/lib/utils";

const COLORS = ["bg-primary", "bg-sky-500", "bg-amber-500", "bg-rose-500", "bg-violet-500", "bg-muted-foreground/50"];

/** Where the money in one currency's wallets went, month by month (e.g. everything spent in Sri Lanka). */
export function HomeSpending({ currency }: { currency: string }) {
  const { data: txs = [] } = useTransactions();
  const { data: accounts = [] } = useAccounts();
  const months = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 6 }, (_, i) => toLocalYearMonth(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  }, []);
  const data = useMemo(
    () => homeSpending(txs, new Set(accounts.filter((a) => a.currency === currency).map((a) => a.id)), months),
    [txs, accounts, currency, months],
  );
  const [sel, setSel] = useState(0);
  const cur = data[sel];
  const max = Math.max(1, ...data.map((m) => m.total));
  // the same colour for a group in every month
  const order = useMemo(() => {
    const t = new Map<string, number>();
    data.forEach((m) => m.groups.forEach((g) => t.set(g.name, (t.get(g.name) ?? 0) + g.amount)));
    return [...t.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  }, [data]);
  const colorOf = (n: string) => COLORS[Math.min(order.indexOf(n), COLORS.length - 1)];
  if (!data.some((m) => m.total > 0)) return null;
  const label = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-GB", { month: "short" });

  return (
    <div className="glass-card p-4 space-y-4">
      <div className="flex items-center gap-2">
        <Home className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold text-muted-foreground">Where the {currency === "LKR" ? "Rs." : currency} money went</h3>
      </div>

      <div className="flex items-end gap-2 h-28">
        {[...data].reverse().map((m) => {
          const i = data.indexOf(m);
          return (
            <button key={m.month} onClick={() => setSel(i)} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
              <div className={cn("w-full rounded-md overflow-hidden flex flex-col-reverse", i === sel ? "ring-2 ring-primary/60" : "opacity-80")}
                style={{ height: `${Math.max(4, (m.total / max) * 100)}%` }}>
                {m.groups.map((g) => (
                  <div key={g.name} className={colorOf(g.name)} style={{ height: `${(g.amount / (m.total || 1)) * 100}%` }} />
                ))}
              </div>
              <span className={cn("text-[10px]", i === sel ? "text-foreground font-semibold" : "text-muted-foreground")}>{label(m.month)}</span>
            </button>
          );
        })}
      </div>

      <div>
        <div className="flex items-baseline justify-between mb-2">
          <p className="text-sm font-medium">{new Date(cur.month + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</p>
          <p className="text-sm font-mono font-semibold">{formatCurrency(cur.total, currency as Currency)}</p>
        </div>
        {cur.groups.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing spent from these wallets this month.</p>
        ) : (
          <div className="space-y-2">
            {cur.groups.slice(0, 8).map((g) => (
              <div key={g.name} className="flex items-center gap-2 text-sm">
                <span className={cn("h-2.5 w-2.5 rounded-full shrink-0", colorOf(g.name))} />
                <span className="flex-1 truncate">{g.name}</span>
                <span className="text-[11px] text-muted-foreground w-9 text-right">{Math.round((g.amount / cur.total) * 100)}%</span>
                <span className="font-mono text-xs w-28 text-right">{formatCurrency(g.amount, currency as Currency)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
