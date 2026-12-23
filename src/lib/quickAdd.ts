// Pure helpers for the Quick Add screen: amount text, quick-add steps,
// remembered choices, recent/frequent categories and validation.
// Money is handled in whole cents to avoid floating-point drift.

export type TxKind = "expense" | "income" | "transfer";

/** Keep only what an amount can contain: digits and one dot with up to 2 decimals. */
export function cleanAmount(raw: string): string {
  let s = raw.replace(/,/g, "").replace(/[^\d.]/g, "");
  const dot = s.indexOf(".");
  if (dot !== -1) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, "").slice(0, 2);
  s = s.replace(/^0+(?=\d)/, ""); // "007" → "7", keeps "0.5"
  if (s.startsWith(".")) s = "0" + s;
  const [int] = s.split(".");
  if (int.length > 12) return s.slice(0, 12) + s.slice(int.length); // no absurd numbers
  return s;
}

/** "1234567.5" → "1,234,567.5" while typing (keeps a trailing dot). */
export function formatAmountInput(clean: string): string {
  if (!clean) return "";
  const [int, dec] = clean.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return dec !== undefined ? `${grouped}.${dec}` : grouped;
}

export const toCents = (clean: string) => {
  if (!clean) return 0;
  const [int, dec = ""] = clean.split(".");
  return Number(int || "0") * 100 + Number((dec + "00").slice(0, 2));
};
export const fromCents = (c: number) => (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2).replace(/0$/, ""));

/** Add a quick step (e.g. +500) without floating-point errors. */
export function addToAmount(clean: string, step: number) {
  return fromCents(toCents(clean) + Math.round(step * 100));
}

export function backspace(clean: string) {
  return clean.slice(0, -1);
}

/** Quick-add buttons that make sense for the wallet's currency. */
export function quickSteps(currency: string | undefined): number[] {
  switch (currency) {
    case "LKR":
    case "INR":
      return [100, 500, 1000, 5000, 10000];
    default:
      return [10, 50, 100, 500, 1000];
  }
}

// ---------- remembered choices (per signed-in user, on this device) ----------

export interface QuickAddPrefs {
  lastType: TxKind;
  expense: { accountId?: string; category?: string };
  income: { accountId?: string; category?: string };
  transfer: { fromId?: string; toId?: string };
  /** Optional own quick-add buttons per currency, e.g. { LKR: [200, 1000] }. */
  steps?: Record<string, number[]>;
}

export const emptyPrefs = (): QuickAddPrefs => ({ lastType: "expense", expense: {}, income: {}, transfer: {} });
const prefsKey = (userId: string) => `wf-quickadd-${userId}`;

export function loadPrefs(userId: string | undefined): QuickAddPrefs {
  if (!userId) return emptyPrefs();
  try {
    const raw = localStorage.getItem(prefsKey(userId));
    return raw ? { ...emptyPrefs(), ...(JSON.parse(raw) as QuickAddPrefs) } : emptyPrefs();
  } catch {
    return emptyPrefs();
  }
}

export function savePrefs(userId: string | undefined, p: QuickAddPrefs) {
  if (!userId) return;
  try {
    localStorage.setItem(prefsKey(userId), JSON.stringify(p));
  } catch {
    /* storage full / private mode */
  }
}

/** Remember what was just saved so the next entry starts the same way. */
export function rememberSaved(
  p: QuickAddPrefs,
  s: { type: TxKind; accountId: string; toAccountId?: string; category?: string },
): QuickAddPrefs {
  const next: QuickAddPrefs = { ...p, lastType: s.type };
  if (s.type === "transfer") next.transfer = { fromId: s.accountId, toId: s.toAccountId };
  else next[s.type] = { accountId: s.accountId, category: s.category };
  return next;
}

// ---------- categories from real history ----------

interface HistTx { type: string; category: string; date: string; created_at?: string | null }

/** Distinct categories in the order you last used them. */
export function recentCategories(txs: HistTx[], type: TxKind, n = 6): string[] {
  if (type === "transfer") return [];
  const sorted = txs
    .filter((t) => t.type === type && t.category && t.category !== "Balance adjustment")
    .sort((a, b) => (b.date + (b.created_at ?? "")).localeCompare(a.date + (a.created_at ?? "")));
  const out: string[] = [];
  for (const t of sorted) {
    if (!out.includes(t.category)) out.push(t.category);
    if (out.length === n) break;
  }
  return out;
}

/** The categories you use most in the last `days` days. */
export function frequentCategories(txs: HistTx[], type: TxKind, today: string, n = 8, days = 90): string[] {
  if (type === "transfer") return [];
  const since = new Date(new Date(today + "T00:00:00").getTime() - days * 86400000).toISOString().slice(0, 10);
  const counts = new Map<string, number>();
  for (const t of txs) {
    if (t.type !== type || t.date < since || !t.category || t.category === "Balance adjustment") continue;
    counts.set(t.category, (counts.get(t.category) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([c]) => c);
}

// ---------- transfers between currencies (same rule as before) ----------

/**
 * "amount" mode: you know what arrived → rate = (received + charge) / sent.
 * "rate" mode: you know the rate → charge is kept as entered.
 * The receiving wallet gets amount × rate − charge either way.
 */
export function crossCurrency(mode: "amount" | "rate", sent: number, received: number, rate: number, charge: number) {
  if (mode === "amount") {
    const r = sent > 0 ? (received + charge) / sent : 1;
    return { exchange_rate: parseFloat(r.toFixed(6)), transfer_charge: charge };
  }
  return { exchange_rate: rate || 1, transfer_charge: charge };
}

// ---------- validation ----------

export interface QuickAddState {
  type: TxKind;
  amount: string; // clean
  accountId: string;
  toAccountId: string;
  category: string;
  crossCurrency: boolean;
  ccMode: "amount" | "rate";
  received: string;
  rate: string;
  serviceCharge: boolean;
  serviceChargeAmount: string;
}

/** The first thing missing, in plain words — or null when it can be saved. */
export function validateQuickAdd(s: QuickAddState): string | null {
  if (!(toCents(s.amount) > 0)) return "Enter an amount";
  if (!s.accountId) return s.type === "transfer" ? "Choose the wallet it comes from" : "Choose a wallet";
  if (s.type === "transfer") {
    if (!s.toAccountId) return "Choose the wallet it goes to";
    if (s.toAccountId === s.accountId) return "From and To can't be the same wallet";
    if (s.crossCurrency) {
      if (s.ccMode === "amount" && !(Number(s.received) > 0)) return "Enter the amount received";
      if (s.ccMode === "rate" && !(Number(s.rate) > 0)) return "Enter the exchange rate";
    }
  } else if (!s.category) {
    return "Choose a category";
  }
  if (s.serviceCharge && !(Number(s.serviceChargeAmount) > 0)) return "Enter the service charge";
  return null;
}
