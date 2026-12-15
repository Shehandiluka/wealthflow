import { motion } from "framer-motion";
import { Lightbulb } from "lucide-react";
import { useTransactions } from "@/hooks/useTransactions";
import { useMemo } from "react";
import { formatCurrency, Currency } from "@/lib/data";
import { useConvertToBase } from "@/hooks/useExchangeRates";
import { toLocalYearMonth } from "@/lib/utils";
import { isSpending, isEarning } from "@/lib/flows";

export function SmartInsights() {
  const { data: transactions = [] } = useTransactions();
  const convert = useConvertToBase();

  // Everything here is "this month so far", converted to LKR — the same basis
  // as the Financial Health card, so the numbers never contradict each other.
  const insights = useMemo(() => {
    const results: string[] = [];
    if (transactions.length === 0) return ["📝 Add your accounts and transactions to see smart insights here!"];
    const now = new Date();
    const month = toLocalYearMonth(now);
    const prevMonth = toLocalYearMonth(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    const sum = (type: string, m: string) => transactions
      .filter((t) => (type === "expense" ? isSpending(t) : isEarning(t)) && t.date.startsWith(m))
      .reduce((s, t) => s + convert(t.amount, t.currency as Currency), 0);

    const spent = sum("expense", month);
    const earned = sum("income", month);
    if (earned > 0) {
      const rate = Math.round(((earned - spent) / earned) * 100);
      results.push(rate >= 20
        ? `💡 You're keeping ${rate}% of this month's income — great job!`
        : rate >= 0
          ? `💡 You're keeping ${rate}% of this month's income — aim for 20%.`
          : `⚠️ This month you've spent ${formatCurrency(spent - earned)} more than you earned.`);
    }

    const cats = new Map<string, number>();
    transactions.filter((t) => isSpending(t) && t.date.startsWith(month)).forEach((t) => {
      const main = (t.category || "Other").split(" > ")[0];
      cats.set(main, (cats.get(main) || 0) + convert(t.amount, t.currency as Currency));
    });
    const top = [...cats.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top && spent > 0) results.push(`📊 ${top[0]} is ${Math.round((top[1] / spent) * 100)}% of this month's spending.`);

    // Pace vs last month, at the same day of the month.
    const day = now.getDate();
    const prevSoFar = transactions
      .filter((t) => isSpending(t) && t.date.startsWith(prevMonth) && Number(t.date.slice(8, 10)) <= day)
      .reduce((s, t) => s + convert(t.amount, t.currency as Currency), 0);
    if (prevSoFar > 0 && spent > 0) {
      const diff = Math.round(((spent - prevSoFar) / prevSoFar) * 100);
      if (Math.abs(diff) >= 10) {
        results.push(diff > 0
          ? `📈 Spending is ${diff}% higher than at this point last month.`
          : `📉 Spending is ${Math.abs(diff)}% lower than at this point last month.`);
      }
    }
    if (results.length === 0) results.push("✅ Nothing unusual this month so far.");
    return results.slice(0, 3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactions]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.4, duration: 0.5 }}
      className="glass-card p-5"
    >
      <div className="flex items-center gap-2 mb-4">
        <Lightbulb className="h-4 w-4 text-warning" />
        <h3 className="text-sm font-semibold text-muted-foreground tracking-normal">
          Smart Insights
        </h3>
      </div>

      <div className="space-y-2.5">
        {insights.map((insight, i) => (
          <div
            key={i}
            className="text-sm py-2 px-3 rounded-lg bg-secondary/50 text-secondary-foreground"
          >
            {insight}
          </div>
        ))}
      </div>
    </motion.div>
  );
}
