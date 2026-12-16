import { flowKind, type FlowTx } from "@/lib/flows";

export interface HomeTx extends FlowTx {
  amount: number;
  date: string;
  account_id: string;
}

export interface HomeMonth {
  month: string; // yyyy-mm
  total: number;
  groups: { name: string; amount: number }[];
}

/**
 * Where the money in one currency's wallets went (e.g. everything spent from
 * Rs. wallets in Sri Lanka), month by month. "Personal > Wasana" shows as
 * "Wasana", loan principal and EMIs as "Loans & EMI", "Project > House" as
 * "House (project)".
 */
export function groupName(t: HomeTx): string | null {
  const kind = flowKind(t);
  if (kind === "debt_repayment") return "Loans & EMI";
  if (kind !== "spending") return null;
  const [main, sub] = String(t.category || "Other").split(">").map((s) => s.trim());
  if (main === "Personal" && sub) return sub;
  if (main === "Project" && sub) return `${sub} (project)`;
  return main || "Other";
}

export function homeSpending(txs: HomeTx[], walletIds: Set<string>, months: string[]): HomeMonth[] {
  const by = new Map<string, Map<string, number>>(months.map((m) => [m, new Map()]));
  for (const t of txs) {
    if (!walletIds.has(t.account_id) || t.type !== "expense") continue;
    const m = by.get(t.date.slice(0, 7));
    const g = m && groupName(t);
    if (!m || !g) continue;
    m.set(g, (m.get(g) ?? 0) + Number(t.amount));
  }
  return months.map((month) => {
    const groups = [...by.get(month)!.entries()]
      .map(([name, amount]) => ({ name, amount: Math.round(amount * 100) / 100 }))
      .sort((a, b) => b.amount - a.amount);
    return { month, total: Math.round(groups.reduce((s, g) => s + g.amount, 0) * 100) / 100, groups };
  });
}
