import { flowKind, type FlowTx } from "@/lib/flows";

export interface YTx extends FlowTx {
  id: string;
  amount: number;
  date: string;
  account_id: string;
  to_account_id?: string | null;
  exchange_rate?: number | null;
  transfer_charge?: number | null;
  description?: string | null;
}

export interface YearReview {
  year: number;
  count: number;
  daysTracked: number;
  /** per currency */
  earned: Record<string, number>;
  spent: Record<string, number>;
  /** everything in the base currency (LKR) at today's rates */
  earnedBase: number;
  spentBase: number;
  savingsRate: number | null; // 0..1
  topCategories: { name: string; amountBase: number; share: number }[];
  biggest: { description: string; amount: number; currency: string; date: string } | null;
  priciestMonth: { month: string; amountBase: number } | null;
  quietestMonth: { month: string; amountBase: number } | null;
  sentHome: { sent: Record<string, number>; received: Record<string, number>; count: number };
  favourite: { name: string; times: number } | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function yearReview(
  year: number,
  txs: YTx[],
  currencyOf: (accountId: string) => string | undefined,
  toBase: (amount: number, currency: string) => number,
): YearReview {
  const y = String(year);
  const inYear = txs.filter((t) => t.date.startsWith(y));
  const earned: Record<string, number> = {};
  const spent: Record<string, number> = {};
  let earnedBase = 0;
  let spentBase = 0;
  const cats = new Map<string, number>();
  const months = new Map<string, number>();
  const places = new Map<string, { name: string; n: number }>();
  const days = new Set<string>();
  let biggest: YearReview["biggest"] = null;
  let biggestBase = 0;
  const sentHome = { sent: {} as Record<string, number>, received: {} as Record<string, number>, count: 0 };

  for (const t of inYear) {
    days.add(t.date);
    const cur = currencyOf(t.account_id) ?? "LKR";
    const amt = Number(t.amount);
    const kind = flowKind(t);
    if (kind === "income") {
      earned[cur] = (earned[cur] ?? 0) + amt;
      earnedBase += toBase(amt, cur);
    } else if (kind === "spending") {
      const b = toBase(amt, cur);
      spent[cur] = (spent[cur] ?? 0) + amt;
      spentBase += b;
      // "Personal > Wasana" reads better as "Wasana" than everything lumped under "Personal".
      const [top, sub] = String(t.category || "Other").split(">").map((x) => x.trim());
      const main = (top === "Personal" && sub ? sub : top) || "Other";
      cats.set(main, (cats.get(main) ?? 0) + b);
      const m = t.date.slice(0, 7);
      months.set(m, (months.get(m) ?? 0) + b);
      if (b > biggestBase) {
        biggestBase = b;
        biggest = { description: t.description || t.category || "", amount: amt, currency: cur, date: t.date };
      }
      const name = (t.description || "").trim();
      if (name.length >= 3) {
        const k = name.toLowerCase();
        const e = places.get(k) ?? { name, n: 0 };
        e.n++;
        places.set(k, e);
      }
    } else if (kind === "transfer" && t.to_account_id) {
      const to = currencyOf(t.to_account_id);
      if (to && to !== cur) {
        sentHome.count++;
        sentHome.sent[cur] = r2((sentHome.sent[cur] ?? 0) + amt);
        const got = amt * (Number(t.exchange_rate) || 1) - (Number(t.transfer_charge) || 0);
        sentHome.received[to] = r2((sentHome.received[to] ?? 0) + got);
      }
    }
  }

  const monthList = [...months.entries()].sort((a, b) => b[1] - a[1]);
  const fav = [...places.values()].sort((a, b) => b.n - a.n)[0];
  for (const k of Object.keys(earned)) earned[k] = r2(earned[k]);
  for (const k of Object.keys(spent)) spent[k] = r2(spent[k]);

  return {
    year,
    count: inYear.length,
    daysTracked: days.size,
    earned,
    spent,
    earnedBase: r2(earnedBase),
    spentBase: r2(spentBase),
    savingsRate: earnedBase > 0 ? (earnedBase - spentBase) / earnedBase : null,
    topCategories: [...cats.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, amountBase]) => ({ name, amountBase: r2(amountBase), share: spentBase ? amountBase / spentBase : 0 })),
    biggest,
    priciestMonth: monthList.length ? { month: monthList[0][0], amountBase: r2(monthList[0][1]) } : null,
    quietestMonth: monthList.length > 1 ? { month: monthList[monthList.length - 1][0], amountBase: r2(monthList[monthList.length - 1][1]) } : null,
    sentHome,
    favourite: fav && fav.n >= 3 ? { name: fav.name, times: fav.n } : null,
  };
}
