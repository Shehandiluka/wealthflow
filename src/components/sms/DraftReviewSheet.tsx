import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, Loader2, MessageSquareText, MoreHorizontal, Trash2, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useAccounts } from "@/hooks/useAccounts";
import { useTransactions, useCreateTransaction } from "@/hooks/useTransactions";
import { useExchangeRates } from "@/hooks/useExchangeRates";
import { useSmsImports, type SmsImport } from "@/hooks/useSmsImports";
import { useToast } from "@/hooks/use-toast";
import { CategorySelect } from "@/components/CategorySelect";
import { Input } from "@/components/ui/input";
import { ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader, ResponsiveDialogTitle } from "@/components/ui/responsive-dialog";
import { ConfirmSmsDialog, convertAmount, describeSms, detectSmsCurrency, pickAccountId } from "@/components/sms/ConfirmSmsDialog";
import { buildReviewTx, choicesFor, pendingDrafts, walletOptions, type ChoiceInfo, type DraftChoice } from "@/lib/draftReview";
import { recentCategories, cleanAmount, formatAmountInput } from "@/lib/quickAdd";
import { formatCurrency, Currency } from "@/lib/data";
import { newId } from "@/lib/offline";
import { haptic } from "@/lib/haptics";
import { cn, errorMessage } from "@/lib/utils";

const leaf = (c: string) => c.split(">").pop()!.trim();
const memoKey = (uid: string) => `wf-draft-review-${uid}`;
type Memo = Partial<Record<DraftChoice, string>>; // last category used per answer

function loadMemo(uid?: string): Memo {
  try {
    return uid ? JSON.parse(localStorage.getItem(memoKey(uid)) || "{}") : {};
  } catch {
    return {};
  }
}

/**
 * One bank message at a time: "What was this?" → one more detail → saved.
 * Opens by itself when new bank messages arrive (see DraftReviewPrompt).
 */
export function DraftReviewSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { user } = useAuth();
  const { data: drafts = [] } = useSmsImports();
  const { data: accounts = [] } = useAccounts();
  const { data: transactions = [] } = useTransactions();
  const { data: rates } = useExchangeRates();
  const createTx = useCreateTransaction();
  const qc = useQueryClient();
  const { toast } = useToast();

  const [skipped, setSkipped] = useState<string[]>([]);
  const queue = useMemo(() => pendingDrafts(drafts).filter((d) => !skipped.includes(d.id)), [drafts, skipped]);
  const sms: SmsImport | undefined = queue[0];

  const [choice, setChoice] = useState<ChoiceInfo | null>(null);
  const [walletId, setWalletId] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [person, setPerson] = useState("");
  const [otherId, setOtherId] = useState("");
  const [otherAmount, setOtherAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSms, setShowSms] = useState(false);
  const [full, setFull] = useState<SmsImport | null>(null);
  const [done, setDone] = useState(0);
  const attempt = useRef<{ draft: string; id: string } | null>(null);

  const direction: "in" | "out" = sms?.parsed_type === "income" ? "in" : "out";
  const wallet = accounts.find((a) => a.id === walletId);
  const smsCurrency = sms ? detectSmsCurrency(sms.message) : null;
  const other = accounts.find((a) => a.id === otherId);

  // A new message: start from its own details.
  useEffect(() => {
    if (!sms) return;
    setChoice(null);
    setError(null);
    setShowSms(false);
    setPerson("");
    setOtherId("");
    setOtherAmount("");
    setWalletId(pickAccountId(sms, accounts));
    attempt.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sms?.id, accounts.length]);

  // Amount in the wallet's currency (converted if the bank wrote another one).
  useEffect(() => {
    if (!sms || sms.parsed_amount == null || !wallet) return;
    const v = smsCurrency && smsCurrency !== wallet.currency && rates
      ? convertAmount(sms.parsed_amount, smsCurrency, wallet.currency as Currency, rates)
      : sms.parsed_amount;
    setAmount(String(Math.round(v * 100) / 100));
  }, [sms, wallet, smsCurrency, rates]);

  useEffect(() => {
    if (open) {
      setSkipped([]);
      setDone(0);
    }
  }, [open]);

  // Nothing left: close (with a short thank-you if something was saved).
  useEffect(() => {
    if (open && !sms) {
      if (done > 0) toast({ title: `All done — ${done} saved` });
      onOpenChange(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sms]);

  const kind = choice?.id === "income" || choice?.id === "repaid" ? "income" : "expense";
  const recent = useMemo(() => recentCategories(transactions, kind, 8), [transactions, kind]);
  const pick = (c: ChoiceInfo) => {
    haptic("select");
    setChoice(c);
    setError(null);
    const memo = loadMemo(user?.id);
    setCategory(memo[c.id] ?? (c.id === "income" ? "" : sms?.suggested_category ?? ""));
    if (c.needs === "wallet") {
      const opts = walletOptions(c.id, walletId, accounts);
      setOtherId(opts[0]?.id ?? "");
    }
  };

  const removeDraft = async (id: string) => {
    await supabase.from("sms_imports").delete().eq("id", id);
    qc.invalidateQueries({ queryKey: ["sms_imports"] });
  };

  const save = async () => {
    if (!sms || !wallet || !choice || saving) return;
    const tx = buildReviewTx({
      choice: choice.id,
      amount: parseFloat(amount) || 0,
      bankWallet: wallet,
      date: (sms.parsed_date ?? sms.received_at).slice(0, 10),
      description: describeSms(sms.sender, sms.message),
      category,
      person,
      otherWallet: other,
      otherAmount: parseFloat(otherAmount) || undefined,
    });
    if (typeof tx === "string") {
      setError(tx);
      haptic("warning");
      return;
    }
    setSaving(true);
    setError(null);
    // Same id on a retry, so the same message is never saved twice.
    if (attempt.current?.draft !== sms.id) attempt.current = { draft: sms.id, id: newId() };
    try {
      await createTx.mutateAsync({ ...tx, id: attempt.current.id });
      if (category && user) {
        try {
          localStorage.setItem(memoKey(user.id), JSON.stringify({ ...loadMemo(user.id), [choice.id]: category }));
        } catch {
          /* ignore */
        }
      }
      await removeDraft(sms.id);
      haptic("success");
      setDone((n) => n + 1);
      setSkipped((s) => [...s, sms.id]); // move on right away
    } catch (e) {
      haptic("error");
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  if (!sms) return null;
  const choices = choicesFor(direction);
  const shown = parseFloat(amount) || sms.parsed_amount || 0;
  const cur = (wallet?.currency || smsCurrency || "LKR") as Currency;
  const diffCurrency = !!other && !!wallet && other.currency !== wallet.currency;

  return (
    <>
      <ResponsiveDialog open={open && !full} onOpenChange={onOpenChange}>
        <ResponsiveDialogContent className="glass-card border-glass-border">
          <ResponsiveDialogHeader className="sr-only">
            <ResponsiveDialogTitle>What was this?</ResponsiveDialogTitle>
          </ResponsiveDialogHeader>
          <div className="space-y-4">
            {/* Header */}
            <div className="flex items-center justify-between -mt-1">
              {choice ? (
                <button type="button" onClick={() => setChoice(null)} className="h-10 px-2 -ml-2 flex items-center gap-1 text-sm text-muted-foreground">
                  <ChevronLeft className="h-4 w-4" /> Back
                </button>
              ) : (
                <button type="button" onClick={() => onOpenChange(false)} aria-label="Later" className="h-10 w-10 -ml-2 rounded-full flex items-center justify-center text-muted-foreground hover:bg-secondary">
                  <X className="h-5 w-5" />
                </button>
              )}
              <span className="text-xs text-muted-foreground">{queue.length > 1 ? `1 of ${queue.length} new` : "New from your bank"}</span>
              <button type="button" onClick={() => setFull(sms)} aria-label="More options" className="h-10 w-10 -mr-2 rounded-full flex items-center justify-center text-muted-foreground hover:bg-secondary">
                <MoreHorizontal className="h-5 w-5" />
              </button>
            </div>

            {/* The message */}
            <div className="rounded-2xl bg-secondary/60 border border-glass-border p-4 text-center space-y-1">
              <div className={cn("inline-flex items-center gap-1 text-xs font-medium rounded-full px-2 py-0.5", direction === "in" ? "bg-success/15 text-success" : "bg-destructive/10 text-destructive")}>
                {direction === "in" ? <ArrowDownLeft className="h-3 w-3" /> : <ArrowUpRight className="h-3 w-3" />}
                {direction === "in" ? "Money in" : "Money out"}
              </div>
              <p className="text-3xl font-bold tracking-tight tabular-nums">{formatCurrency(shown, cur)}</p>
              <p className="text-sm text-muted-foreground line-clamp-2">{describeSms(sms.sender, sms.message).replace(/^\[SMS [^\]]+\]\s*/, "")}</p>
              <p className="text-[11px] text-muted-foreground">
                {wallet?.name ?? "Choose a wallet"} · {new Date(sms.received_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
              </p>
              <button type="button" onClick={() => setShowSms((s) => !s)} className="text-[11px] text-primary inline-flex items-center gap-1 pt-1">
                <MessageSquareText className="h-3 w-3" /> {showSms ? "Hide message" : "Show message"}
              </button>
              {showSms && <p className="text-[11px] text-left text-muted-foreground bg-background/60 rounded-lg p-2 whitespace-pre-wrap break-words">{sms.message}</p>}
            </div>

            {!choice ? (
              <>
                <p className="text-base font-semibold text-center">What was this?</p>
                <div className="grid grid-cols-2 gap-2">
                  {choices.map((c) => (
                    <button key={c.id} type="button" onClick={() => pick(c)} className="min-h-[76px] rounded-2xl border border-border bg-card hover:bg-secondary/60 p-3 text-left">
                      <span className="text-xl leading-none">{c.emoji}</span>
                      <span className="block text-sm font-semibold mt-1">{c.label}</span>
                      <span className="block text-[11px] text-muted-foreground">{c.hint}</span>
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between">
                  <button type="button" onClick={() => { setSkipped((s) => [...s, sms.id]); }} className="h-10 px-2 text-sm text-muted-foreground">
                    Ask me later
                  </button>
                  <button
                    type="button"
                    onClick={async () => { await removeDraft(sms.id); setSkipped((s) => [...s, sms.id]); }}
                    className="h-10 px-2 text-sm text-muted-foreground inline-flex items-center gap-1.5 hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" /> Not a payment
                  </button>
                </div>
              </>
            ) : (
              <div className="space-y-4">
                <p className="text-base font-semibold">{choice.emoji} {choice.label}</p>

                {choice.needs === "person" && (
                  <Input
                    autoFocus
                    value={person}
                    onChange={(e) => setPerson(e.target.value)}
                    placeholder={choice.id === "paid_person" ? "Who did you pay?" : "Who paid you?"}
                    aria-label="Name"
                    className="bg-secondary h-11 text-base"
                  />
                )}

                {(choice.needs === "category" || choice.needs === "person") && (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">{choice.needs === "person" ? "What for?" : "Category"}</p>
                    {recent.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {recent.map((c) => (
                          <button key={c} type="button" aria-pressed={category === c} onClick={() => { haptic("select"); setCategory(c); }}
                            className={cn("h-10 px-3.5 rounded-full border text-sm", category === c ? "bg-primary text-primary-foreground border-primary" : "bg-secondary border-border text-muted-foreground")}>
                            {leaf(c)}
                          </button>
                        ))}
                      </div>
                    )}
                    <CategorySelect value={category} onValueChange={setCategory} kind={kind} />
                  </div>
                )}

                {choice.needs === "wallet" && (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">{choice.id === "own_in" ? "From which wallet?" : choice.id === "cash_in" ? "Cash from which wallet?" : "Into which wallet?"}</p>
                    <div className="grid grid-cols-2 gap-2">
                      {walletOptions(choice.id, walletId, accounts).map((w) => (
                        <button key={w.id} type="button" onClick={() => { haptic("select"); setOtherId(w.id); setOtherAmount(""); }}
                          className={cn("rounded-xl border p-3 text-left", otherId === w.id ? "border-primary bg-primary/10" : "border-border bg-secondary/60")}>
                          <span className="block text-sm font-medium truncate">{w.name}</span>
                          <span className="block text-[11px] text-muted-foreground font-mono">{formatCurrency(Number(w.balance), w.currency as Currency)}</span>
                        </button>
                      ))}
                    </div>
                    {diffCurrency && other && (
                      <Input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Amount in ${other.currency}`}
                        value={formatAmountInput(otherAmount)}
                        onChange={(e) => setOtherAmount(cleanAmount(e.target.value))}
                        placeholder={`How much in ${other.currency}?`}
                        className="bg-secondary h-11 text-base"
                      />
                    )}
                  </div>
                )}

                {error && <p role="alert" className="text-sm text-destructive text-center">{error}</p>}
                <button type="button" onClick={() => void save()} disabled={saving}
                  className="w-full h-12 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 disabled:opacity-70">
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save{queue.length > 1 ? " & next" : ""}
                </button>
              </div>
            )}
          </div>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
      {/* Split, edit wallet/amount, or anything unusual: the full form */}
      <ConfirmSmsDialog sms={full} onClose={() => setFull(null)} />
    </>
  );
}
