import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X, Delete, ChevronDown, ChevronRight, Check, Search, Plus, Loader2, ArrowDown, CalendarDays } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useAccounts, useCreateAccount } from "@/hooks/useAccounts";
import { useTransactions, useCreateTransaction } from "@/hooks/useTransactions";
import { useTrips } from "@/hooks/useTrips";
import { useCategories, useCreateCategory } from "@/hooks/useCategories";
import { useServiceChargeExpense } from "@/hooks/useServiceChargeExpense";
import { useBudgetAlertCheck } from "@/hooks/useBudgetAlertCheck";
import { useToast } from "@/hooks/use-toast";
import { formatCurrency, Currency, CURRENCY_SYMBOLS } from "@/lib/data";
import { toLocalISODate, errorMessage, cn } from "@/lib/utils";
import { isOffline, newId } from "@/lib/offline";
import { haptic } from "@/lib/haptics";
import {
  addToAmount, backspace, cleanAmount, crossCurrency, formatAmountInput, frequentCategories, loadPrefs, quickSteps,
  recentCategories, rememberSaved, savePrefs, toCents, validateQuickAdd, type TxKind,
} from "@/lib/quickAdd";
import type { TablesInsert } from "@/integrations/supabase/types";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader, ResponsiveDialogTitle } from "@/components/ui/responsive-dialog";

export interface QuickAddPrefill {
  amount?: string;
  category?: string;
  accountId?: string;
}

type Picker = null | "from" | "to" | "category";
const TYPES: { value: TxKind; label: string }[] = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfer" },
];

const leaf = (c: string) => c.split(">").pop()!.trim();
const pretty = (c: string) => c.split(" > ").join(" › ");

/**
 * Quick Add: one screen to enter a transaction, with "Save & add another"
 * for entering many in a row. Saving goes through the same path as before
 * (useCreateTransaction: insert, then the wallet balance RPCs; offline queue).
 */
export function QuickAddSheet({ open, onOpenChange, prefill }: { open: boolean; onOpenChange: (o: boolean) => void; prefill?: QuickAddPrefill | null }) {
  const { user } = useAuth();
  const { data: accounts = [] } = useAccounts();
  const { data: transactions = [] } = useTransactions();
  const { data: trips = [] } = useTrips();
  const { data: categories = [] } = useCategories();
  const createCategory = useCreateCategory();
  const createTransaction = useCreateTransaction();
  const createAccount = useCreateAccount();
  const { recordServiceCharge } = useServiceChargeExpense();
  const checkBudgetAlert = useBudgetAlertCheck();
  const { toast } = useToast();

  const [type, setType] = useState<TxKind>("expense");
  const [amount, setAmount] = useState(""); // clean, e.g. "1234.5"
  const [accountId, setAccountId] = useState("");
  const [toAccountId, setToAccountId] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(toLocalISODate(new Date()));
  const [tripId, setTripId] = useState("none");
  const [ccMode, setCcMode] = useState<"amount" | "rate">("amount");
  const [received, setReceived] = useState("");
  const [rate, setRate] = useState("");
  const [transferCharge, setTransferCharge] = useState("");
  const [serviceCharge, setServiceCharge] = useState(false);
  const [serviceChargeAmount, setServiceChargeAmount] = useState("");
  const [more, setMore] = useState(false);
  const [picker, setPicker] = useState<Picker>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ text: string; n: number } | null>(null);

  const amountRef = useRef<HTMLInputElement>(null);
  // One id per entry: a retry after a failure can never save it twice.
  const attempt = useRef<{ id: string; chargeId: string; mainSaved: boolean } | null>(null);
  const busy = useRef(false);

  const today = toLocalISODate(new Date());
  const from = accounts.find((a) => a.id === accountId);
  const to = accounts.find((a) => a.id === toAccountId);
  const currency = (from?.currency || "LKR") as Currency;
  const isCross = type === "transfer" && !!from && !!to && from.currency !== to.currency;
  // Your remembered choices; refreshed on open and after every save.
  const [prefs, setPrefs] = useState(() => loadPrefs(user?.id));
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const steps = prefs.steps?.[currency] ?? quickSteps(currency);
  const recent = useMemo(() => recentCategories(transactions, type, 6), [transactions, type]);
  const frequent = useMemo(() => frequentCategories(transactions, type, today), [transactions, type, today]);
  const chips = useMemo(() => {
    const c = category && !recent.includes(category) ? [category, ...recent] : recent;
    return c.slice(0, 6);
  }, [recent, category]);

  const focusAmount = useCallback(() => {
    // preventScroll: iOS would otherwise slide the page to "show" the field.
    requestAnimationFrame(() => amountRef.current?.focus({ preventScroll: true }));
  }, []);

  // Start fresh each time it opens, from the choices you used last.
  const startType = useCallback(
    (t: TxKind, p0?: typeof prefs) => {
      const prefs = p0 ?? prefsRef.current;
      setType(t);
      const valid = (id?: string) => (id && accounts.some((a) => a.id === id) ? id : "");
      if (t === "transfer") {
        setAccountId(valid(prefs.transfer.fromId) || valid(prefs.expense.accountId) || accounts[0]?.id || "");
        setToAccountId(valid(prefs.transfer.toId));
        setCategory("");
      } else {
        const p = prefs[t];
        setAccountId(valid(p.accountId) || valid(prefs.expense.accountId) || accounts[0]?.id || "");
        setToAccountId("");
        // Only a category you chose yourself last time — never a guess.
        setCategory(p.category ?? "");
      }
    },
    [accounts],
  );

  useEffect(() => {
    if (!open) return;
    const fresh = loadPrefs(user?.id);
    setPrefs(fresh);
    startType(fresh.lastType, fresh);
    setAmount(prefill?.amount ? cleanAmount(prefill.amount) : "");
    if (prefill?.category) setCategory(prefill.category);
    if (prefill?.accountId) setAccountId(prefill.accountId);
    setDescription("");
    setDate(toLocalISODate(new Date()));
    setTripId("none");
    setReceived(""); setRate(""); setTransferCharge("");
    setServiceCharge(false); setServiceChargeAmount("");
    setMore(false); setPicker(null); setError(null); setSaved(null);
    attempt.current = null;
    if (!prefill?.amount) focusAmount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Accounts may arrive after the sheet opens.
  useEffect(() => {
    if (open && !accountId && accounts.length) startType(type);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts.length, open]);

  // Any change to what's being entered starts a new entry (new id).
  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    if (!attempt.current?.mainSaved) attempt.current = null;
    setError(null);
    set(v);
  };

  // No wallets yet: a "Cash" wallet is made on the first save (as before).
  const NEW_CASH = "__new_cash__";
  const state = {
    type, amount, accountId: accountId || (accounts.length === 0 && type !== "transfer" ? NEW_CASH : ""), toAccountId, category, crossCurrency: isCross, ccMode, received, rate,
    serviceCharge, serviceChargeAmount,
  };
  const problem = validateQuickAdd(state);

  const save = async (another: boolean) => {
    if (busy.current) return; // double taps
    if (problem) {
      setError(problem);
      haptic("warning");
      if (problem === "Enter an amount") focusAmount();
      return;
    }
    busy.current = true;
    setSaving(true);
    setError(null);
    attempt.current ??= { id: newId(), chargeId: newId(), mainSaved: false };
    const a = attempt.current;
    const value = toCents(amount) / 100;
    let queued = false;
    try {
      let walletId = accountId;
      if (!walletId) {
        const cash = await createAccount.mutateAsync({ name: "Cash", type: "cash", balance: 0 });
        walletId = cash.id;
        setAccountId(cash.id);
      }
      if (!a.mainSaved) {
        const row: Omit<TablesInsert<"transactions">, "user_id"> = {
          id: a.id,
          account_id: walletId,
          type,
          amount: value,
          currency: from?.currency || "LKR",
          category: type === "transfer" ? "Transfer" : category,
          description: description.trim() || (type === "transfer" ? "Transfer" : category),
          date,
          to_account_id: type === "transfer" ? toAccountId : null,
          trip_id: tripId !== "none" ? tripId : null,
        };
        if (isCross) {
          Object.assign(row, crossCurrency(ccMode, value, Number(received) || 0, Number(rate) || 0, Number(transferCharge) || 0));
        }
        const res = await createTransaction.mutateAsync(row);
        queued = !!(res as { __offline?: boolean } | null)?.__offline;
        a.mainSaved = true;
      }
      const charge = serviceCharge ? Number(serviceChargeAmount) || 0 : 0;
      if (charge > 0) {
        const label = `Service charge — ${type === "transfer" ? "Transfer" : description.trim() || category}`;
        if (isOffline()) {
          // Same category the online path uses, queued with the rest.
          const util = categories.find((c) => !c.parent_id && c.name === "Utilities");
          await createTransaction.mutateAsync({
            id: a.chargeId,
            account_id: walletId, type: "expense", amount: charge, currency: from?.currency || "LKR",
            category: util ? "Utilities > Bank Transfer" : "Bank Transfer", description: label, date,
          });
        } else {
          await recordServiceCharge({ amount: charge, currency: from?.currency || "LKR", accountId: walletId, date, description: label });
        }
      }

      // Saved. Remember the choices and either close or get ready for the next one.
      const nextPrefs = rememberSaved(prefs, { type, accountId: walletId, toAccountId, category });
      savePrefs(user?.id, nextPrefs);
      setPrefs(nextPrefs);
      checkBudgetAlert(type === "transfer" ? "Transfer" : category, type);
      haptic("success");
      const text = `${formatCurrency(value, currency)} · ${type === "transfer" ? `${from?.name} → ${to?.name}` : leaf(category)}${queued ? " · will sync when online" : ""}`;
      attempt.current = null;
      if (another) {
        setSaved((s) => ({ text, n: (s?.n ?? 0) + 1 }));
        setAmount("");
        setDescription("");
        setReceived(""); setRate(""); setTransferCharge("");
        setServiceCharge(false); setServiceChargeAmount("");
        focusAmount();
      } else {
        toast({ title: "Saved", description: text });
        onOpenChange(false);
      }
    } catch (e) {
      // Keep everything as typed so it can be retried safely (same id).
      haptic("error");
      setError(a.mainSaved ? `Saved, but the service charge failed: ${errorMessage(e)}. Tap Save to retry it.` : errorMessage(e));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  // Clear the "saved" note after a moment.
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved((s) => (s ? { ...s, text: "" } : s)), 2500);
    return () => clearTimeout(t);
  }, [saved]);

  const onAmountKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void save(!(e.metaKey || e.ctrlKey)); // Enter = save & add another; ⌘/Ctrl+Enter = save & close
    }
  };

  const display = formatAmountInput(amount);
  const sym = CURRENCY_SYMBOLS[currency] ?? currency;

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent className="glass-card border-glass-border">
        <ResponsiveDialogHeader className="sr-only">
          <ResponsiveDialogTitle>Quick Add</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(true);
          }}
          className="space-y-4"
          aria-busy={saving}
        >
          {/* Header */}
          <div className="flex items-center justify-between -mt-1">
            <button type="button" onClick={() => onOpenChange(false)} aria-label="Close" className="h-10 w-10 -ml-2 rounded-full flex items-center justify-center text-muted-foreground hover:bg-secondary">
              <X className="h-5 w-5" />
            </button>
            <h2 className="text-base font-semibold">Quick Add</h2>
            <span className="h-10 w-10 text-[11px] text-muted-foreground flex items-center justify-end" aria-live="polite">
              {saved && saved.n > 0 ? `${saved.n} added` : ""}
            </span>
          </div>

          {/* Type */}
          <div role="radiogroup" aria-label="Type" className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-secondary">
            {TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={type === t.value}
                onClick={() => { if (t.value !== type) { haptic("select"); attempt.current = null; startType(t.value); setError(null); } }}
                className={cn("h-9 rounded-lg text-sm font-medium transition-colors", type === t.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground")}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Saved note (for "add another") */}
          {saved?.text ? (
            <div role="status" className="flex items-center gap-2 rounded-xl bg-primary/10 text-primary px-3 py-2 text-sm">
              <Check className="h-4 w-4 shrink-0" /> <span className="truncate">Saved {saved.text}</span>
            </div>
          ) : null}

          {/* Amount */}
          <div className="rounded-2xl bg-secondary/60 border border-glass-border px-4 pt-3 pb-3 space-y-3">
            <label className="flex items-center gap-2">
              <span className="text-2xl font-semibold text-muted-foreground shrink-0">{sym}</span>
              <input
                ref={amountRef}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                enterKeyHint="next"
                aria-label={`Amount in ${currency}`}
                value={display}
                onChange={(e) => edit(setAmount)(cleanAmount(e.target.value))}
                onKeyDown={onAmountKey}
                placeholder="0"
                className="min-w-0 flex-1 bg-transparent border-0 outline-none text-right text-[2.5rem] leading-none font-bold tracking-tight tabular-nums placeholder:text-muted-foreground/40"
              />
              {amount && (
                <button type="button" aria-label="Delete last digit" onClick={() => edit(setAmount)(backspace(amount))} className="h-10 w-10 shrink-0 rounded-full flex items-center justify-center text-muted-foreground hover:bg-background/60">
                  <Delete className="h-5 w-5" />
                </button>
              )}
            </label>
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {steps.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => { haptic("light"); edit(setAmount)(addToAmount(amount, st)); }}
                  className="shrink-0 h-9 px-3 rounded-full text-xs font-medium bg-background/70 border border-border text-muted-foreground hover:text-foreground"
                >
                  +{st.toLocaleString("en-US")}
                </button>
              ))}
              {amount && (
                <button type="button" onClick={() => { edit(setAmount)(""); focusAmount(); }} className="shrink-0 h-9 px-3 rounded-full text-xs font-medium bg-background/70 border border-border text-muted-foreground hover:text-destructive">
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Wallet(s) */}
          {type === "transfer" ? (
            <div className="space-y-1.5">
              <WalletButton label="From" account={from} onClick={() => setPicker("from")} />
              <div className="flex justify-center -my-1"><ArrowDown className="h-4 w-4 text-muted-foreground" /></div>
              <WalletButton label="To" account={to} placeholder="Choose a wallet" onClick={() => setPicker("to")} />
            </div>
          ) : (
            <WalletButton label={type === "income" ? "Into" : "From"} account={from} placeholder="Choose a wallet" onClick={() => setPicker("from")} />
          )}

          {/* Converting between currencies (needed for these transfers) */}
          {isCross && from && to && (
            <div className="rounded-xl bg-muted/50 p-3 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-muted-foreground">{from.currency} → {to.currency}</p>
                <div className="flex rounded-md border border-border overflow-hidden text-[11px]">
                  {(["amount", "rate"] as const).map((m) => (
                    <button key={m} type="button" onClick={() => setCcMode(m)} className={cn("px-2.5 py-1.5", ccMode === m ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground")}>
                      {m === "amount" ? "Amount received" : "Rate"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {ccMode === "amount" ? (
                  <div className="space-y-1">
                    <Label className="text-xs">Received ({to.currency})</Label>
                    <Input aria-label={`Received (${to.currency})`} type="text" inputMode="decimal" value={formatAmountInput(received)} onChange={(e) => edit(setReceived)(cleanAmount(e.target.value))} placeholder="0" className="bg-secondary text-base" />
                  </div>
                ) : (
                  <div className="space-y-1">
                    <Label className="text-xs">1 {from.currency} = ? {to.currency}</Label>
                    <Input aria-label="Exchange rate" type="text" inputMode="decimal" value={rate} onChange={(e) => edit(setRate)(e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 97.87" className="bg-secondary text-base" />
                  </div>
                )}
                <div className="space-y-1">
                  <Label className="text-xs">Charge ({to.currency})</Label>
                  <Input aria-label={`Transfer charge (${to.currency})`} type="text" inputMode="decimal" value={formatAmountInput(transferCharge)} onChange={(e) => edit(setTransferCharge)(cleanAmount(e.target.value))} placeholder="0" className="bg-secondary text-base" />
                </div>
              </div>
              {toCents(amount) > 0 && (ccMode === "amount" ? Number(received) > 0 : Number(rate) > 0) && (
                <p className="text-xs text-muted-foreground">
                  {ccMode === "amount"
                    ? <>Rate: 1 {from.currency} = <b className="text-foreground">{crossCurrency("amount", toCents(amount) / 100, Number(received), 0, Number(transferCharge) || 0).exchange_rate.toFixed(4)}</b> {to.currency}</>
                    : <>Arrives: <b className="text-foreground">{formatCurrency((toCents(amount) / 100) * Number(rate) - (Number(transferCharge) || 0), to.currency as Currency)}</b></>}
                </p>
              )}
            </div>
          )}

          {/* Category */}
          {type !== "transfer" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-muted-foreground">Category</Label>
                <button type="button" onClick={() => setPicker("category")} className="h-8 px-2 -mr-2 text-xs font-medium text-primary flex items-center gap-0.5">
                  {category && !chips.includes(category) ? pretty(category) : "All categories"} <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
              {chips.length > 0 ? (
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
                  {chips.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={category === c}
                      onClick={() => { haptic("select"); edit(setCategory)(c); }}
                      className={cn("shrink-0 h-10 px-3.5 rounded-full border text-sm whitespace-nowrap", category === c ? "bg-primary text-primary-foreground border-primary" : "bg-secondary border-border text-muted-foreground")}
                    >
                      {leaf(c)}
                    </button>
                  ))}
                </div>
              ) : (
                <button type="button" onClick={() => setPicker("category")} className="w-full h-11 rounded-xl border border-dashed border-border text-sm text-muted-foreground">
                  Choose a category
                </button>
              )}
            </div>
          )}

          {/* Note + date */}
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Note (optional)"
              aria-label="Description"
              enterKeyHint="done"
              className="bg-secondary h-11 text-base"
            />
            <label className="relative h-11 px-3 rounded-md border border-input bg-secondary flex items-center gap-1.5 text-sm">
              <CalendarDays className="h-4 w-4 text-muted-foreground" />
              <span>{date === today ? "Today" : new Date(date + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
              <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Date" className="absolute inset-0 opacity-0 w-full h-full" />
            </label>
          </div>

          {/* More details */}
          <div className="rounded-xl bg-muted/30">
            <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more} className="w-full h-11 px-3 flex items-center justify-between text-sm text-muted-foreground">
              <span>More details{serviceCharge || tripId !== "none" ? " · set" : ""}</span>
              <ChevronDown className={cn("h-4 w-4 transition-transform motion-reduce:transition-none", more && "rotate-180")} />
            </button>
            {more && (
              <div className="px-3 pb-3 space-y-3">
                {trips.some((t) => t.is_active) && (
                  <div className="space-y-1">
                    <Label className="text-xs">Trip</Label>
                    <Select value={tripId} onValueChange={setTripId}>
                      <SelectTrigger className="bg-secondary"><SelectValue placeholder="No trip" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No trip</SelectItem>
                        {trips.filter((t) => t.is_active).map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Checkbox id="qa-sc" checked={serviceCharge} onCheckedChange={(v) => edit(setServiceCharge)(v === true)} />
                    <Label htmlFor="qa-sc" className="text-sm cursor-pointer">Service charge applies</Label>
                  </div>
                  {serviceCharge && (
                    <div className="pl-6 space-y-1">
                      <Input aria-label="Service charge amount" type="text" inputMode="decimal" value={formatAmountInput(serviceChargeAmount)} onChange={(e) => edit(setServiceChargeAmount)(cleanAmount(e.target.value))} placeholder={`Charge (${currency})`} className="bg-secondary text-base" />
                      <p className="text-[11px] text-muted-foreground">Saved as a separate expense under Utilities › Bank Transfer.</p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {error && <p role="alert" className="text-sm text-destructive text-center">{error}</p>}

          {/* Save */}
          <div className="sticky bottom-0 z-10 -mx-4 px-4 pt-2 pb-1 bg-card grid grid-cols-[auto_1fr] gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void save(false)}
              className="h-12 px-5 rounded-xl border border-border bg-secondary text-sm font-semibold disabled:opacity-60"
            >
              Save
            </button>
            <button
              type="submit"
              disabled={saving}
              className={cn("h-12 rounded-xl bg-primary text-primary-foreground text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-70", problem && "opacity-60")}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Save &amp; add another
            </button>
          </div>
        </form>

        {/* Wallet / category pickers: a sheet over the sheet */}
        {picker && (
          <div className="absolute inset-0 z-30 flex flex-col justify-end">
            <button type="button" aria-label="Close" className="absolute inset-0 bg-background/60 backdrop-blur-[1px]" onClick={() => setPicker(null)} />
            <div role="dialog" aria-label={picker === "category" ? "Choose a category" : "Choose a wallet"} className="relative max-h-[85%] flex flex-col rounded-t-2xl border-t border-border bg-card shadow-2xl">
              <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-muted" />
              {picker === "category" ? (
                <CategoryPicker
                  kind={type === "income" ? "income" : "expense"}
                  value={category}
                  recent={recent}
                  frequent={frequent}
                  categories={categories}
                  onCreate={async (name, parentId) => {
                    await createCategory.mutateAsync({ name, parent_id: parentId, kind: type === "income" ? "income" : "expense" });
                  }}
                  onPick={(c) => { haptic("select"); edit(setCategory)(c); setPicker(null); }}
                />
              ) : (
                <div className="overflow-y-auto overscroll-contain p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] space-y-1">
                  <p className="px-1 pb-1 text-sm font-semibold">{picker === "to" ? "To which wallet?" : type === "income" ? "Into which wallet?" : "From which wallet?"}</p>
                  {accounts.map((acc) => {
                    const blocked = type === "transfer" && (picker === "to" ? acc.id === accountId : acc.id === toAccountId);
                    const selected = picker === "to" ? acc.id === toAccountId : acc.id === accountId;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        disabled={blocked}
                        onClick={() => {
                          haptic("select");
                          if (picker === "to") edit(setToAccountId)(acc.id);
                          else edit(setAccountId)(acc.id);
                          setPicker(null);
                        }}
                        className={cn("w-full min-h-12 px-3 py-2 rounded-xl flex items-center justify-between text-left disabled:opacity-35", selected ? "bg-primary/10" : "hover:bg-secondary")}
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-medium truncate">{acc.name}</span>
                          <span className="block text-[11px] text-muted-foreground">{acc.currency}{blocked ? " · already chosen" : ""}</span>
                        </span>
                        <span className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-sm">{formatCurrency(Number(acc.balance), acc.currency as Currency)}</span>
                          {selected && <Check className="h-4 w-4 text-primary" />}
                        </span>
                      </button>
                    );
                  })}
                  {accounts.length === 0 && <p className="text-sm text-muted-foreground p-2">Add a wallet first on the Wallets page.</p>}
                </div>
              )}
            </div>
          </div>
        )}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function WalletButton({ label, account, placeholder, onClick }: { label: string; account?: { name: string; balance: number; currency: string }; placeholder?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="w-full min-h-12 px-3 py-2 rounded-xl bg-secondary/60 border border-border flex items-center justify-between text-left">
      <span className="flex items-center gap-2 min-w-0">
        <span className="text-xs text-muted-foreground w-10 shrink-0">{label}</span>
        <span className="text-sm font-medium truncate">{account ? account.name : placeholder ?? "Choose"}</span>
      </span>
      <span className="flex items-center gap-1.5 shrink-0">
        {account && <span className="text-xs font-mono text-muted-foreground">{formatCurrency(Number(account.balance), account.currency as Currency)}</span>}
        <ChevronDown className="h-4 w-4 text-muted-foreground" />
      </span>
    </button>
  );
}

interface Cat { id: string; name: string; parent_id: string | null; kind: string }

function CategoryPicker({ kind, value, recent, frequent, categories, onPick, onCreate }: {
  kind: "income" | "expense";
  value: string;
  recent: string[];
  frequent: string[];
  categories: Cat[];
  onPick: (c: string) => void;
  onCreate: (name: string, parentId: string | null) => Promise<void>;
}) {
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const parents = categories.filter((c) => !c.parent_id && (c.kind === kind || c.kind === "both"));
  const all = parents.flatMap((p) => [p.name, ...categories.filter((c) => c.parent_id === p.id).map((c) => `${p.name} > ${c.name}`)]);
  const needle = q.trim().toLowerCase();
  const matches = needle ? all.filter((c) => c.toLowerCase().includes(needle)) : [];
  // "Parent > New" adds under that parent; anything else becomes a new main category.
  const [pName, cName] = q.includes(">") ? q.split(">").map((s) => s.trim()) : [null, q.trim()];
  const parent = pName ? parents.find((p) => p.name.toLowerCase() === pName.toLowerCase()) : null;
  const newName = pName && parent ? `${parent.name} > ${cName}` : cName;
  const canCreate = !!cName && !all.some((c) => c.toLowerCase() === newName.toLowerCase()) && (!pName || !!parent);

  const Chip = ({ c }: { c: string }) => (
    <button type="button" onClick={() => onPick(c)} className={cn("h-9 px-3 rounded-full border text-sm", value === c ? "bg-primary text-primary-foreground border-primary" : "bg-secondary border-border")}>
      {pretty(c)}
    </button>
  );

  return (
    <div className="flex flex-col min-h-0">
      <div className="p-3 pb-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search or add a category" aria-label="Search categories" className="pl-9 bg-secondary h-11 text-base" />
        </div>
      </div>
      <div className="overflow-y-auto overscroll-contain px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] space-y-4">
        {needle ? (
          <div className="space-y-1">
            {matches.map((c) => (
              <button key={c} type="button" onClick={() => onPick(c)} className="w-full min-h-11 px-3 rounded-lg text-left text-sm hover:bg-secondary flex items-center justify-between">
                {pretty(c)} {value === c && <Check className="h-4 w-4 text-primary" />}
              </button>
            ))}
            {canCreate && (
              <button
                type="button"
                disabled={creating}
                onClick={async () => {
                  setCreating(true);
                  try {
                    await onCreate(cName, parent?.id ?? null);
                    onPick(newName);
                  } finally {
                    setCreating(false);
                  }
                }}
                className="w-full min-h-11 px-3 rounded-lg text-left text-sm text-primary hover:bg-secondary flex items-center gap-2"
              >
                {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add "{pretty(newName)}"
              </button>
            )}
            {!matches.length && !canCreate && <p className="text-sm text-muted-foreground px-1">Nothing matches.</p>}
            <p className="text-[11px] text-muted-foreground px-1">Tip: type "Food &gt; Snacks" to add it under Food.</p>
          </div>
        ) : (
          <>
            {recent.length > 0 && (
              <section className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Recent</p>
                <div className="flex flex-wrap gap-1.5">{recent.map((c) => <Chip key={c} c={c} />)}</div>
              </section>
            )}
            {frequent.length > 0 && (
              <section className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Most used (90 days)</p>
                <div className="flex flex-wrap gap-1.5">{frequent.map((c) => <Chip key={c} c={c} />)}</div>
              </section>
            )}
            <section className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">All</p>
              {parents.map((p) => {
                const kids = categories.filter((c) => c.parent_id === p.id);
                return (
                  <div key={p.id} className="py-1">
                    <button type="button" onClick={() => onPick(p.name)} className="w-full min-h-10 px-2 rounded-lg text-left text-sm font-medium hover:bg-secondary flex items-center justify-between">
                      {p.name} {value === p.name && <Check className="h-4 w-4 text-primary" />}
                    </button>
                    {kids.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pl-2 pt-1">
                        {kids.map((k) => <Chip key={k.id} c={`${p.name} > ${k.name}`} />)}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

