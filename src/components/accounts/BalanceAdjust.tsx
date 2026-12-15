import { useState } from "react";
import { Loader2, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCreateTransaction } from "@/hooks/useTransactions";
import { useToast } from "@/hooks/use-toast";
import { formatCurrency, Currency } from "@/lib/data";
import { errorMessage, toLocalISODate } from "@/lib/utils";
import { BALANCE_ADJUSTMENT } from "@/lib/flows";

/**
 * "What's really in this wallet?" — type the actual balance and the difference
 * is recorded as a Balance adjustment entry (not counted as spending or income).
 */
export function BalanceAdjust({ accountId, balance, currency, onDone }: {
  accountId: string;
  balance: number;
  currency: string;
  onDone?: () => void;
}) {
  const [actual, setActual] = useState("");
  const createTx = useCreateTransaction();
  const { toast } = useToast();
  const target = parseFloat(actual);
  const diff = Number.isFinite(target) ? Math.round((target - balance) * 100) / 100 : 0;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(target) || diff === 0) return;
    try {
      await createTx.mutateAsync({
        account_id: accountId,
        type: diff > 0 ? "income" : "expense",
        amount: Math.abs(diff),
        currency,
        category: BALANCE_ADJUSTMENT,
        description: `Balance set to ${formatCurrency(target, currency as Currency)}`,
        date: toLocalISODate(new Date()),
      });
      toast({ title: "Balance corrected", description: `${diff > 0 ? "+" : "−"}${formatCurrency(Math.abs(diff), currency as Currency)} recorded as an adjustment.` });
      setActual("");
      onDone?.();
    } catch (err) {
      toast({ title: "Error", description: errorMessage(err), variant: "destructive" });
    }
  };

  return (
    <form onSubmit={save} className="rounded-xl border border-border p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Scale className="h-4 w-4 text-primary" />
        <p className="text-sm font-semibold">Set actual balance</p>
      </div>
      <p className="text-xs text-muted-foreground">
        App shows {formatCurrency(balance, currency as Currency)}. If the bank or your cash says something else, type it here —
        the difference is saved as a “{BALANCE_ADJUSTMENT}” entry, not as spending.
      </p>
      <Input
        type="number"
        step="0.01"
        value={actual}
        onChange={(e) => setActual(e.target.value)}
        placeholder="Actual balance"
        className="bg-secondary"
      />
      {Number.isFinite(target) && diff !== 0 && (
        <p className={`text-xs font-medium ${diff > 0 ? "text-success" : "text-destructive"}`}>
          Adjustment: {diff > 0 ? "+" : "−"}{formatCurrency(Math.abs(diff), currency as Currency)}
        </p>
      )}
      <Button type="submit" variant="outline" className="w-full" disabled={!Number.isFinite(target) || diff === 0 || createTx.isPending}>
        {createTx.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
        Save adjustment
      </Button>
    </form>
  );
}
