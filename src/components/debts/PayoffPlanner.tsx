import { useMemo, useState } from "react";
import { ChevronDown, Lightbulb, Target } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ToggleSelect } from "@/components/ui/toggle-select";
import { formatCurrency, Currency } from "@/lib/data";
import { useConvertToBase } from "@/hooks/useExchangeRates";
import { computeMonthlyInterest, type Debt } from "@/hooks/useDebts";
import { simulatePayoff, type PayoffDebt } from "@/lib/payoff";

const EXTRA_PRESETS = [0, 25000, 50000, 100000];

function monthsLabel(m: number | null) {
  if (m === null) return "never";
  if (m === 0) return "now";
  const y = Math.floor(m / 12);
  const r = m % 12;
  return [y ? `${y} yr` : "", r ? `${r} mo` : ""].filter(Boolean).join(" ");
}

function finishDate(m: number | null) {
  if (m === null) return "";
  const d = new Date();
  d.setMonth(d.getMonth() + m);
  return d.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
}

/**
 * How long until the debts are gone, how much interest that costs, and what
 * paying a little extra each month saves — with the order to pay them in.
 */
export function PayoffPlanner({ debts }: { debts: Debt[] }) {
  const convert = useConvertToBase();
  const [open, setOpen] = useState(true);
  const [extra, setExtra] = useState("25000");
  const [strategy, setStrategy] = useState<"avalanche" | "snowball">("avalanche");

  const plan: PayoffDebt[] = useMemo(
    () =>
      debts
        .filter((d) => !d.is_hidden && Number(d.remaining_amount) > 0)
        .map((d) => {
          const remaining = convert(Number(d.remaining_amount), d.currency as Currency);
          const isPct = d.interest_kind === "percentage" && Number(d.interest_value) > 0;
          return {
            id: d.id,
            name: d.name,
            remaining,
            monthlyRate: isPct ? Number(d.interest_value) / 100 : 0,
            fixedInterest: !isPct && d.interest_kind === "fixed" ? convert(Number(d.interest_value) || 0, d.currency as Currency) : 0,
          };
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [debts],
  );

  if (plan.length === 0) return null;

  const monthlyInterest = debts
    .filter((d) => !d.is_hidden && Number(d.remaining_amount) > 0)
    .reduce((s, d) => s + convert(computeMonthlyInterest(d), d.currency as Currency), 0);
  const emi = debts
    .filter((d) => !d.is_hidden && Number(d.remaining_amount) > 0)
    .reduce((s, d) => s + convert(Number(d.emi_amount) || 0, d.currency as Currency), 0);
  // What you pay today: the EMIs, and at least the interest.
  const current = Math.max(emi, monthlyInterest);
  const extraN = Math.max(0, parseFloat(extra) || 0);

  const baseline = simulatePayoff(plan, current, strategy);
  const withExtra = simulatePayoff(plan, current + extraN, strategy);
  const saved = Number.isFinite(baseline.totalInterest) && Number.isFinite(withExtra.totalInterest)
    ? baseline.totalInterest - withExtra.totalInterest
    : null;

  const order = [...plan].sort((a, b) =>
    strategy === "avalanche"
      ? (b.monthlyRate || b.fixedInterest / b.remaining) - (a.monthlyRate || a.fixedInterest / a.remaining)
      : a.remaining - b.remaining,
  );

  return (
    <div className="glass-card overflow-hidden">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between gap-3 p-4 sm:p-5 text-left">
        <span className="flex items-center gap-2">
          <Target className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold">Payoff planner</span>
        </span>
        <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="px-4 sm:px-5 pb-5 space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-destructive/10 p-3">
              <p className="text-[11px] text-muted-foreground">Interest every month</p>
              <p className="text-base font-bold font-mono text-destructive">{formatCurrency(monthlyInterest)}</p>
            </div>
            <div className="rounded-lg bg-destructive/10 p-3">
              <p className="text-[11px] text-muted-foreground">Interest every year</p>
              <p className="text-base font-bold font-mono text-destructive">{formatCurrency(monthlyInterest * 12)}</p>
            </div>
          </div>

          {baseline.months === null && (
            <p className="text-xs rounded-lg bg-warning/10 text-warning p-3 leading-relaxed">
              Right now only the interest gets paid, so the loans never go down. Paying even a little extra
              on the principal each month changes that — try an amount below.
            </p>
          )}

          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Extra I can pay each month (Rs.)</p>
            <div className="flex gap-2">
              <Input type="number" value={extra} onChange={(e) => setExtra(e.target.value)} className="bg-secondary font-mono" min="0" />
            </div>
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {EXTRA_PRESETS.map((p) => (
                <button key={p} type="button" onClick={() => setExtra(String(p))}
                  className={`shrink-0 h-9 px-3 rounded-full text-xs border ${Number(extra) === p ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground"}`}>
                  {p === 0 ? "None" : `+${p / 1000}k`}
                </button>
              ))}
            </div>
          </div>

          <ToggleSelect
            value={strategy}
            onValueChange={(v) => setStrategy(v as "avalanche" | "snowball")}
            options={[
              { value: "avalanche", label: "Highest interest first" },
              { value: "snowball", label: "Smallest loan first" },
            ]}
          />

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-secondary/60 p-3">
              <p className="text-[11px] text-muted-foreground">Debt-free in</p>
              <p className="text-base font-bold">{monthsLabel(withExtra.months)}</p>
              <p className="text-[11px] text-muted-foreground">{finishDate(withExtra.months)}</p>
            </div>
            <div className="rounded-lg bg-secondary/60 p-3">
              <p className="text-[11px] text-muted-foreground">Total interest from now</p>
              <p className="text-base font-bold font-mono">{Number.isFinite(withExtra.totalInterest) ? formatCurrency(withExtra.totalInterest) : "—"}</p>
            </div>
          </div>

          {saved !== null && saved > 0 && (
            <p className="text-xs rounded-lg bg-success/10 text-success p-3">
              Paying {formatCurrency(extraN)} extra saves {formatCurrency(saved)} in interest and finishes{" "}
              {baseline.months && withExtra.months ? `${monthsLabel(baseline.months - withExtra.months)} sooner` : "sooner"}.
            </p>
          )}

          <div>
            <p className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-1.5">
              <Lightbulb className="h-3.5 w-3.5" /> Pay the extra into this order
            </p>
            <ol className="space-y-1.5">
              {order.map((d, i) => (
                <li key={d.id} className="flex items-center gap-3 rounded-lg bg-secondary/40 p-2.5 text-sm">
                  <span className="h-6 w-6 shrink-0 rounded-full bg-primary/15 text-primary text-xs font-bold grid place-items-center">{i + 1}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block truncate">{d.name}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {formatCurrency(d.remaining)} · {d.monthlyRate ? `${Math.round(d.monthlyRate * 1000) / 10}%/month` : d.fixedInterest ? `${formatCurrency(d.fixedInterest)}/month interest` : "no interest"}
                    </span>
                  </span>
                  {withExtra.payoffMonth[d.id] && (
                    <span className="text-[11px] text-muted-foreground shrink-0">{finishDate(withExtra.payoffMonth[d.id])}</span>
                  )}
                </li>
              ))}
            </ol>
          </div>
          <p className="text-[11px] text-muted-foreground">Amounts in LKR. Assumes today's rates and that interest stays the same.</p>
        </div>
      )}
    </div>
  );
}
