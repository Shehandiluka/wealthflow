import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, CalendarCheck, Check, Loader2, Plus, Trash2, Wallet, PiggyBank, Receipt, ShoppingBag, ArrowRightLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleSelect } from "@/components/ui/toggle-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader, ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog";
import { CategorySelect } from "@/components/CategorySelect";
import { useAccounts, type Account } from "@/hooks/useAccounts";
import { useSavingsGoals, useAddContribution, type SavingsGoal } from "@/hooks/useSavingsGoals";
import { useDebts, type Debt } from "@/hooks/useDebts";
import { useTransactions, useCreateTransaction } from "@/hooks/useTransactions";
import { useExchangeRates } from "@/hooks/useExchangeRates";
import { useSalaryPlan, useSaveSalaryPlan, stepAmount, type PlanStep, type PlanStepKind } from "@/hooks/useSalaryPlan";
import { useToast } from "@/hooks/use-toast";
import { formatCurrency, Currency, EXCHANGE_RATES } from "@/lib/data";
import { errorMessage, toLocalISODate } from "@/lib/utils";
import { isEarning } from "@/lib/flows";

const KIND_META: Record<PlanStepKind, { label: string; icon: React.ElementType; hint: string }> = {
  transfer: { label: "Send to a wallet", icon: ArrowRightLeft, hint: "e.g. ₪ → Frimi for home" },
  goal: { label: "Save to a goal", icon: PiggyBank, hint: "e.g. Insadi Edu" },
  debt: { label: "Pay a loan", icon: Receipt, hint: "lowers what you owe" },
  expense: { label: "Spend / set aside", icon: ShoppingBag, hint: "e.g. rent, family" },
};

const newId = () => Math.random().toString(36).slice(2, 10);

/** A saved "when salary comes in" plan, run in one tap through the normal balance rules. */
const PaydayPlanPage = () => {
  const { data: plan, isLoading } = useSalaryPlan();
  const savePlan = useSaveSalaryPlan();
  const { data: accounts = [] } = useAccounts();
  const { data: goals = [] } = useSavingsGoals();
  const { data: debts = [] } = useDebts();
  const { data: transactions = [] } = useTransactions();
  const { data: rates } = useExchangeRates();
  const createTx = useCreateTransaction();
  const addContribution = useAddContribution();
  const { toast } = useToast();

  const [sourceId, setSourceId] = useState<string>("");
  const [steps, setSteps] = useState<PlanStep[]>([]);
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState<PlanStep | null>(null);
  const [runOpen, setRunOpen] = useState(false);

  useEffect(() => {
    if (plan && !dirty) {
      setSourceId(plan.source_account_id ?? "");
      setSteps(plan.steps);
    }
  }, [plan, dirty]);

  const source = accounts.find((a) => a.id === sourceId);
  const ctx: Ctx = { accounts, goals, debts, toast };
  const acc = (id?: string) => accounts.find((a) => a.id === (id || sourceId));
  const rateOf = (c: string) => rates?.[c] ?? EXCHANGE_RATES[c as Currency] ?? 1;

  const persist = async (next: PlanStep[], nextSource = sourceId) => {
    setSteps(next);
    setDirty(true);
    try {
      await savePlan.mutateAsync({ id: plan?.id, name: "Payday plan", source_account_id: nextSource || null, steps: next });
      setDirty(false);
    } catch (err) {
      toast({ title: "Couldn't save", description: errorMessage(err), variant: "destructive" });
    }
  };

  // Last salary that landed in the salary wallet — the default for "Run".
  const lastSalary = useMemo(() => {
    const t = transactions.find((x) => x.account_id === sourceId && isEarning(x));
    return t ? Number(t.amount) : 0;
  }, [transactions, sourceId]);

  const describe = (s: PlanStep) => {
    const from = acc(s.from_account_id);
    const amt = s.mode === "percent" ? `${s.amount}%` : formatCurrency(s.amount, (from?.currency || "LKR") as Currency);
    const target =
      s.kind === "transfer" ? `→ ${acc(s.to_account_id)?.name ?? "?"}`
      : s.kind === "goal" ? `→ ${goals.find((g) => g.id === s.goal_id)?.name ?? "?"}`
      : s.kind === "debt" ? `→ ${debts.find((d) => d.id === s.debt_id)?.name ?? "?"}`
      : `· ${s.category?.split(" > ").join(" › ") ?? ""}`;
    return `${amt} ${target}${s.from_account_id && s.from_account_id !== sourceId ? ` (from ${from?.name})` : ""}`;
  };

  if (isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;

  return (
    <div className="p-4 md:p-6 lg:p-8 max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-display font-semibold tracking-tight">Payday plan</h1>
        <p className="text-sm text-muted-foreground mt-0.5">Decide once where your salary goes. Run it in one tap on payday.</p>
      </div>

      <div className="glass-card p-4 space-y-2">
        <Label className="flex items-center gap-2"><Wallet className="h-4 w-4 text-primary" /> Salary comes into</Label>
        <Select value={sourceId} onValueChange={(v) => { setSourceId(v); persist(steps, v); }}>
          <SelectTrigger className="bg-secondary"><SelectValue placeholder="Choose the wallet your salary lands in" /></SelectTrigger>
          <SelectContent>
            {accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name} ({a.currency})</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-muted-foreground">Steps, in order</h2>
          <Button size="sm" variant="outline" className="gap-1.5" disabled={!sourceId}
            onClick={() => setEditing({ id: newId(), label: "", kind: "transfer", mode: "fixed", amount: 0 })}>
            <Plus className="h-4 w-4" /> Add step
          </Button>
        </div>
        {steps.length === 0 ? (
          <div className="glass-card p-6 text-center text-sm text-muted-foreground">
            {sourceId ? "Add the first step — for example, send money home to Frimi." : "Choose your salary wallet first."}
          </div>
        ) : (
          <div className="glass-card divide-y divide-border">
            {steps.map((s, i) => {
              const Icon = KIND_META[s.kind].icon;
              return (
                <div key={s.id} className="flex items-center gap-3 p-3">
                  <span className="h-9 w-9 rounded-xl bg-primary/10 grid place-items-center shrink-0"><Icon className="h-4 w-4 text-primary" /></span>
                  <button type="button" className="flex-1 min-w-0 text-left" onClick={() => setEditing(s)}>
                    <p className="text-sm font-medium truncate">{s.label || KIND_META[s.kind].label}</p>
                    <p className="text-xs text-muted-foreground truncate">{describe(s)}</p>
                  </button>
                  <div className="flex items-center shrink-0">
                    <Button size="icon" variant="ghost" className="h-10 w-10" disabled={i === 0} aria-label="Move up"
                      onClick={() => { const n = [...steps]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; persist(n); }}><ArrowUp className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-10 w-10" disabled={i === steps.length - 1} aria-label="Move down"
                      onClick={() => { const n = [...steps]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; persist(n); }}><ArrowDown className="h-4 w-4" /></Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {steps.length > 0 && source && (
        <Button className="w-full h-12 gap-2 text-base" onClick={() => setRunOpen(true)}>
          <CalendarCheck className="h-5 w-5" /> Salary came in — run the plan
        </Button>
      )}
      {plan?.last_run_at && (
        <p className="text-xs text-muted-foreground text-center">Last run {new Date(plan.last_run_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</p>
      )}

      {editing && (
        <StepEditor
          ctx={ctx}
          step={editing}
          sourceId={sourceId}
          onClose={() => setEditing(null)}
          onSave={(s) => {
            const exists = steps.some((x) => x.id === s.id);
            persist(exists ? steps.map((x) => (x.id === s.id ? s : x)) : [...steps, s]);
            setEditing(null);
          }}
          onDelete={steps.some((x) => x.id === editing.id) ? () => { persist(steps.filter((x) => x.id !== editing.id)); setEditing(null); } : undefined}
        />
      )}

      {runOpen && source && (
        <RunDialog
          ctx={ctx}
          steps={steps}
          sourceId={sourceId}
          defaultSalary={lastSalary}
          onClose={() => setRunOpen(false)}
          rateOf={rateOf}
          run={async (salary, received, date, onStep) => {
            for (const s of steps) {
              const from = acc(s.from_account_id)!;
              const amount = stepAmount(s, salary);
              if (amount <= 0) { onStep(s.id, "skipped"); continue; }
              if (s.kind === "transfer") {
                const to = acc(s.to_account_id)!;
                const got = to.currency !== from.currency ? received[s.id] ?? amount * (rateOf(from.currency) / rateOf(to.currency)) : amount;
                await createTx.mutateAsync({
                  account_id: from.id, to_account_id: to.id, type: "transfer", amount, currency: from.currency,
                  category: "Transfer", description: s.label || "Payday plan", date,
                  exchange_rate: to.currency !== from.currency ? Number((got / amount).toFixed(6)) : null, transfer_charge: 0,
                });
              } else if (s.kind === "goal") {
                await addContribution.mutateAsync({ goal_id: s.goal_id!, amount, account_id: from.id, date, note: s.label || "Payday plan" });
              } else if (s.kind === "debt") {
                const d = debts.find((x) => x.id === s.debt_id);
                await createTx.mutateAsync({
                  account_id: from.id, type: "expense", amount, currency: from.currency, category: "Loan Principal",
                  description: `Principal payment — ${d?.name ?? ""}`, date, debt_id: s.debt_id, is_interest_payment: false,
                });
              } else {
                await createTx.mutateAsync({
                  account_id: from.id, type: "expense", amount, currency: from.currency, category: s.category || "Other",
                  description: s.label || "Payday plan", date,
                });
              }
              onStep(s.id, "done");
            }
            await savePlan.mutateAsync({ id: plan?.id, name: "Payday plan", source_account_id: sourceId, steps, last_run_at: new Date().toISOString() });
          }}
        />
      )}
    </div>
  );

};


interface Ctx {
  accounts: Account[];
  goals: SavingsGoal[];
  debts: Debt[];
  toast: ReturnType<typeof useToast>["toast"];
}

// ---------- step editor ----------
function StepEditor({ ctx, step, sourceId, onClose, onSave, onDelete }: {
  ctx: Ctx; step: PlanStep; sourceId: string; onClose: () => void; onSave: (s: PlanStep) => void; onDelete?: () => void;
}) {
  const { accounts, goals, debts } = ctx;
  const [s, setS] = useState<PlanStep>(step);
  const fromId = s.from_account_id || sourceId;
  const fromAcc = accounts.find((a) => a.id === fromId);
  const canPercent = fromId === sourceId;
  const valid = s.amount > 0 && (
    (s.kind === "transfer" && s.to_account_id && s.to_account_id !== fromId) ||
    (s.kind === "goal" && s.goal_id) || (s.kind === "debt" && s.debt_id) || (s.kind === "expense" && s.category));
  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent className="glass-card border-glass-border">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>{onDelete ? "Edit step" : "New step"}</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) onSave({ ...s, mode: canPercent ? s.mode : "fixed" }); }}>
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(KIND_META) as PlanStepKind[]).map((k) => {
              const M = KIND_META[k];
              return (
                <button key={k} type="button" onClick={() => setS({ ...s, kind: k })}
                  className={`rounded-xl border p-3 text-left ${s.kind === k ? "border-primary bg-primary/10" : "border-border"}`}>
                  <M.icon className="h-4 w-4 text-primary mb-1" />
                  <span className="block text-xs font-medium">{M.label}</span>
                  <span className="block text-[10px] text-muted-foreground">{M.hint}</span>
                </button>
              );
            })}
          </div>
          <div className="space-y-1.5">
            <Label>Name (optional)</Label>
            <Input value={s.label} onChange={(e) => setS({ ...s, label: e.target.value })} placeholder={KIND_META[s.kind].hint} className="bg-secondary" />
          </div>
          <div className="space-y-1.5">
            <Label>From wallet</Label>
            <Select value={fromId} onValueChange={(v) => setS({ ...s, from_account_id: v === sourceId ? undefined : v })}>
              <SelectTrigger className="bg-secondary"><SelectValue /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name} ({a.currency}){a.id === sourceId ? " · salary" : ""}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {s.kind === "transfer" && (
            <div className="space-y-1.5">
              <Label>To wallet</Label>
              <Select value={s.to_account_id ?? ""} onValueChange={(v) => setS({ ...s, to_account_id: v })}>
                <SelectTrigger className="bg-secondary"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{accounts.filter((a) => a.id !== fromId).map((a) => <SelectItem key={a.id} value={a.id}>{a.name} ({a.currency})</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {s.kind === "goal" && (
            <div className="space-y-1.5">
              <Label>Goal</Label>
              <Select value={s.goal_id ?? ""} onValueChange={(v) => setS({ ...s, goal_id: v })}>
                <SelectTrigger className="bg-secondary"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{goals.map((g) => <SelectItem key={g.id} value={g.id}>{g.name} ({g.currency})</SelectItem>)}</SelectContent>
              </Select>
              {(() => {
                const g = goals.find((x) => x.id === s.goal_id);
                return g && fromAcc && g.currency !== fromAcc.currency ? (
                  <p className="text-[11px] text-warning">This goal is in {g.currency} — pay it from a {g.currency} wallet so the amounts match.</p>
                ) : null;
              })()}
            </div>
          )}
          {s.kind === "debt" && (
            <div className="space-y-1.5">
              <Label>Loan</Label>
              <Select value={s.debt_id ?? ""} onValueChange={(v) => setS({ ...s, debt_id: v })}>
                <SelectTrigger className="bg-secondary"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{debts.filter((d) => Number(d.remaining_amount) > 0).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {s.kind === "expense" && (
            <div className="space-y-1.5">
              <Label>Category</Label>
              <CategorySelect value={s.category ?? ""} onValueChange={(v) => setS({ ...s, category: v })} kind="expense" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Amount</Label>
            {canPercent && (
              <ToggleSelect value={s.mode} onValueChange={(v) => setS({ ...s, mode: v as "fixed" | "percent" })}
                options={[{ value: "fixed", label: `Fixed ${fromAcc?.currency ?? ""}` }, { value: "percent", label: "% of salary" }]} />
            )}
            <Input type="number" step="0.01" min="0" value={s.amount || ""} onChange={(e) => setS({ ...s, amount: parseFloat(e.target.value) || 0 })}
              placeholder={s.mode === "percent" && canPercent ? "e.g. 40" : "Amount"} className="bg-secondary font-mono" />
          </div>
          <div className="flex gap-2">
            {onDelete && (
              <Button type="button" variant="outline" className="text-destructive gap-1.5" onClick={onDelete}><Trash2 className="h-4 w-4" /> Delete</Button>
            )}
            <Button type="submit" className="flex-1" disabled={!valid}>Save step</Button>
          </div>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

// ---------- run ----------
function RunDialog({ ctx, steps, sourceId, defaultSalary, onClose, rateOf, run }: {
  ctx: Ctx; steps: PlanStep[]; sourceId: string; defaultSalary: number; onClose: () => void; rateOf: (c: string) => number;
  run: (salary: number, received: Record<string, number>, date: string, onStep: (id: string, state: "done" | "skipped") => void) => Promise<void>;
}) {
  const { accounts, toast } = ctx;
  const [salary, setSalary] = useState(defaultSalary ? String(defaultSalary) : "");
  const [date, setDate] = useState(toLocalISODate(new Date()));
  const [received, setReceived] = useState<Record<string, string>>({});
  const [state, setState] = useState<Record<string, "done" | "skipped">>({});
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(false);
  const sal = parseFloat(salary) || 0;
  const src = accounts.find((a) => a.id === sourceId)!;
  const fromOf = (s: PlanStep) => accounts.find((a) => a.id === (s.from_account_id || sourceId));
  const totalFromSalary = steps.filter((s) => !s.from_account_id || s.from_account_id === sourceId).reduce((t, s) => t + stepAmount(s, sal), 0);

  const go = async () => {
    setBusy(true);
    try {
      const rec: Record<string, number> = {};
      for (const [k, v] of Object.entries(received)) if (parseFloat(v) > 0) rec[k] = parseFloat(v);
      await run(sal, rec, date, (id, st) => setState((p) => ({ ...p, [id]: st })));
      setFinished(true);
      toast({ title: "Payday plan done", description: "All steps were added to your transactions." });
    } catch (err) {
      toast({ title: "Stopped", description: `${errorMessage(err)} — steps marked ✓ were saved.`, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <ResponsiveDialogContent className="glass-card border-glass-border">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>Run payday plan</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (finished) onClose(); else go(); }}>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label>Salary received ({src.currency})</Label>
              <Input type="number" step="0.01" value={salary} onChange={(e) => setSalary(e.target.value)} className="bg-secondary font-mono" disabled={busy || finished} />
            </div>
            <div className="space-y-1.5">
              <Label>Date</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="bg-secondary" disabled={busy || finished} />
            </div>
          </div>
          <div className="space-y-2">
            {steps.map((s) => {
              const from = fromOf(s);
              const amt = stepAmount(s, sal);
              const to = s.kind === "transfer" ? accounts.find((a) => a.id === s.to_account_id) : undefined;
              const cross = to && from && to.currency !== from.currency;
              return (
                <div key={s.id} className="rounded-lg bg-secondary/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm truncate">
                      {state[s.id] === "done" ? "✓ " : state[s.id] === "skipped" ? "– " : ""}{s.label || KIND_META[s.kind].label}
                    </span>
                    <span className="text-sm font-mono shrink-0">{formatCurrency(amt, (from?.currency || "LKR") as Currency)}</span>
                  </div>
                  {cross && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-muted-foreground shrink-0">{to.name} gets</span>
                      <Input type="number" step="0.01" className="h-9 bg-background font-mono text-sm" disabled={busy || finished}
                        placeholder={String(Math.round(amt * (rateOf(from!.currency) / rateOf(to.currency))))}
                        value={received[s.id] ?? ""} onChange={(e) => setReceived((p) => ({ ...p, [s.id]: e.target.value }))} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {sal > 0 && (
            <p className={`text-xs ${totalFromSalary > sal ? "text-destructive" : "text-muted-foreground"}`}>
              From salary: {formatCurrency(totalFromSalary, src.currency as Currency)} of {formatCurrency(sal, src.currency as Currency)}
              {totalFromSalary <= sal ? ` · ${formatCurrency(sal - totalFromSalary, src.currency as Currency)} stays in ${src.name}` : " — more than the salary"}
            </p>
          )}
          <Button type="submit" className="w-full gap-2" disabled={busy || (!finished && sal <= 0 && steps.some((s) => s.mode === "percent"))}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : finished ? <Check className="h-4 w-4" /> : null}
            {finished ? "Done" : busy ? "Working…" : "Confirm & add all"}
          </Button>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

export default PaydayPlanPage;
