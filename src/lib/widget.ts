// Data for the iPhone home-screen widget.
// The app writes a small snapshot into storage the widget can read (an iOS
// App Group) through the native WidgetBridge plugin. On the web this is a no-op.

import { Capacitor, registerPlugin } from "@capacitor/core";
import { isSpending } from "@/lib/flows";
import { toLocalISODate, toLocalYearMonth } from "@/lib/utils";

export interface WidgetSnapshot {
  updatedAt: string;
  /** Wallet balances added up per currency, biggest first. */
  totals: { currency: string; amount: number }[];
  /** Real spending (not transfers, savings, repayments) today / this month, per currency. */
  today: { currency: string; amount: number }[];
  month: { currency: string; amount: number }[];
  wallets: { name: string; currency: string; balance: number }[];
  nextBill: { name: string; due: string; amount: number; currency: string } | null;
}

interface SAccount { id: string; name: string; balance: number; currency: string }
interface STx {
  type: string; amount: number; date: string; account_id: string; category: string | null;
  investment_id?: string | null; debt_id?: string | null; is_interest_payment?: boolean | null;
}
interface SBill { description: string; next_due: string; amount: number; account_id: string; is_active: boolean; type: string; currency?: string }

const round = (n: number) => Math.round(n * 100) / 100;

function byCurrency(map: Map<string, number>) {
  return [...map.entries()]
    .filter(([, v]) => Math.abs(v) >= 0.005)
    .map(([currency, amount]) => ({ currency, amount: round(amount) }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
}

export function buildWidgetSnapshot(now: Date, accounts: SAccount[], txs: STx[], bills: SBill[]): WidgetSnapshot {
  const cur = new Map(accounts.map((a) => [a.id, a.currency]));
  const totals = new Map<string, number>();
  for (const a of accounts) totals.set(a.currency, (totals.get(a.currency) ?? 0) + Number(a.balance));

  const day = toLocalISODate(now);
  const ym = toLocalYearMonth(now);
  const today = new Map<string, number>();
  const month = new Map<string, number>();
  for (const t of txs) {
    if (!t.date.startsWith(ym) || !isSpending({ ...t, category: t.category ?? "" })) continue;
    const c = cur.get(t.account_id);
    if (!c) continue;
    month.set(c, (month.get(c) ?? 0) + Number(t.amount));
    if (t.date === day) today.set(c, (today.get(c) ?? 0) + Number(t.amount));
  }

  const next = bills
    .filter((b) => b.is_active && b.type === "expense")
    .sort((a, b) => a.next_due.localeCompare(b.next_due))[0];

  return {
    updatedAt: now.toISOString(),
    totals: byCurrency(totals),
    today: byCurrency(today),
    month: byCurrency(month),
    wallets: [...accounts]
      .sort((a, b) => Number(b.balance) - Number(a.balance))
      .slice(0, 4)
      .map((a) => ({ name: a.name, currency: a.currency, balance: round(Number(a.balance)) })),
    nextBill: next
      ? { name: next.description, due: next.next_due, amount: round(Number(next.amount)), currency: next.currency || cur.get(next.account_id) || "" }
      : null,
  };
}

interface WidgetBridgePlugin {
  update(options: { json: string }): Promise<void>;
  clear(): Promise<void>;
}

const WidgetBridge = registerPlugin<WidgetBridgePlugin>("WidgetBridge");
const onIOS = () => Capacitor.getPlatform() === "ios" && Capacitor.isPluginAvailable("WidgetBridge");

let last = "";
export async function pushWidgetSnapshot(s: WidgetSnapshot) {
  if (!onIOS()) return;
  const { updatedAt: _u, ...rest } = s;
  const key = JSON.stringify(rest);
  if (key === last) return; // nothing changed — don't wake the widget
  last = key;
  try {
    await WidgetBridge.update({ json: JSON.stringify(s) });
  } catch {
    /* widget extension missing (e.g. older build) — ignore */
  }
}

export async function clearWidget() {
  last = "";
  if (!onIOS()) return;
  try {
    await WidgetBridge.clear();
  } catch {
    /* ignore */
  }
}
