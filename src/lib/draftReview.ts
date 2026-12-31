// "What was this?" — turns a bank SMS draft into a transaction from one or
// two plain answers. Pure so it can be tested; saving uses the normal path.

export type DraftChoice =
  | "bought"      // money out: paid for something
  | "paid_person" // money out: sent to someone
  | "own_out"     // money out: moved to another of my wallets
  | "cash_out"    // money out: took out cash
  | "income"      // money in: salary, sale, …
  | "repaid"      // money in: someone paid me / back
  | "own_in"      // money in: from another of my wallets
  | "cash_in";    // money in: I deposited cash

export interface ChoiceInfo { id: DraftChoice; label: string; hint: string; emoji: string; needs: "category" | "wallet" | "person" }

export const OUT_CHOICES: ChoiceInfo[] = [
  { id: "bought", emoji: "🛒", label: "I bought something", hint: "Shop, food, bill, fuel…", needs: "category" },
  { id: "paid_person", emoji: "👤", label: "Paid someone", hint: "Sent money to a person", needs: "person" },
  { id: "own_out", emoji: "🔁", label: "To my own account", hint: "Moved to another wallet", needs: "wallet" },
  { id: "cash_out", emoji: "🏧", label: "Took out cash", hint: "ATM / cash in hand", needs: "wallet" },
];
export const IN_CHOICES: ChoiceInfo[] = [
  { id: "income", emoji: "💰", label: "Income", hint: "Salary, sale, payment", needs: "category" },
  { id: "repaid", emoji: "👤", label: "Someone paid me", hint: "Back, or for something", needs: "person" },
  { id: "own_in", emoji: "🔁", label: "From my own account", hint: "Moved from another wallet", needs: "wallet" },
  { id: "cash_in", emoji: "💵", label: "I deposited cash", hint: "Cash in hand → bank", needs: "wallet" },
];

export const choicesFor = (direction: "in" | "out") => (direction === "in" ? IN_CHOICES : OUT_CHOICES);

export interface ReviewWallet { id: string; name: string; currency: string; type?: string; balance?: number }

/** Cash wallets first (for cash choices), then the rest; never the bank wallet itself. */
export function walletOptions(choice: DraftChoice, bankWalletId: string, wallets: ReviewWallet[]): ReviewWallet[] {
  const others = wallets.filter((w) => w.id !== bankWalletId);
  if (choice !== "cash_out" && choice !== "cash_in") return others;
  const isCash = (w: ReviewWallet) => w.type === "cash" || /cash|hand|අත/i.test(w.name);
  return [...others.filter(isCash), ...others.filter((w) => !isCash(w))];
}

export interface ReviewAnswer {
  choice: DraftChoice;
  amount: number;            // in the bank wallet's currency
  bankWallet: ReviewWallet;
  date: string;
  description: string;       // from the SMS (merchant etc.)
  category?: string;
  person?: string;
  otherWallet?: ReviewWallet;
  /** When the other wallet uses another currency: how much it was there. */
  otherAmount?: number;
}

export interface ReviewTx {
  account_id: string;
  type: "income" | "expense" | "transfer";
  amount: number;
  currency: string;
  category: string;
  description: string;
  date: string;
  to_account_id?: string | null;
  exchange_rate?: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The transaction to save for an answer, or an error in plain words. */
export function buildReviewTx(a: ReviewAnswer): ReviewTx | string {
  if (!(a.amount > 0)) return "No amount in this message";
  const base = { date: a.date };
  switch (a.choice) {
    case "bought":
    case "income":
      if (!a.category) return "Choose a category";
      return {
        ...base, account_id: a.bankWallet.id, type: a.choice === "bought" ? "expense" : "income",
        amount: r2(a.amount), currency: a.bankWallet.currency, category: a.category, description: a.description,
      };
    case "paid_person":
    case "repaid": {
      const who = a.person?.trim();
      if (!who) return "Who was it?";
      if (!a.category) return "Choose a category";
      return {
        ...base, account_id: a.bankWallet.id, type: a.choice === "paid_person" ? "expense" : "income",
        amount: r2(a.amount), currency: a.bankWallet.currency, category: a.category,
        description: a.choice === "paid_person" ? `To ${who}` : `From ${who}`,
      };
    }
    case "own_out":
    case "cash_out":
    case "own_in":
    case "cash_in": {
      const other = a.otherWallet;
      if (!other) return "Choose the other wallet";
      if (other.id === a.bankWallet.id) return "Choose a different wallet";
      const out = a.choice === "own_out" || a.choice === "cash_out";
      const from = out ? a.bankWallet : other;
      const to = out ? other : a.bankWallet;
      const label = a.choice === "cash_out" ? "Cash withdrawal" : a.choice === "cash_in" ? "Cash deposit" : "Transfer";
      if (from.currency === to.currency) {
        return { ...base, account_id: from.id, to_account_id: to.id, type: "transfer", amount: r2(a.amount), currency: from.currency, category: "Transfer", description: label, exchange_rate: 1 };
      }
      // Different currencies: the transfer is recorded in the sending wallet's currency.
      if (!(a.otherAmount && a.otherAmount > 0)) return `How much was it in ${other.currency}?`;
      const sent = out ? a.amount : a.otherAmount;
      const got = out ? a.otherAmount : a.amount;
      return {
        ...base, account_id: from.id, to_account_id: to.id, type: "transfer", amount: r2(sent), currency: from.currency,
        category: "Transfer", description: label, exchange_rate: parseFloat((got / sent).toFixed(6)),
      };
    }
  }
}

/** Drafts that still need an answer, oldest first. */
export function pendingDrafts<T extends { transaction_id: string | null; parsed_amount: number | null; received_at: string }>(d: T[]): T[] {
  return d.filter((x) => !x.transaction_id && (x.parsed_amount ?? 0) > 0).sort((a, b) => a.received_at.localeCompare(b.received_at));
}
