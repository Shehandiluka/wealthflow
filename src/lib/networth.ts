/**
 * Net worth at past month-ends, rebuilt backwards from today's balances:
 * undo every change dated after the month-end. Same parts as the dashboard
 * widget: wallets + investments − debts.
 */
export interface NWAccount { id: string; balance: number; currency: string }
export interface NWTx {
  type: string; amount: number; date: string; account_id: string; to_account_id: string | null;
  exchange_rate: number | null; transfer_charge: number | null; debt_id: string | null; is_interest_payment: boolean | null;
}
export interface NWDebt { id: string; remaining_amount: number; currency: string; created_at: string }
export interface NWInvestment { id: string; value: number; currency: string; created_at: string }
export interface NWInvContribution { investment_id: string; value_change: number; date: string }
export interface NWGoalContribution { account_id: string | null; amount: number; date: string }

export interface NWAsset { value: number; currency: string; purchase_date: string | null; created_at: string; include_in_net_worth: boolean }
export interface NWPoint { date: string; cash: number; investments: number; assets: number; debts: number; net: number }

export function netWorthHistory(
  dates: string[], // ISO dates (inclusive end of day), any order
  data: {
    accounts: NWAccount[]; txs: NWTx[]; debts: NWDebt[]; investments: NWInvestment[];
    invContributions: NWInvContribution[]; goalContributions: NWGoalContribution[];
    assets?: NWAsset[];
  },
  toBase: (amount: number, currency: string) => number,
): NWPoint[] {
  const accCur = new Map(data.accounts.map((a) => [a.id, a.currency]));
  return dates.map((d) => {
    // Wallets: today's balance minus everything that happened after d.
    const bal = new Map(data.accounts.map((a) => [a.id, Number(a.balance)]));
    for (const t of data.txs) {
      if (t.date <= d) continue;
      const a = Number(t.amount);
      if (t.type === "income") bal.set(t.account_id, (bal.get(t.account_id) ?? 0) - a);
      else if (t.type === "expense") bal.set(t.account_id, (bal.get(t.account_id) ?? 0) + a);
      else if (t.type === "transfer") {
        bal.set(t.account_id, (bal.get(t.account_id) ?? 0) + a);
        if (t.to_account_id) {
          const got = a * (Number(t.exchange_rate) || 1) - (Number(t.transfer_charge) || 0);
          bal.set(t.to_account_id, (bal.get(t.to_account_id) ?? 0) - got);
        }
      }
    }
    // Goal contributions take money out of a wallet without a transaction row.
    for (const c of data.goalContributions) {
      if (c.date > d && c.account_id) bal.set(c.account_id, (bal.get(c.account_id) ?? 0) + Number(c.amount));
    }
    let cash = 0;
    for (const [id, v] of bal) cash += toBase(v, accCur.get(id) ?? "LKR");

    let investments = 0;
    for (const inv of data.investments) {
      if (inv.created_at.slice(0, 10) > d) continue;
      const later = data.invContributions
        .filter((c) => c.investment_id === inv.id && c.date > d)
        .reduce((s, c) => s + Number(c.value_change), 0);
      investments += toBase(Math.max(0, Number(inv.value) - later), inv.currency);
    }

    let debts = 0;
    for (const debt of data.debts) {
      if (debt.created_at.slice(0, 10) > d) continue;
      let r = Number(debt.remaining_amount);
      for (const t of data.txs) {
        if (t.debt_id !== debt.id || t.date <= d || t.is_interest_payment) continue;
        if (t.type === "expense") r += Number(t.amount); // principal paid later → owed more back then
        else if (t.type === "income") r -= Number(t.amount); // loan received later → owed less back then
      }
      debts += toBase(Math.max(0, r), debt.currency);
    }
    // Property counts at today's value from the day it was bought (or added).
    let assets = 0;
    for (const a of data.assets ?? []) {
      if (!a.include_in_net_worth || (a.purchase_date ?? a.created_at.slice(0, 10)) > d) continue;
      assets += toBase(Number(a.value), a.currency);
    }
    return { date: d, cash, investments, assets, debts, net: cash + investments + assets - debts };
  });
}

/** Last day of each of the past `n` months, plus today. */
export function monthEnds(n: number, today = new Date()): string[] {
  const out: string[] = [];
  for (let i = n; i >= 1; i--) {
    const d = new Date(Date.UTC(today.getFullYear(), today.getMonth() - i + 1, 0));
    out.push(d.toISOString().slice(0, 10));
  }
  const t = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  out.push(t);
  return out;
}
