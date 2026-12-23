import { describe, it, expect, beforeEach } from "vitest";
import {
  cleanAmount, formatAmountInput, toCents, addToAmount, backspace, quickSteps, loadPrefs, savePrefs, rememberSaved,
  emptyPrefs, recentCategories, frequentCategories, crossCurrency, validateQuickAdd, type QuickAddState,
} from "@/lib/quickAdd";
import { getLockAfter, setLockAfter, biometricMessage, LOCK_AFTER_MS } from "@/lib/biometric";

describe("amount entry", () => {
  it("keeps only a valid amount", () => {
    expect(cleanAmount("1,234.567")).toBe("1234.56");
    expect(cleanAmount("12a.3.4")).toBe("12.34");
    expect(cleanAmount("007")).toBe("7");
    expect(cleanAmount(".5")).toBe("0.5");
    expect(cleanAmount("-50")).toBe("50");
    expect(cleanAmount("")).toBe("");
  });
  it("shows thousands separators while typing", () => {
    expect(formatAmountInput("1234567")).toBe("1,234,567");
    expect(formatAmountInput("1234.")).toBe("1,234.");
    expect(formatAmountInput("1234.5")).toBe("1,234.5");
  });
  it("adds quick steps in whole cents (no 0.1 + 0.2 problems)", () => {
    expect(addToAmount("0.1", 0.2)).toBe("0.3");
    expect(addToAmount("", 500)).toBe("500");
    expect(addToAmount("99.99", 0.01)).toBe("100");
    expect(toCents("1234.5")).toBe(123450);
    expect(backspace("1234")).toBe("123");
  });
  it("offers steps that suit the wallet's currency", () => {
    expect(quickSteps("LKR")).toEqual([100, 500, 1000, 5000, 10000]);
    expect(quickSteps("ILS")).toEqual([10, 50, 100, 500, 1000]);
  });
});

describe("remembered choices", () => {
  beforeEach(() => localStorage.clear());
  it("are kept per user and per type", () => {
    let p = rememberSaved(emptyPrefs(), { type: "expense", accountId: "w1", category: "Food > Dry" });
    p = rememberSaved(p, { type: "transfer", accountId: "w1", toAccountId: "w2" });
    savePrefs("userA", p);
    expect(loadPrefs("userA").expense).toEqual({ accountId: "w1", category: "Food > Dry" });
    expect(loadPrefs("userA").transfer).toEqual({ fromId: "w1", toId: "w2" });
    expect(loadPrefs("userA").lastType).toBe("transfer");
    expect(loadPrefs("userB")).toEqual(emptyPrefs()); // another account sees nothing
  });
});

describe("categories from history", () => {
  const tx = (category: string, date: string, type = "expense") => ({ type, category, date, created_at: date + "T10:00:00Z" });
  const txs = [
    tx("Food > Dry", "2026-12-20"), tx("Transport", "2026-12-21"), tx("Food > Dry", "2026-12-22"),
    tx("Food > Dry", "2026-12-01"), tx("Rent", "2026-08-01"), tx("Salary", "2026-12-10", "income"),
    tx("Balance adjustment", "2026-12-23"),
  ];
  it("recent = last used first, no repeats, no adjustments", () => {
    expect(recentCategories(txs, "expense")).toEqual(["Food > Dry", "Transport", "Rent"]);
    expect(recentCategories(txs, "income")).toEqual(["Salary"]);
    expect(recentCategories(txs, "transfer")).toEqual([]);
  });
  it("frequent = most used in the last 90 days", () => {
    expect(frequentCategories(txs, "expense", "2026-12-23")).toEqual(["Food > Dry", "Transport"]);
  });
});

describe("transfers between currencies", () => {
  it("amount mode: rate from what arrived plus the charge", () => {
    expect(crossCurrency("amount", 1000, 96500, 0, 500)).toEqual({ exchange_rate: 97, transfer_charge: 500 });
  });
  it("rate mode keeps the rate and charge as entered", () => {
    expect(crossCurrency("rate", 1000, 0, 97.5, 200)).toEqual({ exchange_rate: 97.5, transfer_charge: 200 });
  });
});

describe("validation", () => {
  const base: QuickAddState = {
    type: "expense", amount: "100", accountId: "w1", toAccountId: "", category: "Food", crossCurrency: false,
    ccMode: "amount", received: "", rate: "", serviceCharge: false, serviceChargeAmount: "",
  };
  it("expense / income need amount, wallet and category", () => {
    expect(validateQuickAdd(base)).toBeNull();
    expect(validateQuickAdd({ ...base, amount: "" })).toBe("Enter an amount");
    expect(validateQuickAdd({ ...base, amount: "0.00" })).toBe("Enter an amount");
    expect(validateQuickAdd({ ...base, category: "" })).toBe("Choose a category");
    expect(validateQuickAdd({ ...base, type: "income", accountId: "" })).toBe("Choose a wallet");
  });
  it("transfer needs two different wallets, no category", () => {
    const t = { ...base, type: "transfer" as const, category: "" };
    expect(validateQuickAdd(t)).toBe("Choose the wallet it goes to");
    expect(validateQuickAdd({ ...t, toAccountId: "w1" })).toBe("From and To can't be the same wallet");
    expect(validateQuickAdd({ ...t, toAccountId: "w2" })).toBeNull();
    expect(validateQuickAdd({ ...t, toAccountId: "w2", crossCurrency: true })).toBe("Enter the amount received");
    expect(validateQuickAdd({ ...t, toAccountId: "w2", crossCurrency: true, ccMode: "rate", rate: "97" })).toBeNull();
  });
  it("a ticked service charge needs an amount", () => {
    expect(validateQuickAdd({ ...base, serviceCharge: true })).toBe("Enter the service charge");
    expect(validateQuickAdd({ ...base, serviceCharge: true, serviceChargeAmount: "25" })).toBeNull();
  });
});

describe("app lock", () => {
  beforeEach(() => localStorage.clear());
  it("lock-after choice is per user, 15 min default in a browser", () => {
    expect(getLockAfter("u1")).toBe("15m");
    setLockAfter("u1", "immediately");
    expect(getLockAfter("u1")).toBe("immediately");
    expect(LOCK_AFTER_MS[getLockAfter("u1")]).toBe(0);
    expect(getLockAfter("u2")).toBe("15m");
  });
  it("explains Face ID failures, stays quiet on cancel", () => {
    expect(biometricMessage("cancel")).toBeNull();
    expect(biometricMessage("lockout")).toMatch(/locked/);
    expect(biometricMessage("notEnrolled")).toMatch(/isn't set up/);
  });
});
