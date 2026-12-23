import { useQuery, useMutation, useQueryClient, QueryClient } from "@tanstack/react-query";
import { dequeue, enqueue, isNetworkError, isOffline, newId, readQueue, type QueuedTransaction } from "@/lib/offline";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Tables, TablesInsert } from "@/integrations/supabase/types";

export type Transaction = Tables<"transactions">;

export function useTransactions() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["transactions", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("transactions")
        .select("*")
        .order("date", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as Transaction[];
    },
    enabled: !!user,
  });
}

async function updateBalance(accountId: string, amount: number) {
  const { error } = await supabase.rpc("update_account_balance", {
    _account_id: accountId,
    _amount: amount,
  });
  if (error) throw error;
}

async function updateDebt(debtId: string, amount: number) {
  const { error } = await supabase.rpc("update_debt_remaining", {
    _debt_id: debtId,
    _amount: amount,
  });
  if (error) throw error;
}

async function updateDebtInterestPaid(debtId: string, amount: number) {
  const { error } = await supabase.rpc("update_debt_interest_paid", {
    _debt_id: debtId,
    _amount: amount,
  });
  if (error) throw error;
}

/** Reverse the balance effect of an existing transaction */
export async function reverseTransactionBalance(tx: Transaction) {
  const sign = tx.type === "income" ? -1 : tx.type === "expense" ? 1 : 1;
  await updateBalance(tx.account_id, tx.amount * sign);
  if (tx.type === "transfer" && tx.to_account_id) {
    const rate = tx.exchange_rate || 1;
    const charge = tx.transfer_charge || 0;
    await updateBalance(tx.to_account_id, -(tx.amount * rate - charge));
  }
  if (tx.type === "expense" && tx.debt_id) {
    // Interest payments never touched the principal — only reverse what was
    // actually applied when this transaction was created.
    if (tx.is_interest_payment) {
      await updateDebtInterestPaid(tx.debt_id, -tx.amount);
    } else {
      await updateDebt(tx.debt_id, tx.amount);
    }
  }
}

/** Apply the balance effect of a transaction */
export async function applyTransactionBalance(tx: Transaction) {
  const sign = tx.type === "income" ? 1 : tx.type === "expense" ? -1 : -1;
  await updateBalance(tx.account_id, tx.amount * sign);
  if (tx.type === "transfer" && tx.to_account_id) {
    const rate = tx.exchange_rate || 1;
    const charge = tx.transfer_charge || 0;
    await updateBalance(tx.to_account_id, tx.amount * rate - charge);
  }
  if (tx.type === "expense" && tx.debt_id) {
    // A loan's monthly interest is a real cost, but it isn't money that goes
    // toward what you borrowed — only a principal payment should reduce the
    // remaining loan balance. Interest payments just track against
    // debts.interest_paid instead, leaving remaining_amount untouched.
    if (tx.is_interest_payment) {
      await updateDebtInterestPaid(tx.debt_id, tx.amount);
    } else {
      await updateDebt(tx.debt_id, -tx.amount);
    }
  }
}

/** Fetch the current transaction from DB to avoid stale data */
async function fetchCurrentTransaction(id: string): Promise<Transaction> {
  const { data, error } = await supabase
    .from("transactions")
    .select("*")
    .eq("id", id)
    .single();
  if (error) throw error;
  return data as Transaction;
}

/** Entries saved whose wallet update hasn't gone through yet (see retry above). */
const balancePending = new Set<string>();

export function useCreateTransaction() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    // Run even without signal: offline entries go to the local queue instead of hanging.
    networkMode: "always",
    mutationFn: async (tx: Omit<TablesInsert<"transactions">, "user_id">) => {
      // A client-made id lets an offline entry be retried safely: if the first
      // try reached the server, the retry hits a duplicate key instead of a copy.
      const row = { ...tx, id: tx.id ?? newId(), user_id: user!.id } as QueuedTransaction;

      if (isOffline()) return queueOffline(qc, row);

      const { data, error } = await supabase.from("transactions").insert(row).select().single();
      if (error) {
        if (isNetworkError(error)) return queueOffline(qc, row);
        // Retrying the same entry (same id) after an earlier try already saved it:
        // don't make a copy. Finish only the step that didn't happen.
        if (error.code === "23505" && tx.id) {
          const saved = await fetchCurrentTransaction(row.id);
          if (balancePending.has(row.id)) {
            await applyTransactionBalance(saved);
            balancePending.delete(row.id);
          }
          return saved;
        }
        throw error;
      }

      // Apply balance effect. If this fails, remember it so a retry of the same
      // entry applies it once (instead of inserting a second row).
      balancePending.add(row.id);
      await applyTransactionBalance(data as Transaction);
      balancePending.delete(row.id);

      return data;
    },
    onSuccess: (data) => {
      if ((data as { __offline?: boolean })?.__offline) return;
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["debts"] });
    },
  });
}

/** Keep a new transaction locally and show it (and its wallet effect) right away. */
function queueOffline(qc: QueryClient, row: QueuedTransaction) {
  enqueue(row);
  const now = new Date().toISOString();
  const local = { created_at: now, updated_at: now, ...row, __offline: true } as unknown as Transaction;
  qc.setQueriesData<Transaction[]>({ queryKey: ["transactions"] }, (old) => (old ? [local, ...old] : old));
  const amount = Number(row.amount) || 0;
  const sign = row.type === "income" ? 1 : -1;
  qc.setQueriesData<Array<{ id: string; balance: number }>>({ queryKey: ["accounts"] }, (old) =>
    old?.map((a) => {
      let b = Number(a.balance);
      if (a.id === row.account_id) b += amount * sign;
      if (row.type === "transfer" && a.id === row.to_account_id)
        b += amount * (row.exchange_rate || 1) - (row.transfer_charge || 0);
      return b === Number(a.balance) ? a : { ...a, balance: Math.round(b * 100) / 100 };
    }),
  );
  return local;
}

/**
 * Push queued offline transactions to the server. A duplicate key means the
 * row already reached the server earlier but its balance step never ran
 * (that only happens after the insert returns), so the balance is applied then.
 */
export async function flushOfflineQueue(userId: string): Promise<number> {
  let done = 0;
  for (const row of readQueue(userId)) {
    const { data, error } = await supabase.from("transactions").insert(row).select().single();
    let saved = data as Transaction | null;
    if (error) {
      if (error.code !== "23505") {
        if (isNetworkError(error)) break; // still no signal — try again later
        throw error;
      }
      saved = await fetchCurrentTransaction(row.id);
    }
    await applyTransactionBalance(saved!);
    dequeue(row.id);
    done++;
  }
  return done;
}

export function useUpdateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ original, updates }: { original: Transaction; updates: Partial<Transaction> }) => {
      // Always fetch current state from DB to avoid stale cache issues
      const current = await fetchCurrentTransaction(original.id);

      // Reverse current balance effect
      await reverseTransactionBalance(current);

      // Apply update in DB
      const { error } = await supabase
        .from("transactions")
        .update(updates)
        .eq("id", current.id);
      if (error) throw error;

      // Fetch the updated transaction to get accurate merged values
      const updated = await fetchCurrentTransaction(current.id);

      // Apply new balance effect
      await applyTransactionBalance(updated);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["debts"] });
      qc.invalidateQueries({ queryKey: ["category-spending"] });
    },
  });
}

export function useDeleteTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (tx: Transaction) => {
      // Fetch current state from DB to avoid stale data
      const current = await fetchCurrentTransaction(tx.id);

      // Reverse the balance
      await reverseTransactionBalance(current);

      const { error } = await supabase.from("transactions").delete().eq("id", current.id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["debts"] });
      qc.invalidateQueries({ queryKey: ["category-spending"] });
    },
  });
}
