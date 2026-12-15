import { useMemo } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { PieChart, Pie, Cell, ResponsiveContainer } from "recharts";
import { Loader2, ChevronRight } from "lucide-react";
import { formatCurrency, Currency } from "@/lib/data";
import { useTransactions } from "@/hooks/useTransactions";
import { useConvertToBase } from "@/hooks/useExchangeRates";
import { toLocalYearMonth } from "@/lib/utils";
import { isSpending, isEarning } from "@/lib/flows";

const PALETTE = {
  expense: ["hsl(199, 89%, 48%)", "hsl(173, 80%, 40%)", "hsl(38, 92%, 50%)", "hsl(280, 65%, 60%)", "hsl(0, 72%, 55%)"],
  income: ["hsl(145, 70%, 45%)", "hsl(200, 80%, 50%)", "hsl(250, 70%, 62%)", "hsl(35, 90%, 55%)", "hsl(320, 65%, 55%)"],
};
const OTHER = "hsl(215, 15%, 45%)";
const TOP = 5;

/**
 * This month's spending (or income) by main category, converted to LKR so
 * wallets in different currencies add up honestly. Top five + "Other".
 */
export function CategoryBreakdown({ kind }: { kind: "expense" | "income" }) {
  const { data: transactions = [], isLoading } = useTransactions();
  const convert = useConvertToBase();
  const month = toLocalYearMonth(new Date());
  const monthLabel = new Date().toLocaleDateString("en-GB", { month: "long" });

  const { rows, total } = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of transactions) {
      if (!(kind === "expense" ? isSpending(t) : isEarning(t)) || !t.date.startsWith(month)) continue;
      const main = (t.category || "Other").split(" > ")[0];
      map.set(main, (map.get(main) || 0) + convert(t.amount, t.currency as Currency));
    }
    const sorted = [...map.entries()].sort((a, b) => b[1] - a[1]);
    const total = sorted.reduce((s, [, v]) => s + v, 0);
    const top = sorted.slice(0, TOP).map(([name, value], i) => ({ name, value, color: PALETTE[kind][i] }));
    const rest = sorted.slice(TOP).reduce((s, [, v]) => s + v, 0);
    if (rest > 0) top.push({ name: `Other (${sorted.length - TOP})`, value: rest, color: OTHER });
    return { rows: top, total };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactions, kind, month]);

  const title = kind === "expense" ? `Spending · ${monthLabel}` : `Income · ${monthLabel}`;

  if (isLoading) {
    return (
      <div className="glass-card p-5 flex items-center justify-center min-h-[200px]">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.3, duration: 0.4 }}
      className="glass-card p-5"
    >
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-muted-foreground">{title}</h3>
        <Link to="/analytics" className="text-xs text-primary inline-flex items-center gap-0.5 py-1 -my-1">
          Details <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground text-center py-6">
          {kind === "expense" ? "No spending recorded this month yet." : "No income recorded this month yet."}
        </p>
      ) : (
        <>
          <div className="flex items-center gap-5">
            <div className="relative w-28 h-28 shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={rows} cx="50%" cy="50%" innerRadius={36} outerRadius={54} paddingAngle={2} dataKey="value" strokeWidth={0} isAnimationActive={false}>
                    {rows.map((r) => <Cell key={r.name} fill={r.color} />)}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
            </div>
            <ul className="flex-1 min-w-0 space-y-2.5">
              {rows.map((r) => (
                <li key={r.name} className="flex items-center gap-2 text-sm">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: r.color }} />
                  <span className="truncate flex-1 min-w-0">{r.name}</span>
                  <span className="text-xs text-muted-foreground tabular-nums w-9 text-right">{Math.round((r.value / total) * 100)}%</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-4 pt-3 border-t border-border flex items-center justify-between">
            <span className="text-xs text-muted-foreground">Total (in LKR)</span>
            <span className="text-sm font-semibold font-mono">{formatCurrency(total)}</span>
          </div>
        </>
      )}
    </motion.div>
  );
}
