/**
 * Spot payments that repeat on a schedule (subscriptions, bills): the same
 * thing (description, or category when there's no description) paid at least
 * 3 times, roughly monthly or weekly, for roughly the same amount.
 */
import { flowKind } from "@/lib/flows";

export interface STx {
  id: string; type: string; amount: number; currency: string; date: string; account_id: string;
  category: string; description: string; investment_id?: string | null; debt_id?: string | null; is_interest_payment?: boolean | null;
}
export interface SRecurring { category: string; amount: number; is_active: boolean; type: string; description: string }

export interface DetectedSubscription {
  key: string;
  label: string;
  category: string;
  account_id: string;
  currency: string;
  amount: number; // typical amount
  frequency: "monthly" | "weekly";
  count: number;
  lastDate: string;
  nextDate: string;
  monthlyCost: number;
}

const DAY = 86400000;
const norm = (s: string) => s.toLowerCase().replace(/[0-9]+/g, " ").replace(/[^\p{L}\s]/gu, " ").replace(/\s+/g, " ").trim();
const median = (xs: number[]) => {
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const addDays = (iso: string, n: number) => new Date(new Date(iso + "T00:00:00Z").getTime() + n * DAY).toISOString().slice(0, 10);

export function detectSubscriptions(txs: STx[], recurring: SRecurring[], today = new Date()): DetectedSubscription[] {
  const since = new Date(today.getTime() - 200 * DAY).toISOString().slice(0, 10);
  const groups = new Map<string, STx[]>();
  for (const t of txs) {
    if (t.type !== "expense" || t.date < since || flowKind(t) !== "spending") continue;
    const d = norm(t.description || "");
    const key = `${t.currency}|${d.length >= 3 ? d : `cat:${t.category}`}`;
    const g = groups.get(key) ?? [];
    g.push(t);
    groups.set(key, g);
  }

  const out: DetectedSubscription[] = [];
  for (const [key, list] of groups) {
    if (list.length < 3) continue;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const amounts = sorted.map((t) => Number(t.amount));
    const typical = median(amounts);
    // Keep the payments close to the typical amount (a one-off big purchase in the same category doesn't count).
    const close = sorted.filter((t) => Math.abs(Number(t.amount) - typical) <= Math.max(typical * 0.15, 1));
    if (close.length < 3) continue;
    const gaps: number[] = [];
    for (let i = 1; i < close.length; i++) gaps.push((Date.parse(close[i].date) - Date.parse(close[i - 1].date)) / DAY);
    const gap = median(gaps);
    let frequency: DetectedSubscription["frequency"] | null = null;
    if (gap >= 25 && gap <= 36) frequency = "monthly";
    else if (gap >= 6 && gap <= 8) frequency = "weekly";
    if (!frequency) continue;
    // Most gaps must fit the rhythm (not just the median).
    const fits = gaps.filter((g) => (frequency === "monthly" ? g >= 20 && g <= 40 : g >= 5 && g <= 9)).length;
    if (fits < Math.ceil(gaps.length * 0.6)) continue;

    const last = close[close.length - 1];
    const amount = Math.round(median(close.map((t) => Number(t.amount))) * 100) / 100;
    // Already a recurring item / reminder for this? Skip it.
    const covered = recurring.some((r) => r.is_active && r.type === "expense" && r.category === last.category
      && Math.abs(Number(r.amount) - amount) <= amount * 0.15);
    if (covered) continue;

    const label = last.description?.trim() || last.category.split(" > ").pop() || last.category;
    out.push({
      key, label, category: last.category, account_id: last.account_id, currency: last.currency, amount, frequency,
      count: close.length, lastDate: last.date, nextDate: addDays(last.date, frequency === "monthly" ? 30 : 7),
      monthlyCost: frequency === "monthly" ? amount : Math.round(amount * 4.33 * 100) / 100,
    });
  }
  return out.sort((a, b) => b.monthlyCost - a.monthlyCost);
}
