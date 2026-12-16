import { describe, it, expect } from "vitest";
import { homeSpending, groupName } from "@/lib/homeSpending";
import { yearReview } from "@/lib/yearReview";
import { buildPresets } from "@/lib/widget";
import { netWorthHistory } from "@/lib/networth";

const t = (o: Record<string, unknown>) => ({ id: Math.random().toString(36), type: "expense", amount: 100, date: "2026-11-05", account_id: "lk", category: "Food", description: "", ...o }) as never;

describe("Sri Lanka spending groups", () => {
  it("names Personal subcategories, loans and projects plainly", () => {
    expect(groupName(t({ category: "Personal > Wasana" }))).toBe("Wasana");
    expect(groupName(t({ category: "Loan/EMI" }))).toBe("Loans & EMI");
    expect(groupName(t({ category: "Project > House" }))).toBe("House (project)");
    expect(groupName(t({ category: "Balance adjustment" }))).toBeNull();
  });
  it("adds up only the chosen wallets, month by month", () => {
    const r = homeSpending(
      [t({ amount: 300, category: "Personal > Home" }), t({ amount: 200, category: "Personal > Home" }), t({ amount: 50, account_id: "il" }), t({ amount: 70, date: "2026-10-02", category: "Food > Dry" })],
      new Set(["lk"]),
      ["2026-11", "2026-10"],
    );
    expect(r[0]).toEqual({ month: "2026-11", total: 500, groups: [{ name: "Home", amount: 500 }] });
    expect(r[1].groups).toEqual([{ name: "Food", amount: 70 }]);
  });
});

describe("year in review", () => {
  const cur = (id: string) => (id === "il" ? "ILS" : "LKR");
  const toBase = (a: number, c: string) => (c === "ILS" ? a * 90 : a);
  it("totals earning, spending, kept share and transfers home", () => {
    const r = yearReview(2026, [
      t({ type: "income", amount: 10000, account_id: "il", category: "Salary", date: "2026-03-01" }),
      t({ amount: 4000, account_id: "il", category: "Food > Groceries", description: "Shufersal", date: "2026-03-05" }),
      t({ amount: 90000, category: "Personal > Home", date: "2026-04-10", description: "Fridge" }),
      t({ type: "transfer", amount: 3000, account_id: "il", to_account_id: "lk", exchange_rate: 90, transfer_charge: 1000, category: "Transfer", date: "2026-04-01" }),
      t({ amount: 1, date: "2025-12-31" }),
    ], cur, toBase);
    expect(r.count).toBe(4);
    expect(r.earned).toEqual({ ILS: 10000 });
    expect(r.spent).toEqual({ ILS: 4000, LKR: 90000 });
    expect(r.savingsRate).toBeCloseTo((900000 - 450000) / 900000);
    expect(r.topCategories[0].name).toBe("Food");
    expect(r.biggest?.description).toBe("Shufersal");
    expect(r.priciestMonth?.month).toBe("2026-03");
    expect(r.sentHome).toEqual({ count: 1, sent: { ILS: 3000 }, received: { LKR: 269000 } });
  });
});

describe("widget quick buttons", () => {
  it("picks repeated expenses, one per category", () => {
    const cur = new Map([["il", "ILS"]]);
    const p = buildPresets(new Date(2026, 11, 16), [
      t({ account_id: "il", amount: 50, category: "Food", date: "2026-12-01" }),
      t({ account_id: "il", amount: 50, category: "Food", date: "2026-12-08" }),
      t({ account_id: "il", amount: 30, category: "Food", date: "2026-12-09" }),
      t({ account_id: "il", amount: 30, category: "Food", date: "2026-12-10" }),
      t({ account_id: "il", amount: 6, category: "Transport > Bus", date: "2026-12-02" }),
      t({ account_id: "il", amount: 6, category: "Transport > Bus", date: "2026-12-03" }),
      t({ account_id: "il", amount: 900, category: "Shopping", date: "2026-12-03" }),
    ] as never, cur);
    expect(p.map((x) => `${x.label} ${x.amount}`)).toEqual(["Food 30", "Bus 6"]);
  });
});

describe("net worth with property", () => {
  it("counts an asset from its purchase date", () => {
    const pts = netWorthHistory(["2026-01-31", "2026-06-30"], {
      accounts: [], txs: [], debts: [], investments: [], invContributions: [], goalContributions: [],
      assets: [{ value: 5_000_000, currency: "LKR", purchase_date: "2026-03-01", created_at: "2026-12-01T00:00:00Z", include_in_net_worth: true }],
    }, (a) => a);
    expect(pts.map((p) => p.assets)).toEqual([0, 5_000_000]);
    expect(pts[1].net).toBe(5_000_000);
  });
});
