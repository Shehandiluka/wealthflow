/**
 * Debt payoff simulation, month by month.
 *
 * Each month every debt first accrues its interest (a % of what's left, or a
 * fixed amount), the whole monthly budget pays all interest, and whatever is
 * left goes to principal — highest interest rate first ("avalanche") or
 * smallest balance first ("snowball"). A paid-off debt's money rolls over to
 * the next one.
 */
export interface PayoffDebt {
  id: string;
  name: string;
  remaining: number; // in one common currency
  /** Monthly interest as a fraction of the remaining balance (0.15 = 15%/month). */
  monthlyRate: number;
  /** Fixed monthly interest amount, when interest isn't a percentage. */
  fixedInterest: number;
}

export interface PayoffResult {
  months: number | null; // null → never paid off with this budget
  totalInterest: number;
  payoffMonth: Record<string, number>; // debt id → month number it's cleared
  firstShortfall: boolean; // budget doesn't even cover the interest
}

const MAX_MONTHS = 600;

export function monthlyInterestOf(d: Pick<PayoffDebt, "remaining" | "monthlyRate" | "fixedInterest">) {
  if (d.remaining <= 0) return 0;
  return d.monthlyRate > 0 ? d.remaining * d.monthlyRate : d.fixedInterest;
}

export function simulatePayoff(
  input: PayoffDebt[],
  monthlyBudget: number,
  strategy: "avalanche" | "snowball" = "avalanche",
): PayoffResult {
  const debts = input.filter((d) => d.remaining > 0.005).map((d) => ({ ...d }));
  const payoffMonth: Record<string, number> = {};
  let totalInterest = 0;
  const firstInterest = debts.reduce((s, d) => s + monthlyInterestOf(d), 0);
  if (!debts.length) return { months: 0, totalInterest: 0, payoffMonth, firstShortfall: false };
  if (monthlyBudget <= firstInterest + 0.005) {
    // Only the interest (or less) gets paid: the debt never goes down.
    return { months: null, totalInterest: Infinity, payoffMonth, firstShortfall: monthlyBudget < firstInterest - 0.005 };
  }

  for (let month = 1; month <= MAX_MONTHS; month++) {
    let budget = monthlyBudget;
    for (const d of debts) {
      if (d.remaining <= 0) continue;
      const interest = monthlyInterestOf(d);
      totalInterest += interest;
      budget -= interest;
    }
    const order = debts
      .filter((d) => d.remaining > 0)
      .sort((a, b) =>
        strategy === "avalanche"
          ? effectiveRate(b) - effectiveRate(a) || a.remaining - b.remaining
          : a.remaining - b.remaining,
      );
    for (const d of order) {
      if (budget <= 0) break;
      const pay = Math.min(d.remaining, budget);
      d.remaining -= pay;
      budget -= pay;
      if (d.remaining <= 0.005) {
        d.remaining = 0;
        payoffMonth[d.id] = month;
      }
    }
    if (debts.every((d) => d.remaining <= 0)) {
      return { months: month, totalInterest: round2(totalInterest), payoffMonth, firstShortfall: false };
    }
  }
  return { months: null, totalInterest: Infinity, payoffMonth, firstShortfall: false };
}

/** Comparable monthly cost per unit owed, so fixed-interest debts can be ranked too. */
function effectiveRate(d: PayoffDebt) {
  return d.monthlyRate > 0 ? d.monthlyRate : d.remaining > 0 ? d.fixedInterest / d.remaining : 0;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
