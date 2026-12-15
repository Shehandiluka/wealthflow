import { describe, it, expect, vi, beforeEach } from "vitest";

// Record every balance / debt RPC instead of talking to Supabase.
const calls: { fn: string; args: Record<string, unknown> }[] = [];
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return { error: null };
    },
  },
}));

import { applyTransactionBalance, reverseTransactionBalance, type Transaction } from "@/hooks/useTransactions";

const tx = (over: Partial<Transaction>): Transaction => ({
  id: "t1", user_id: "u", account_id: "A", to_account_id: null, type: "expense", amount: 100,
  currency: "LKR", category: "Food", description: "", date: "2026-12-15", created_at: "",
  exchange_rate: null, transfer_charge: 0, trip_id: null, debt_id: null, investment_id: null,
  is_interest_payment: false, project_id: null, project_phase_id: null, ...over,
});

/** Net change per account / debt from the recorded RPC calls. */
function effects() {
  const out: Record<string, number> = {};
  for (const c of calls) {
    const key = c.fn === "update_account_balance" ? `acct:${c.args._account_id}` : `${c.fn}:${c.args._debt_id}`;
    out[key] = Math.round(((out[key] ?? 0) + Number(c.args._amount)) * 100) / 100;
  }
  return out;
}

beforeEach(() => { calls.length = 0; });

describe("applyTransactionBalance", () => {
  it("expense takes money out, income puts it in", async () => {
    await applyTransactionBalance(tx({ type: "expense", amount: 250 }));
    await applyTransactionBalance(tx({ type: "income", amount: 1000, account_id: "B" }));
    expect(effects()).toEqual({ "acct:A": -250, "acct:B": 1000 });
  });

  it("cross-currency transfer: source loses amount, destination gets amount × rate − charge", async () => {
    await applyTransactionBalance(tx({ type: "transfer", amount: 100, to_account_id: "B", exchange_rate: 98.69, transfer_charge: 50 }));
    expect(effects()).toEqual({ "acct:A": -100, "acct:B": 9819 });
  });

  it("loan principal lowers the debt; interest only counts as interest paid", async () => {
    await applyTransactionBalance(tx({ amount: 100000, debt_id: "D" }));
    await applyTransactionBalance(tx({ amount: 45000, debt_id: "D", is_interest_payment: true }));
    const e = effects();
    expect(e["update_debt_remaining:D"]).toBe(-100000);
    expect(e["update_debt_interest_paid:D"]).toBe(45000);
    expect(e["acct:A"]).toBe(-145000);
  });
});

describe("reverseTransactionBalance", () => {
  it("exactly undoes apply for every kind of transaction", async () => {
    const samples = [
      tx({ type: "expense", amount: 333.33 }),
      tx({ type: "income", amount: 1200 }),
      tx({ type: "transfer", amount: 1100, to_account_id: "B", exchange_rate: 96.1, transfer_charge: 25 }),
      tx({ type: "expense", amount: 24500, debt_id: "D", is_interest_payment: true }),
      tx({ type: "expense", amount: 100000, debt_id: "D" }),
    ];
    for (const s of samples) {
      await applyTransactionBalance(s);
      await reverseTransactionBalance(s);
    }
    for (const v of Object.values(effects())) expect(v).toBe(0);
  });
});
