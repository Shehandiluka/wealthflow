import { describe, it, expect } from "vitest";
import { buildReviewTx, walletOptions, pendingDrafts, choicesFor } from "@/lib/draftReview";

const bank = { id: "frimi", name: "Frimi", currency: "LKR", type: "bank" };
const cash = { id: "cash", name: "Shehan Hand", currency: "LKR", type: "cash" };
const ils = { id: "shekel", name: "Shekel Hand", currency: "ILS", type: "cash" };
const base = { amount: 2500, bankWallet: bank, date: "2026-12-30", description: "Card: KEELLS" };

describe("what was this? → transaction", () => {
  it("bought something = expense from the bank wallet", () => {
    expect(buildReviewTx({ ...base, choice: "bought", category: "Food > Dry" })).toEqual({
      date: "2026-12-30", account_id: "frimi", type: "expense", amount: 2500, currency: "LKR", category: "Food > Dry", description: "Card: KEELLS",
    });
    expect(buildReviewTx({ ...base, choice: "bought" })).toBe("Choose a category");
  });
  it("paid someone keeps their name", () => {
    const t = buildReviewTx({ ...base, choice: "paid_person", person: " Kamal ", category: "Personal > Home" });
    expect(t).toMatchObject({ type: "expense", description: "To Kamal" });
    expect(buildReviewTx({ ...base, choice: "paid_person", category: "X" })).toBe("Who was it?");
  });
  it("money in: income and someone paid me", () => {
    expect(buildReviewTx({ ...base, choice: "income", category: "Salary" })).toMatchObject({ type: "income", account_id: "frimi" });
    expect(buildReviewTx({ ...base, choice: "repaid", person: "Ruka", category: "Other Income" })).toMatchObject({ type: "income", description: "From Ruka" });
  });
  it("cash out = transfer bank → cash; cash in = cash → bank", () => {
    expect(buildReviewTx({ ...base, choice: "cash_out", otherWallet: cash })).toMatchObject({
      type: "transfer", account_id: "frimi", to_account_id: "cash", amount: 2500, description: "Cash withdrawal", exchange_rate: 1,
    });
    expect(buildReviewTx({ ...base, choice: "cash_in", otherWallet: cash })).toMatchObject({
      type: "transfer", account_id: "cash", to_account_id: "frimi", description: "Cash deposit",
    });
  });
  it("between currencies asks the other amount and keeps the sender's currency", () => {
    expect(buildReviewTx({ ...base, choice: "own_in", otherWallet: ils })).toBe("How much was it in ILS?");
    // ₪25 left Shekel Hand, Rs 2,500 arrived in Frimi → rate 100
    expect(buildReviewTx({ ...base, choice: "own_in", otherWallet: ils, otherAmount: 25 })).toMatchObject({
      account_id: "shekel", to_account_id: "frimi", amount: 25, currency: "ILS", exchange_rate: 100,
    });
    // Rs 2,500 left Frimi, ₪25 arrived
    expect(buildReviewTx({ ...base, choice: "own_out", otherWallet: ils, otherAmount: 25 })).toMatchObject({
      account_id: "frimi", to_account_id: "shekel", amount: 2500, currency: "LKR", exchange_rate: 0.01,
    });
  });
  it("never the same wallet on both sides; no amount = nothing to save", () => {
    expect(buildReviewTx({ ...base, choice: "own_out", otherWallet: bank })).toBe("Choose a different wallet");
    expect(buildReviewTx({ ...base, amount: 0, choice: "bought", category: "Food" })).toBe("No amount in this message");
  });
});

describe("helpers", () => {
  it("cash wallets first for cash answers, bank wallet left out", () => {
    expect(walletOptions("cash_out", "frimi", [bank, ils, cash]).map((w) => w.id)).toEqual(["shekel", "cash"]);
    expect(walletOptions("own_out", "frimi", [bank, cash]).map((w) => w.id)).toEqual(["cash"]);
  });
  it("only unanswered messages with an amount, oldest first", () => {
    const d = [
      { id: "b", transaction_id: null, parsed_amount: 10, received_at: "2026-12-30T10:00:00Z" },
      { id: "a", transaction_id: null, parsed_amount: 5, received_at: "2026-12-29T10:00:00Z" },
      { id: "c", transaction_id: "t1", parsed_amount: 5, received_at: "2026-12-28T10:00:00Z" },
      { id: "d", transaction_id: null, parsed_amount: null, received_at: "2026-12-28T10:00:00Z" },
    ];
    expect(pendingDrafts(d).map((x) => x.id)).toEqual(["a", "b"]);
  });
  it("money out and money in have their own questions", () => {
    expect(choicesFor("out").map((c) => c.id)).toEqual(["bought", "paid_person", "own_out", "cash_out"]);
    expect(choicesFor("in").map((c) => c.id)).toEqual(["income", "repaid", "own_in", "cash_in"]);
  });
});
