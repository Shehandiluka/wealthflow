import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useAccounts } from "@/hooks/useAccounts";
import { useTransactions } from "@/hooks/useTransactions";
import { useDebts } from "@/hooks/useDebts";
import { useInvestments } from "@/hooks/useInvestments";
import { useAssets } from "@/hooks/useAssets";
import { useConvertToBase } from "@/hooks/useExchangeRates";
import { formatCurrency, Currency } from "@/lib/data";
import { monthEnds, netWorthHistory } from "@/lib/networth";

const short = (n: number) => {
  const a = Math.abs(n);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${Math.round(a / 1e3)}k` : String(Math.round(a));
  return n < 0 ? `-${s}` : s;
};

/** Net worth (wallets + investments + property − debts) at the end of each of the last 12 months, in LKR. */
export function NetWorthHistory() {
  const { user } = useAuth();
  const { data: accounts = [] } = useAccounts();
  const { data: txs = [] } = useTransactions();
  const { data: debts = [] } = useDebts();
  const { data: investments = [] } = useInvestments();
  const { data: assets = [] } = useAssets();
  const convert = useConvertToBase();
  const { data: extra } = useQuery({
    queryKey: ["networth-contributions", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const [inv, goal] = await Promise.all([
        supabase.from("investment_contributions").select("investment_id, value_change, date"),
        supabase.from("savings_goal_contributions").select("account_id, amount, date"),
      ]);
      if (inv.error) throw inv.error;
      if (goal.error) throw goal.error;
      return { inv: inv.data ?? [], goal: goal.data ?? [] };
    },
  });

  const points = useMemo(() => {
    if (!extra) return [];
    const first = txs.length ? txs[txs.length - 1].date : null;
    return netWorthHistory(
      monthEnds(12),
      { accounts, txs, debts, investments, assets, invContributions: extra.inv, goalContributions: extra.goal },
      (a, c) => convert(a, c as Currency),
    ).filter((p) => !first || p.date >= first.slice(0, 8) + "01");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, txs, debts, investments, assets, extra]);

  if (points.length < 2) return null;
  const nowP = points[points.length - 1];
  const startP = points[0];
  const change = nowP.net - startP.net;
  const data = points.map((p, i) => ({
    ...p,
    label: i === points.length - 1 ? "Now" : new Date(p.date + "T00:00:00").toLocaleDateString("en-GB", { month: "short" }),
  }));

  return (
    <div className="glass-card p-5">
      <div className="flex items-start justify-between gap-3 mb-1">
        <div>
          <h3 className="text-sm font-semibold text-muted-foreground">Net worth over time</h3>
          <p className="text-xl font-bold font-mono mt-1">{formatCurrency(nowP.net)}</p>
        </div>
        <span className={`text-xs font-medium rounded-full px-2 py-1 ${change >= 0 ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
          {change >= 0 ? "+" : "−"}{formatCurrency(Math.abs(change))} since {data[0].label}
        </span>
      </div>
      <div className="h-48 -ml-2">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 10, right: 6, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id="nwFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
                <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
              </linearGradient>
            </defs>
            <XAxis dataKey="label" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" interval="preserveStartEnd" />
            <YAxis tickFormatter={short} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" width={44} />
            <Tooltip
              formatter={(v: number, k: string) => [formatCurrency(v), k === "net" ? "Net worth" : k]}
              contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
            />
            <Area type="monotone" dataKey="net" stroke="hsl(var(--primary))" strokeWidth={2} fill="url(#nwFill)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <div className={`grid ${nowP.assets > 0 ? "grid-cols-4" : "grid-cols-3"} gap-2 mt-3 text-center`}>
        <div><p className="text-[11px] text-muted-foreground">Wallets</p><p className="text-xs font-mono font-semibold">{short(nowP.cash)}</p></div>
        <div><p className="text-[11px] text-muted-foreground">Investments</p><p className="text-xs font-mono font-semibold">{short(nowP.investments)}</p></div>
        {nowP.assets > 0 && <div><p className="text-[11px] text-muted-foreground">Property</p><p className="text-xs font-mono font-semibold">{short(nowP.assets)}</p></div>}
        <div><p className="text-[11px] text-muted-foreground">Debts</p><p className="text-xs font-mono font-semibold text-destructive">−{short(nowP.debts)}</p></div>
      </div>
      <p className="text-[11px] text-muted-foreground mt-3">In LKR at today's rates. Investments count what you put in, plus any value updates you recorded.</p>
    </div>
  );
}
