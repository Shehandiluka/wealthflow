import { describe, it, expect, beforeEach } from "vitest";
import { detectSubscriptions, type STx } from "@/lib/subscriptions";
import { forecastMonthEnd } from "@/lib/forecast";
import { allowanceStatus } from "@/hooks/useFamily";
import { buildWidgetSnapshot } from "@/lib/widget";
import { enqueue, dequeue, readQueue, isNetworkError, newId, OFFLINE_QUEUE_KEY } from "@/lib/offline";
import type { FamilyMember, ExpenseRequest } from "@/hooks/useFamily";

const tx = (o: Partial<STx>): STx => ({
  id: newId(), type: "expense", amount: 50, currency: "ILS", date: "2026-10-05", account_id: "a1",
  category: "Bills > Phone", description: "Partner phone", ...o,
});

describe("subscriptions", () => {
  it("finds a monthly payment repeated 3+ times", () => {
    const txs = ["2026-09-05", "2026-10-05", "2026-11-05", "2026-12-05"].map((date) => tx({ date }));
    const s = detectSubscriptions(txs, [], new Date("2026-12-15T12:00:00"));
    expect(s).toHaveLength(1);
    expect(s[0].frequency).toBe("monthly");
    expect(s[0].amount).toBe(50);
  });
  it("ignores irregular spending and items already set up as recurring", () => {
    const irregular = ["2026-09-01", "2026-09-03", "2026-11-20"].map((date) => tx({ date, description: "Shufersal" }));
    const monthly = ["2026-09-05", "2026-10-05", "2026-11-05"].map((date) => tx({ date }));
    const s = detectSubscriptions(
      [...irregular, ...monthly],
      [{ category: "Bills > Phone", amount: 50, is_active: true, type: "expense", description: "Phone" }],
      new Date("2026-12-15T12:00:00"),
    );
    expect(s).toHaveLength(0);
  });
});

describe("month-end forecast", () => {
  it("adds coming salary and takes off coming bills", () => {
    const f = forecastMonthEnd(
      new Date(2026, 11, 15),
      [{ id: "a1", name: "Bank", balance: 1000, currency: "ILS" }],
      [
        { id: "r1", description: "Salary", type: "income", amount: 5000, account_id: "a1", to_account_id: null, next_due: "2026-12-25", frequency: "monthly", is_active: true },
        { id: "r2", description: "Rent", type: "expense", amount: 2000, account_id: "a1", to_account_id: null, next_due: "2026-12-28", frequency: "monthly", is_active: true },
      ],
      [],
      [],
    );
    const w = f.wallets[0];
    expect(w.income).toBe(5000);
    expect(w.bills).toBe(2000);
    expect(w.end).toBe(4000);
    expect(f.monthEnd).toBe("2026-12-31");
  });
});

describe("month-end forecast — overdue and usual spending", () => {
  it("counts a recent missed bill once and ignores long-stale ones", () => {
    const f = forecastMonthEnd(
      new Date(2026, 11, 15),
      [{ id: "a1", name: "Bank", balance: 100000, currency: "LKR" }],
      [
        { id: "r1", description: "Phone", type: "expense", amount: 1000, account_id: "a1", to_account_id: null, next_due: "2026-12-10", frequency: "weekly", is_active: true },
        { id: "r2", description: "Old EMI", type: "expense", amount: 45000, account_id: "a1", to_account_id: null, next_due: "2026-10-01", frequency: "monthly", is_active: true },
      ],
      [],
      [],
    );
    // Dec 10 (missed, once) + Dec 17, 24, 31
    expect(f.wallets[0].bills).toBe(4000);
  });
  it("expects the usual monthly spending minus what's already gone this month", () => {
    const t = (date: string, amount: number) => ({ type: "expense", amount, date, account_id: "a1", category: "Food" });
    const f = forecastMonthEnd(
      new Date(2026, 11, 15),
      [{ id: "a1", name: "Bank", balance: 100000, currency: "LKR" }],
      [],
      [t("2026-09-10", 30000), t("2026-10-10", 40000), t("2026-11-10", 300000), t("2026-12-09", 25000)],
      [],
    );
    // usual = middle of 30k / 40k / 300k = 40k; 25k already spent → 15k to come
    expect(f.wallets[0].everyday).toBe(15000);
    expect(f.wallets[0].end).toBe(85000);
  });
});

describe("allowance", () => {
  it("counts this month's approved requests against the limit", () => {
    const m = { id: "m1", monthly_allowance: 10000, allowance_currency: "LKR" } as FamilyMember;
    const reqs = [
      { member_id: "m1", status: "approved", decided_at: "2026-12-03T10:00:00Z", amount: 3000, currency: "LKR", approved_amount: 2500, approved_currency: "LKR" },
      { member_id: "m1", status: "approved", decided_at: "2026-11-20T10:00:00Z", amount: 9000, currency: "LKR" },
      { member_id: "m1", status: "pending", decided_at: null, amount: 4000, currency: "LKR" },
    ] as unknown as ExpenseRequest[];
    const a = allowanceStatus(m, reqs, new Date(2026, 11, 15));
    expect(a).toEqual({ limit: 10000, used: 2500, left: 7500, currency: "LKR" });
  });
});

describe("widget snapshot", () => {
  it("totals wallets per currency and counts only real spending", () => {
    const s = buildWidgetSnapshot(
      new Date(2026, 11, 15, 12),
      [
        { id: "a1", name: "Bank", balance: 1000, currency: "ILS" },
        { id: "a2", name: "Cash", balance: 200, currency: "ILS" },
        { id: "a3", name: "BOC", balance: 50000, currency: "LKR" },
      ],
      [
        { type: "expense", amount: 30, date: "2026-12-15", account_id: "a1", category: "Food > Groceries" },
        { type: "expense", amount: 70, date: "2026-12-02", account_id: "a2", category: "Transport" },
        { type: "transfer", amount: 500, date: "2026-12-15", account_id: "a1", category: "Transfer" },
        { type: "expense", amount: 99, date: "2026-11-30", account_id: "a1", category: "Food" },
      ],
      [{ description: "Phone", next_due: "2026-12-20", amount: 59, account_id: "a1", is_active: true, type: "expense", currency: "ILS" }],
    );
    expect(s.totals).toEqual([{ currency: "LKR", amount: 50000 }, { currency: "ILS", amount: 1200 }]);
    expect(s.today).toEqual([{ currency: "ILS", amount: 30 }]);
    expect(s.month).toEqual([{ currency: "ILS", amount: 100 }]);
    expect(s.nextBill?.name).toBe("Phone");
  });
});

describe("offline queue", () => {
  beforeEach(() => localStorage.removeItem(OFFLINE_QUEUE_KEY));
  it("keeps entries per user until they are synced", () => {
    enqueue({ id: "t1", user_id: "u1", account_id: "a1", amount: 5, type: "expense", category: "Food", date: "2026-12-15" });
    enqueue({ id: "t2", user_id: "u2", account_id: "a1", amount: 5, type: "expense", category: "Food", date: "2026-12-15" });
    expect(readQueue("u1").map((q) => q.id)).toEqual(["t1"]);
    dequeue("t1");
    expect(readQueue("u1")).toHaveLength(0);
    expect(readQueue()).toHaveLength(1);
  });
  it("tells network failures from database errors", () => {
    expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkError({ message: "duplicate key value violates unique constraint" })).toBe(false);
  });
});
