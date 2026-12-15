/**
 * What a transaction really is, beyond income / expense / transfer.
 *
 * Several kinds of entries are recorded as "expense" or "income" so wallet
 * balances stay right, but they are not spending or earning:
 *  - putting money into an investment (it's still yours, as an asset),
 *  - paying back the principal of a loan (it lowers a debt),
 *  - lending money to / repaying a friend (Lend & Borrow),
 *  - receiving a loan or borrowing from a friend.
 * Interest on a loan IS a real cost, so it stays spending.
 */
export type FlowKind =
  | "spending"
  | "income"
  | "investment"
  | "debt_repayment"
  | "lending"
  | "loan_received"
  | "adjustment"
  | "transfer";

export interface FlowTx {
  type: string;
  category: string | null;
  investment_id?: string | null;
  debt_id?: string | null;
  is_interest_payment?: boolean | null;
}

const LENDING = "Lend & Borrow";
/** Category used when a wallet's balance is corrected to what's really there. */
export const BALANCE_ADJUSTMENT = "Balance adjustment";

export function flowKind(t: FlowTx): FlowKind {
  const cat = (t.category || "").trim();
  if (t.type === "transfer") return "transfer";
  if (cat === BALANCE_ADJUSTMENT) return "adjustment";
  if (t.type === "expense") {
    if (t.investment_id || cat === "Investment") return "investment";
    if (cat === LENDING) return "lending";
    if (t.debt_id && !t.is_interest_payment) return "debt_repayment";
    if (cat === "Loan Principal" || cat === "Loan/EMI") return "debt_repayment";
    return "spending";
  }
  if (t.type === "income") {
    if (cat === LENDING) return "lending";
    if (cat === "Loan Received" || t.debt_id) return "loan_received";
    return "income";
  }
  return "transfer";
}

/** Real spending: money that's gone (bills, food, interest, shopping…). */
export const isSpending = (t: FlowTx) => flowKind(t) === "spending";
/** Real income: money you earned (salary, OT…), not loans or repayments. */
export const isEarning = (t: FlowTx) => flowKind(t) === "income";

export const FLOW_LABELS: Record<Exclude<FlowKind, "spending" | "income" | "transfer">, string> = {
  adjustment: "Balance adjustments",
  investment: "Invested",
  debt_repayment: "Loan principal paid",
  lending: "Lend & Borrow",
  loan_received: "Loans received",
};
