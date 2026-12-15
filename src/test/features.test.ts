import { describe, it, expect } from "vitest";
import { simulatePayoff } from "@/lib/payoff";
import { remittances } from "@/lib/remittance";
import { advanceDue } from "@/lib/schedule";
import { netWorthHistory } from "@/lib/networth";
import { stepAmount } from "@/hooks/useSalaryPlan";
import { flowKind } from "@/lib/flows";

describe("simulatePayoff", () => {
  const land = { id: "land", name: "Land", remaining: 300000, monthlyRate: 0.15, fixedInterest: 0 };
  const priyani = { id: "p", name: "Priyani", remaining: 350000, monthlyRate: 0.07, fixedInterest: 0 };

  it("paying only the interest never finishes", () => {
    const r = simulatePayoff([land, priyani], 45000 + 24500);
    expect(r.months).toBeNull();
  });

  it("extra money pays off debts and avalanche clears the 15% loan first", () => {
    const r = simulatePayoff([land, priyani], 45000 + 24500 + 50000, "avalanche");
    expect(r.months).not.toBeNull();
    expect(r.payoffMonth.land).toBeLessThan(r.payoffMonth.p);
  });

  it("more extra → fewer months and less interest", () => {
    const a = simulatePayoff([land, priyani], 69500 + 25000);
    const b = simulatePayoff([land, priyani], 69500 + 100000);
    expect(b.months!).toBeLessThan(a.months!);
    expect(b.totalInterest).toBeLessThan(a.totalInterest);
  });

  it("a single no-interest loan takes remaining ÷ payment months", () => {
    const r = simulatePayoff([{ id: "x", name: "x", remaining: 1000, monthlyRate: 0, fixedInterest: 0 }], 250);
    expect(r.months).toBe(4);
    expect(r.totalInterest).toBe(0);
  });
});

describe("remittances", () => {
  const cur = (id: string) => ({ shekel: "ILS", frimi: "LKR", other: "LKR" })[id as "shekel"];
  const base = { description: "", to_account_id: "frimi", account_id: "shekel", transfer_charge: 0 };
  it("only cross-currency transfers, with received and effective rate after fees", () => {
    const list = remittances([
      { ...base, id: "1", type: "transfer", date: "2026-12-02", amount: 1100, exchange_rate: 96, transfer_charge: 100 },
      { ...base, id: "2", type: "transfer", date: "2026-12-03", amount: 50, exchange_rate: null, account_id: "frimi", to_account_id: "other" },
      { ...base, id: "3", type: "expense", date: "2026-12-04", amount: 10, exchange_rate: null },
    ], cur);
    expect(list).toHaveLength(1);
    expect(list[0].received).toBe(1100 * 96 - 100);
    expect(list[0].effectiveRate).toBeCloseTo((1100 * 96 - 100) / 1100, 6);
  });
});

describe("advanceDue", () => {
  it("moves by the frequency", () => {
    expect(advanceDue("2026-12-15", "monthly")).toBe("2027-01-15");
    expect(advanceDue("2026-12-15", "weekly")).toBe("2026-12-22");
    expect(advanceDue("2026-12-31", "daily")).toBe("2027-01-01");
    expect(advanceDue("2026-12-15", "yearly")).toBe("2027-12-15");
  });
});

describe("stepAmount", () => {
  it("fixed or percent of salary, rounded to cents", () => {
    expect(stepAmount({ id: "a", label: "", kind: "transfer", mode: "fixed", amount: 1200 }, 9000)).toBe(1200);
    expect(stepAmount({ id: "a", label: "", kind: "transfer", mode: "percent", amount: 33.3 }, 1000)).toBe(333);
  });
});

describe("netWorthHistory", () => {
  it("rebuilds past month-ends by undoing later entries", () => {
    const pts = netWorthHistory(
      ["2026-11-30", "2026-12-15"],
      {
        accounts: [{ id: "A", balance: 1000, currency: "LKR" }],
        txs: [
          { type: "expense", amount: 300, date: "2026-12-05", account_id: "A", to_account_id: null, exchange_rate: null, transfer_charge: null, debt_id: null, is_interest_payment: false },
          { type: "expense", amount: 200, date: "2026-12-06", account_id: "A", to_account_id: null, exchange_rate: null, transfer_charge: null, debt_id: "D", is_interest_payment: false },
        ],
        debts: [{ id: "D", remaining_amount: 800, currency: "LKR", created_at: "2026-10-01T00:00:00Z" }],
        investments: [],
        invContributions: [],
        goalContributions: [{ account_id: "A", amount: 100, date: "2026-12-10" }],
      },
      (a) => a,
    );
    // Nov 30: wallet had 1000 + 300 + 200 + 100 = 1600, debt was 800 + 200 = 1000.
    expect(pts[0]).toMatchObject({ cash: 1600, debts: 1000, net: 600 });
    expect(pts[1]).toMatchObject({ cash: 1000, debts: 800, net: 200 });
  });
});

describe("balance adjustments", () => {
  it("are not spending or income", () => {
    expect(flowKind({ type: "expense", category: "Balance adjustment" })).toBe("adjustment");
    expect(flowKind({ type: "income", category: "Balance adjustment" })).toBe("adjustment");
  });
});
