import { useMemo } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useAccounts } from "@/hooks/useAccounts";
import { useTransactions, type Transaction } from "@/hooks/useTransactions";
import { formatCurrency, Currency } from "@/lib/data";
import { flowKind } from "@/lib/flows";
import { toLocalYearMonth } from "@/lib/utils";

const monthName = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const shiftMonth = (m: string, n: number) => {
  const d = new Date(m + "-01T00:00:00");
  d.setMonth(d.getMonth() + n);
  return toLocalYearMonth(d);
};
const lastDay = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, "0")}`;
};

/** Effect of one transaction on each wallet it touches. */
function effects(t: Transaction): [string, number][] {
  const a = Number(t.amount);
  if (t.type === "income") return [[t.account_id, a]];
  if (t.type === "expense") return [[t.account_id, -a]];
  const out: [string, number][] = [[t.account_id, -a]];
  if (t.to_account_id) out.push([t.to_account_id, a * (Number(t.exchange_rate) || 1) - (Number(t.transfer_charge) || 0)]);
  return out;
}

/** A printable monthly statement: wallets, totals, categories and every entry. Print → "Save as PDF". */
const StatementPage = () => {
  const { month: param } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const month = /^\d{4}-\d{2}$/.test(param ?? "") ? param! : toLocalYearMonth(new Date());
  const { data: accounts = [] } = useAccounts();
  const { data: txs = [] } = useTransactions();
  const { data: goalContribs = [] } = useQuery({
    queryKey: ["statement-goal-contributions", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("savings_goal_contributions").select("account_id, amount, date");
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: profile } = useQuery({
    queryKey: ["profile-name", user?.id],
    enabled: !!user,
    queryFn: async () => (await supabase.from("profiles").select("display_name").eq("user_id", user!.id).maybeSingle()).data,
  });

  const start = `${month}-01`;
  const end = lastDay(month);
  const inMonth = useMemo(() => txs.filter((t) => t.date >= start && t.date <= end).sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at)), [txs, start, end]);

  const wallets = useMemo(() => accounts.map((acc) => {
    // Closing = today's balance minus everything after the month; opening = closing minus the month.
    let after = 0;
    let during = 0;
    let moneyIn = 0;
    let moneyOut = 0;
    for (const t of txs) {
      for (const [id, v] of effects(t)) {
        if (id !== acc.id) continue;
        if (t.date > end) after += v;
        else if (t.date >= start) {
          during += v;
          if (v > 0) moneyIn += v; else moneyOut -= v;
        }
      }
    }
    for (const c of goalContribs) {
      if (c.account_id !== acc.id) continue;
      if (c.date > end) after -= Number(c.amount);
      else if (c.date >= start) { during -= Number(c.amount); moneyOut += Number(c.amount); }
    }
    const closing = Number(acc.balance) - after;
    return { acc, opening: closing - during, moneyIn, moneyOut, closing };
  }), [accounts, txs, goalContribs, start, end]);

  const byCurrency = useMemo(() => {
    const m = new Map<string, { income: number; spending: number; moved: number; cats: Map<string, number> }>();
    for (const t of inMonth) {
      const k = flowKind(t);
      if (k === "transfer") continue;
      const e = m.get(t.currency) ?? { income: 0, spending: 0, moved: 0, cats: new Map() };
      const a = Number(t.amount);
      if (k === "income") e.income += a;
      else if (k === "spending") {
        e.spending += a;
        const main = (t.category || "Other").split(" > ")[0];
        e.cats.set(main, (e.cats.get(main) ?? 0) + a);
      } else if (t.type === "expense") e.moved += a;
      m.set(t.currency, e);
    }
    return [...m.entries()];
  }, [inMonth]);

  const accName = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? "";
  const cur = (c: string) => c as Currency;

  return (
    <div className="statement p-4 md:p-6 lg:p-8 max-w-3xl mx-auto space-y-6 print:p-0 print:max-w-none print:space-y-4 print:text-black">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" className="h-10 w-10" aria-label="Previous month" onClick={() => navigate(`/statement/${shiftMonth(month, -1)}`)}><ChevronLeft className="h-4 w-4" /></Button>
          <Button variant="outline" size="icon" className="h-10 w-10" aria-label="Next month" onClick={() => navigate(`/statement/${shiftMonth(month, 1)}`)}><ChevronRight className="h-4 w-4" /></Button>
        </div>
        <Button className="gap-2" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print / Save PDF</Button>
      </div>

      <header className="border-b border-border pb-4">
        <p className="text-xs text-muted-foreground uppercase tracking-widest">WealthFlow · Monthly statement</p>
        <h1 className="text-2xl font-display font-semibold tracking-tight mt-1">{monthName(month)}</h1>
        <p className="text-xs text-muted-foreground mt-1">
          {profile?.display_name || user?.email} · generated {new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
        </p>
      </header>

      <section>
        <h2 className="text-sm font-semibold mb-2">Summary</h2>
        {byCurrency.length === 0 ? <p className="text-sm text-muted-foreground">No entries this month.</p> : (
          <table className="w-full text-sm">
            <thead><tr className="text-xs text-muted-foreground text-left"><th className="py-1">Currency</th><th className="text-right">Income</th><th className="text-right">Spending</th><th className="text-right">Net</th></tr></thead>
            <tbody>
              {byCurrency.map(([c, v]) => (
                <tr key={c} className="border-t border-border">
                  <td className="py-2">{c}</td>
                  <td className="text-right font-mono">{formatCurrency(v.income, cur(c))}</td>
                  <td className="text-right font-mono">{formatCurrency(v.spending, cur(c))}</td>
                  <td className="text-right font-mono font-semibold">{formatCurrency(v.income - v.spending, cur(c))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {byCurrency.some(([, v]) => v.moved > 0) && (
          <p className="text-[11px] text-muted-foreground mt-2">
            Not counted as spending: {byCurrency.filter(([, v]) => v.moved > 0).map(([c, v]) => formatCurrency(v.moved, cur(c))).join(", ")} invested, paid off loans or lent.
          </p>
        )}
      </section>

      <section>
        <h2 className="text-sm font-semibold mb-2">Wallets</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-xs text-muted-foreground text-left"><th className="py-1">Wallet</th><th className="text-right">Opening</th><th className="text-right hidden sm:table-cell print:table-cell">In</th><th className="text-right hidden sm:table-cell print:table-cell">Out</th><th className="text-right">Closing</th></tr></thead>
          <tbody>
            {wallets.map((w) => (
              <tr key={w.acc.id} className="border-t border-border">
                <td className="py-2">{w.acc.name}</td>
                <td className="text-right font-mono text-xs sm:text-sm">{formatCurrency(w.opening, cur(w.acc.currency))}</td>
                <td className="text-right font-mono text-xs sm:text-sm text-success hidden sm:table-cell print:table-cell">{formatCurrency(w.moneyIn, cur(w.acc.currency))}</td>
                <td className="text-right font-mono text-xs sm:text-sm text-destructive hidden sm:table-cell print:table-cell">{formatCurrency(w.moneyOut, cur(w.acc.currency))}</td>
                <td className="text-right font-mono text-xs sm:text-sm font-semibold">{formatCurrency(w.closing, cur(w.acc.currency))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {byCurrency.some(([, v]) => v.cats.size > 0) && (
        <section>
          <h2 className="text-sm font-semibold mb-2">Spending by category</h2>
          <div className="grid sm:grid-cols-2 gap-4 print:grid-cols-2">
            {byCurrency.filter(([, v]) => v.cats.size > 0).map(([c, v]) => (
              <table key={c} className="w-full text-sm">
                <thead><tr className="text-xs text-muted-foreground text-left"><th className="py-1">{c}</th><th className="text-right">Amount</th><th className="text-right">%</th></tr></thead>
                <tbody>
                  {[...v.cats].sort((a, b) => b[1] - a[1]).map(([name, amt]) => (
                    <tr key={name} className="border-t border-border">
                      <td className="py-1.5">{name}</td>
                      <td className="text-right font-mono">{formatCurrency(amt, cur(c))}</td>
                      <td className="text-right text-muted-foreground">{Math.round((amt / v.spending) * 100)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="text-sm font-semibold mb-2">All entries ({inMonth.length})</h2>
        <table className="w-full text-xs sm:text-sm">
          <thead><tr className="text-xs text-muted-foreground text-left"><th className="py-1">Date</th><th>Details</th><th className="text-right">Amount</th></tr></thead>
          <tbody>
            {inMonth.map((t) => (
              <tr key={t.id} className="border-t border-border align-top break-inside-avoid">
                <td className="py-1.5 pr-2 whitespace-nowrap">{t.date.slice(8)}</td>
                <td className="py-1.5 pr-2">
                  {t.type === "transfer" ? `${accName(t.account_id)} → ${accName(t.to_account_id)}` : t.description || t.category}
                  <span className="block text-[11px] text-muted-foreground">
                    {t.type === "transfer" ? "Transfer" : `${t.category} · ${accName(t.account_id)}`}
                  </span>
                </td>
                <td className={`py-1.5 text-right font-mono whitespace-nowrap ${t.type === "income" ? "text-success" : t.type === "expense" ? "text-destructive" : ""}`}>
                  {t.type === "income" ? "+" : t.type === "expense" ? "−" : ""}{formatCurrency(Number(t.amount), cur(t.currency))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
};

export default StatementPage;
