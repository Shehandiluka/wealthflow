import { useMemo, useState } from "react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";
import { Users, Pencil, Check } from "lucide-react";
import { useTransactions } from "@/hooks/useTransactions";
import { useCategories } from "@/hooks/useCategories";
import { useConvertToBase } from "@/hooks/useExchangeRates";
import { formatCurrency, Currency } from "@/lib/data";
import { isSpending } from "@/lib/flows";

const KEY = "wf-family-categories";
const COLORS = ["hsl(199, 89%, 48%)", "hsl(330, 75%, 60%)", "hsl(38, 92%, 50%)", "hsl(145, 63%, 42%)", "hsl(262, 70%, 62%)", "hsl(0, 72%, 55%)"];

function loadPicked(): string[] | null {
  try {
    const v = localStorage.getItem(KEY);
    return v ? (JSON.parse(v) as string[]) : null;
  } catch {
    return null;
  }
}

/** What goes to the family each month — one bar segment per person / household category, last 6 months, in LKR. */
export function FamilySpending() {
  const { data: transactions = [] } = useTransactions();
  const { data: categories = [] } = useCategories();
  const convert = useConvertToBase();
  const [editing, setEditing] = useState(false);

  // Every "Main > Sub" expense category, to choose from.
  const options = useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    return categories
      .filter((c) => c.parent_id && (c.kind === "expense" || c.kind === "both"))
      .map((c) => `${byId.get(c.parent_id!)?.name} > ${c.name}`)
      .sort();
  }, [categories]);

  // Default: the Personal sub-categories except your own (Home, Insadi, Wasana…).
  const [picked, setPicked] = useState<string[] | null>(loadPicked);
  const active = picked ?? options.filter((o) => o.startsWith("Personal > ") && !/shehan/i.test(o));

  const save = (next: string[]) => {
    setPicked(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  };

  const { rows, totalThis, avg } = useMemo(() => {
    const now = new Date();
    const months: string[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    const rows = months.map((m) => {
      const r: Record<string, number | string> = { month: new Date(m + "-01T00:00:00").toLocaleDateString("en-GB", { month: "short" }) };
      for (const c of active) r[c] = 0;
      return r;
    });
    for (const t of transactions) {
      if (!isSpending(t) || !active.includes(t.category)) continue;
      const i = months.indexOf(t.date.slice(0, 7));
      if (i < 0) continue;
      rows[i][t.category] = (rows[i][t.category] as number) + convert(Number(t.amount), t.currency as Currency);
    }
    const sum = (r: Record<string, number | string>) => active.reduce((s, c) => s + (r[c] as number), 0);
    const totalThis = sum(rows[rows.length - 1]);
    const avg = rows.slice(0, -1).reduce((s, r) => s + sum(r), 0) / 5;
    return { rows, totalThis, avg };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactions, active.join("|")]);

  const label = (c: string) => c.split(" > ").pop()!;

  return (
    <div className="glass-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-muted-foreground flex items-center gap-2"><Users className="h-4 w-4" /> Family spending</h3>
          <p className="text-xl font-bold font-mono mt-1">{formatCurrency(totalThis)}</p>
          <p className="text-[11px] text-muted-foreground">this month · average {formatCurrency(avg)}</p>
        </div>
        <button type="button" onClick={() => setEditing((e) => !e)} className="h-9 px-3 rounded-full border border-border text-xs inline-flex items-center gap-1.5">
          {editing ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />} {editing ? "Done" : "Choose"}
        </button>
      </div>

      {editing && (
        <div className="flex flex-wrap gap-1.5 mt-3">
          {options.map((o) => {
            const on = active.includes(o);
            return (
              <button key={o} type="button" onClick={() => save(on ? active.filter((x) => x !== o) : [...active, o])}
                className={`h-8 px-3 rounded-full text-xs border ${on ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground"}`}>
                {o.split(" > ").join(" › ")}
              </button>
            );
          })}
        </div>
      )}

      {active.length === 0 ? (
        <p className="text-sm text-muted-foreground mt-4">Tap “Choose” and pick the categories that are family spending.</p>
      ) : (
        <div className="h-52 mt-3 -ml-2">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
              <XAxis dataKey="month" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
              <YAxis tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" width={40} />
              <Tooltip formatter={(v: number, k: string) => [formatCurrency(v), label(k)]}
                contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }} />
              <Legend formatter={(v: string) => <span className="text-xs">{label(v)}</span>} />
              {active.map((c, i) => (
                <Bar key={c} dataKey={c} stackId="f" fill={COLORS[i % COLORS.length]} radius={i === active.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
