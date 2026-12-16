import { useMemo, useState } from "react";
import { Send, TrendingUp, TrendingDown, Info } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, ReferenceLine } from "recharts";
import { useTransactions } from "@/hooks/useTransactions";
import { useAccounts } from "@/hooks/useAccounts";
import { useExchangeRates } from "@/hooks/useExchangeRates";
import { formatCurrency, Currency, EXCHANGE_RATES } from "@/lib/data";
import { remittances } from "@/lib/remittance";
import { ToggleSelect } from "@/components/ui/toggle-select";
import { RateAlertCard } from "@/components/remittance/RateAlertCard";
import { HomeSpending } from "@/components/remittance/HomeSpending";

const fmtDate = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const fmtRate = (r: number) => r.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Money sent between currencies (e.g. ₪ → Rs.): what you sent, what arrived, the rate you got and the fees. */
const RemittancesPage = () => {
  const { data: transactions = [] } = useTransactions();
  const { data: accounts = [] } = useAccounts();
  const { data: rates } = useExchangeRates();

  const all = useMemo(
    () => remittances(transactions, (id) => accounts.find((a) => a.id === id)?.currency),
    [transactions, accounts],
  );
  const pairs = useMemo(() => [...new Set(all.map((r) => `${r.from}→${r.to}`))], [all]);
  const [pair, setPair] = useState<string>("");
  const activePair = pair || pairs[0] || "";
  const list = all.filter((r) => `${r.from}→${r.to}` === activePair);
  const [from, to] = activePair.split("→");

  // Today's reference rate from the app's exchange rates (both stored as LKR per unit).
  const rateOf = (c: string) => rates?.[c] ?? EXCHANGE_RATES[c as Currency] ?? 1;
  const todayRate = from && to ? rateOf(from) / rateOf(to) : 0;

  const months = useMemo(() => {
    const m = new Map<string, { sent: number; received: number; fees: number; count: number }>();
    for (const r of list) {
      const k = r.date.slice(0, 7);
      const e = m.get(k) ?? { sent: 0, received: 0, fees: 0, count: 0 };
      e.sent += r.sent; e.received += r.received; e.fees += r.fee; e.count += 1;
      m.set(k, e);
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [list]);

  const totals = list.reduce((s, r) => ({ sent: s.sent + r.sent, received: s.received + r.received, fees: s.fees + r.fee }), { sent: 0, received: 0, fees: 0 });
  const avgRate = totals.sent > 0 ? totals.received / totals.sent : 0;
  const best = list.reduce<typeof list[number] | null>((b, r) => (!b || r.effectiveRate > b.effectiveRate ? r : b), null);
  const chart = [...list].reverse().map((r) => ({ date: r.date.slice(5), rate: Math.round(r.effectiveRate * 100) / 100 }));

  return (
    <div className="p-4 md:p-6 lg:p-8 max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-display font-semibold tracking-tight">Money sent home</h1>
        <p className="text-sm text-muted-foreground mt-0.5">Transfers between wallets in different currencies</p>
      </div>

      <RateAlertCard todayRate={rateOf("ILS") / rateOf("LKR")} />

      {pairs.length === 0 ? (
        <div className="glass-card p-8 text-center text-muted-foreground">
          <Send className="h-10 w-10 mx-auto mb-3 opacity-50" />
          <p>No currency transfers yet.</p>
          <p className="text-xs mt-1">A transfer from a ₪ wallet to a Rs. wallet will show up here with its rate and fees.</p>
        </div>
      ) : (
        <>
          {pairs.length > 1 && (
            <ToggleSelect value={activePair} onValueChange={setPair} options={pairs.map((p) => ({ value: p, label: p.replace("→", " → ") }))} />
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="glass-card p-3"><p className="text-[11px] text-muted-foreground">Sent</p><p className="text-sm sm:text-base font-bold font-mono">{formatCurrency(totals.sent, from as Currency)}</p></div>
            <div className="glass-card p-3"><p className="text-[11px] text-muted-foreground">Arrived</p><p className="text-sm sm:text-base font-bold font-mono text-success">{formatCurrency(totals.received, to as Currency)}</p></div>
            <div className="glass-card p-3"><p className="text-[11px] text-muted-foreground">Fees paid</p><p className="text-sm sm:text-base font-bold font-mono text-destructive">{formatCurrency(totals.fees, to as Currency)}</p></div>
            <div className="glass-card p-3"><p className="text-[11px] text-muted-foreground">Your average rate</p><p className="text-sm sm:text-base font-bold font-mono">{fmtRate(avgRate)}</p></div>
          </div>

          <div className="glass-card p-4 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-muted-foreground">Rate you got each time</h3>
              <span className="text-[11px] text-muted-foreground">today ≈ {fmtRate(todayRate)}</span>
            </div>
            <div className="h-40">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -10 }}>
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" width={44} />
                  <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }} />
                  {todayRate > 0 && <ReferenceLine y={todayRate} stroke="hsl(var(--warning))" strokeDasharray="4 4" />}
                  <Line type="monotone" dataKey="rate" stroke="hsl(var(--primary))" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            {best && (
              <p className="text-xs text-muted-foreground flex items-start gap-1.5">
                <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                Best rate so far: {fmtRate(best.effectiveRate)} on {fmtDate(best.date)}.
                {todayRate > 0 && (todayRate >= avgRate
                  ? " Today's rate is above your average — a good time to send."
                  : " Today's rate is below your average.")}
              </p>
            )}
          </div>

          <HomeSpending currency={to || "LKR"} />

          <div className="glass-card divide-y divide-border">
            <h3 className="text-sm font-semibold text-muted-foreground p-4">By month</h3>
            {months.map(([m, v]) => (
              <div key={m} className="flex items-center justify-between gap-3 p-4">
                <div>
                  <p className="text-sm font-medium">{new Date(m + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</p>
                  <p className="text-[11px] text-muted-foreground">{v.count} transfer{v.count === 1 ? "" : "s"} · fees {formatCurrency(v.fees, to as Currency)}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-mono font-semibold">{formatCurrency(v.received, to as Currency)}</p>
                  <p className="text-[11px] text-muted-foreground font-mono">{formatCurrency(v.sent, from as Currency)} sent</p>
                </div>
              </div>
            ))}
          </div>

          <div className="glass-card divide-y divide-border">
            <h3 className="text-sm font-semibold text-muted-foreground p-4">Every transfer</h3>
            {list.map((r) => {
              const good = todayRate > 0 && r.effectiveRate >= avgRate;
              return (
                <div key={r.id} className="flex items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{fmtDate(r.date)}</p>
                    <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                      {good ? <TrendingUp className="h-3 w-3 text-success" /> : <TrendingDown className="h-3 w-3 text-destructive" />}
                      rate {fmtRate(r.effectiveRate)}{r.fee ? ` · fee ${formatCurrency(r.fee, r.to as Currency)}` : ""}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-mono font-semibold">{formatCurrency(r.received, r.to as Currency)}</p>
                    <p className="text-[11px] text-muted-foreground font-mono">{formatCurrency(r.sent, r.from as Currency)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};

export default RemittancesPage;
