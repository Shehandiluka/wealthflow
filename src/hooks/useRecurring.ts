import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { applyTransactionBalance, type Transaction } from "@/hooks/useTransactions";
import { advanceDue } from "@/lib/schedule";
import { toLocalISODate } from "@/lib/utils";

export interface RecurringTransaction {
  id: string;
  user_id: string;
  account_id: string;
  to_account_id: string | null;
  type: string;
  amount: number;
  currency: string;
  category: string;
  description: string;
  frequency: string;
  next_due: string;
  is_active: boolean;
  debt_id?: string | null;
  /** Bill reminder: never posted automatically; marked paid by hand. */
  remind_only?: boolean;
  created_at: string;
  updated_at: string;
}

export function useRecurringTransactions() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["recurring-transactions", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("recurring_transactions")
        .select("*")
        .order("next_due");
      if (error) throw error;
      return data as unknown as RecurringTransaction[];
    },
    enabled: !!user,
  });
}

export function useCreateRecurring() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (
      item: Omit<RecurringTransaction, "id" | "user_id" | "created_at" | "updated_at" | "is_active">
    ) => {
      // Just schedule the rule — do NOT create a transaction or touch any
      // balance here. The scheduled process-recurring function is what
      // actually fires a payment, and only once next_due has genuinely
      // arrived. Firing immediately on creation double-charged every debt's
      // first EMI (and any other recurring rule) the moment it was added,
      // regardless of how far away its real due date was.
      const { data, error } = await supabase
        .from("recurring_transactions")
        .insert({ ...item, user_id: user!.id })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["recurring-transactions"] });
    },
  });
}

export function useToggleRecurring() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
      const { error } = await supabase
        .from("recurring_transactions")
        .update({ is_active })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["recurring-transactions"] }),
  });
}

export function useDeleteRecurring() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("recurring_transactions")
        .delete()
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["recurring-transactions"] }),
  });
}

/**
 * A bill reminder was paid: record it as a normal transaction (same balance
 * rules as any entry) and move the reminder to its next due date.
 */
export function useMarkBillPaid() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (input: { item: RecurringTransaction; amount?: number; accountId?: string; date?: string }) => {
      const { item } = input;
      const { data, error } = await supabase
        .from("transactions")
        .insert({
          user_id: user!.id,
          account_id: input.accountId ?? item.account_id,
          to_account_id: item.to_account_id,
          type: item.type,
          amount: input.amount ?? item.amount,
          currency: item.currency,
          category: item.category,
          description: item.description,
          date: input.date ?? toLocalISODate(new Date()),
          debt_id: item.debt_id ?? null,
        })
        .select()
        .single();
      if (error) throw error;
      await applyTransactionBalance(data as Transaction);
      const { error: e2 } = await supabase
        .from("recurring_transactions")
        .update({ next_due: advanceDue(item.next_due, item.frequency) })
        .eq("id", item.id);
      if (e2) throw e2;
      return data;
    },
    onSuccess: () => {
      for (const k of ["recurring-transactions", "transactions", "accounts", "debts"]) qc.invalidateQueries({ queryKey: [k] });
    },
  });
}

/** Skip this bill once (e.g. nothing to pay this month): move to the next due date only. */
export function useSkipBill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (item: RecurringTransaction) => {
      const { error } = await supabase
        .from("recurring_transactions")
        .update({ next_due: advanceDue(item.next_due, item.frequency) })
        .eq("id", item.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["recurring-transactions"] }),
  });
}
