import { describe, it, expect } from "vitest";
import { formatCurrency } from "@/lib/data";
import { errorMessage } from "@/lib/utils";
import { flowKind, isSpending, isEarning } from "@/lib/flows";

describe("formatCurrency", () => {
  it("never shows float noise", () => {
    expect(formatCurrency(45337.659944, "LKR")).toBe("Rs.45,337.66");
    expect(formatCurrency(966982.956 - 900000, "LKR")).toBe("Rs.66,982.96");
  });
  it("keeps whole numbers clean and always two digits for cents", () => {
    expect(formatCurrency(1500, "LKR")).toBe("Rs.1,500");
    expect(formatCurrency(580.9, "LKR")).toBe("Rs.580.90");
    expect(formatCurrency(0, "LKR")).toBe("Rs.0");
  });
  it("handles negatives and millions", () => {
    expect(formatCurrency(-2500, "LKR")).toBe("-Rs.2,500");
    expect(formatCurrency(1273500, "LKR")).toBe("Rs.1.27M");
  });
  it("uses the currency symbol", () => {
    expect(formatCurrency(183, "ILS")).toBe("₪183");
  });
});

describe("flowKind — what counts as spending and income", () => {
  const base = { investment_id: null, debt_id: null, is_interest_payment: false };
  it("ordinary expenses and income", () => {
    expect(flowKind({ ...base, type: "expense", category: "Food > Dry" })).toBe("spending");
    expect(flowKind({ ...base, type: "income", category: "Salary > Main" })).toBe("income");
  });
  it("investments are not spending", () => {
    expect(flowKind({ ...base, type: "expense", category: "Investment", investment_id: "i" })).toBe("investment");
    expect(flowKind({ ...base, type: "expense", category: "Investment" })).toBe("investment");
  });
  it("loan principal is not spending, but interest is", () => {
    expect(flowKind({ ...base, type: "expense", category: "Loan Principal", debt_id: "d" })).toBe("debt_repayment");
    expect(flowKind({ ...base, type: "expense", category: "Loan/EMI", debt_id: "d" })).toBe("debt_repayment");
    expect(flowKind({ ...base, type: "expense", category: "Loan Interest", debt_id: "d", is_interest_payment: true })).toBe("spending");
  });
  it("loans received and Lend & Borrow are not income", () => {
    expect(flowKind({ ...base, type: "income", category: "Loan Received", debt_id: "d" })).toBe("loan_received");
    expect(flowKind({ ...base, type: "income", category: "Lend & Borrow" })).toBe("lending");
    expect(flowKind({ ...base, type: "expense", category: "Lend & Borrow" })).toBe("lending");
  });
  it("transfers are neither", () => {
    const t = { ...base, type: "transfer", category: "Transfer" };
    expect(isSpending(t)).toBe(false);
    expect(isEarning(t)).toBe(false);
  });
});

describe("errorMessage", () => {
  it("reads Error, Supabase-style objects and strings", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage({ message: "duplicate key" })).toBe("duplicate key");
    expect(errorMessage("plain")).toBe("plain");
  });
});
