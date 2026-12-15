/**
 * Month-end balance forecast per wallet:
 *   today's balance
 *   + recurring income due before month end
 *   − bills / recurring expenses due before month end (reminders included)
 *   − everyday spending at your usual pace (average per day over the last
 *     3 full months, for the days left), from the wallet that normally pays it.
 * Debt payments with no linked recurring item are listed separately because
 * the app doesn't know which wallet they'll come from.
 */
import { advanceDue } from "@/lib/schedule";
import { flowKind } from "@/lib/flows";

export interface FAccount { id: string; name: string; balance: number; currency: string }
export interface FRecurring {
  id: string; description: string; type: string; amount: number; account_id: string;
  to_account_id: string | null; next_due: string; frequency: string; is_active: boolean; debt_id?: string | null;
  exchange_rate?: number | null; category?: string;
}
export interface FTx {
  type: string; amount: number; date: string; account_id: string; category: string;
  investment_id?: string | null; debt_id?: string | null; is_interest_payment?: boolean | null;
}
export interface FDebt { id: string; name: string; due_date: number; currency: string; monthlyPayment: number; is_hidden?: boolean; remaining_amount: number }

export interface WalletForecast {
  account: FAccount;
  today: number;
  income: number;
  bills: number;
  everyday: number; // expected everyday spending
  end: number;
  items: { label: string; date: string; amount: number }[]; // signed
}

export interface Forecast {
  monthEnd: string;
  daysLeft: number;
  wallets: WalletForecast[];
  debtsDue: { name: string; date: string; amount: number; currency: string }[];
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function forecastMonthEnd(
  today: Date,
  accounts: FAccount[],
  recurring: FRecurring[],
  txs: FTx[],
  debts: FDebt[],
): Forecast {
  const todayIso = iso(today);
  const end = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  const monthEnd = iso(end);
  const daysLeft = Math.max(0, end.getDate() - today.getDate());

  const out = new Map<string, WalletForecast>(
    accounts.map((a) => [a.id, { account: a, today: Number(a.balance), income: 0, bills: 0, everyday: 0, end: Number(a.balance), items: [] }]),
  );
  const add = (id: string, label: string, date: string, amount: number, kind: "income" | "bills") => {
    const w = out.get(id);
    if (!w) return;
    w[kind] += Math.abs(amount);
    w.end += amount;
    w.items.push({ label, date, amount });
  };

  // Recurring items due between today and month end (overdue reminders count too: still to be paid).
  const debtsWithRecurring = new Set<string>();
  for (const r of recurring) {
    if (!r.is_active) continue;
    if (r.debt_id) debtsWithRecurring.add(r.debt_id);
    let due = r.next_due;
    let guard = 0;
    // Long-overdue items (over a month) are stale reminders, not money that will leave this month.
    if (due < todayIso && (today.getTime() - new Date(due + "T00:00:00").getTime()) / 86400000 > 31) continue;
    let overdueCounted = false;
    while (due <= monthEnd && guard++ < 40) {
      // A missed payment is still owed, but only once — not once per missed cycle.
      if (due < todayIso) {
        if (overdueCounted) {
          due = advanceDue(due, r.frequency);
          continue;
        }
        overdueCounted = true;
      }
      const amt = Number(r.amount);
      if (r.type === "income") add(r.account_id, r.description, due, amt, "income");
      else if (r.type === "expense") add(r.account_id, r.description, due, -amt, "bills");
      else if (r.type === "transfer" && r.to_account_id) {
        add(r.account_id, r.description, due, -amt, "bills");
        add(r.to_account_id, r.description, due, amt * (Number(r.exchange_rate) || 1), "income");
      }
      due = advanceDue(due, r.frequency);
    }
  }

  // Everyday spending: what's usually spent from each wallet in a month (the
  // middle of the last 3 full months, so one big month doesn't skew it), minus
  // what has already gone out this month. Works for steady daily spending and
  // for people who spend in a few lumps after payday.
  const monthKeys = [1, 2, 3].map((k) => iso(new Date(today.getFullYear(), today.getMonth() - k, 1)).slice(0, 7));
  const thisMonth = todayIso.slice(0, 7);
  const spent = new Map<string, Map<string, number>>(); // wallet -> month -> total
  // Categories already covered by a recurring item are counted there, not twice.
  const billCats = new Set(recurring.filter((r) => r.is_active && r.type === "expense").map((r) => r.category ?? ""));
  for (const t of txs) {
    const m = t.date.slice(0, 7);
    if ((m !== thisMonth && !monthKeys.includes(m)) || flowKind(t) !== "spending" || billCats.has(t.category)) continue;
    if (m === thisMonth && t.date > todayIso) continue;
    const byMonth = spent.get(t.account_id) ?? new Map<string, number>();
    byMonth.set(m, (byMonth.get(m) ?? 0) + Number(t.amount));
    spent.set(t.account_id, byMonth);
  }
  for (const [id, byMonth] of spent) {
    const w = out.get(id);
    if (!w || daysLeft === 0) continue;
    const totals = monthKeys.map((m) => byMonth.get(m) ?? 0).sort((x, y) => x - y);
    const usual = totals[1];
    const e = Math.round(Math.max(0, usual - (byMonth.get(thisMonth) ?? 0)) * 100) / 100;
    if (e <= 0) continue;
    w.everyday = e;
    w.end -= e;
  }

  // Debt payments still due this month that aren't already a recurring item.
  const debtsDue: Forecast["debtsDue"] = [];
  const day = today.getDate();
  for (const d of debts) {
    if (d.is_hidden || Number(d.remaining_amount) <= 0 || debtsWithRecurring.has(d.id) || d.monthlyPayment <= 0) continue;
    const dueDay = Math.min(Math.max(Number(d.due_date) || 1, 1), end.getDate());
    if (dueDay < day) continue; // this month's date already passed
    const paidThisMonth = txs.some((t) => t.debt_id === d.id && t.date.slice(0, 7) === todayIso.slice(0, 7) && t.type === "expense");
    if (paidThisMonth) continue;
    debtsDue.push({ name: d.name, date: `${todayIso.slice(0, 8)}${String(dueDay).padStart(2, "0")}`, amount: d.monthlyPayment, currency: d.currency });
  }

  for (const w of out.values()) {
    w.end = Math.round(w.end * 100) / 100;
    w.items.sort((a, b) => a.date.localeCompare(b.date));
  }
  return { monthEnd, daysLeft, wallets: [...out.values()], debtsDue };
}
