import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft, ChevronRight, ArrowDownLeft, ArrowUpRight, ArrowLeftRight, Flag, CircleDot,
} from "lucide-react";
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine,
} from "recharts";
import { formatCurrency, Currency } from "@/lib/data";
import { cn, toLocalISODate } from "@/lib/utils";
import { ToggleSelect } from "@/components/ui/toggle-select";

/**
 * One month as a timeline: what the wallets held when the month started, every
 * income, expense and transfer in date order with the running balance after
 * it, and what they held at the end (or now, for the current month).
 *
 * The opening balance is worked back from today's wallet balances: every
 * transaction dated on or after the 1st is undone, using the same balance
 * rules the app uses when it saves a transaction (a transfer takes the amount
 * from one wallet and gives amount × rate − charge to the other).
 *
 * It always works in one currency at a time — amounts are never converted.
 * A transfer between currencies shows up as the amount that actually left or
 * arrived in this currency's wallets, with the other side noted underneath.
 */

type Tx = {
  id: string;
  type: string;
  amount: number;
  currency: string;
  category: string;
  description: string | null;
  date: string;
  created_at: string;
  account_id: string;
  to_account_id: string | null;
  exchange_rate: number | null;
  transfer_charge: number | null;
};

type Wallet = { id: string; name: string; currency: string; balance: number };

interface Props {
  transactions: Tx[];
  accounts: Wallet[];
  /** Currency to open with (the page's currency tab, or the base currency). */
  defaultCurrency: string;
}

const MONTH_FMT = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });
const DAY_FMT = new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short" });

function monthBounds(offset: number) {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  return { first, last, start: toLocalISODate(first), end: toLocalISODate(last) };
}

const parseDay = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};

type Entry = {
  tx: Tx;
  delta: number; // effect on the wallets being shown, in the display currency
  balance: number; // running balance after this entry
};

export function MonthTimeline({ transactions, accounts, defaultCurrency }: Props) {
  const [offset, setOffset] = useState(0); // 0 = this month, -1 = last month …
  const [walletId, setWalletId] = useState("all");
  const [showTransfers, setShowTransfers] = useState(true);

  const currencies = useMemo(() => {
    const list = [...new Set(accounts.map((a) => a.currency))];
    return list.sort((a, b) => (a === defaultCurrency ? -1 : b === defaultCurrency ? 1 : a.localeCompare(b)));
  }, [accounts, defaultCurrency]);
  const [currency, setCurrency] = useState(defaultCurrency);
  // Follow the page's currency tab when it changes.
  useEffect(() => { setCurrency(defaultCurrency); }, [defaultCurrency]);
  const activeCurrency = currencies.includes(currency) ? currency : currencies[0] ?? defaultCurrency;

  // Wallets this view covers (the currency, then the optional wallet chip).
  const tabWallets = useMemo(
    () => accounts.filter((a) => a.currency === activeCurrency),
    [accounts, activeCurrency],
  );
  useEffect(() => { setWalletId("all"); }, [activeCurrency]);
  const wallets = walletId === "all" ? tabWallets : tabWallets.filter((a) => a.id === walletId);
  const inScope = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);
  const walletName = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts]);

  /** Balance change this transaction made to the wallets in scope. */
  const effect = (t: Tx): number => {
    let d = 0;
    const from = inScope.get(t.account_id);
    if (from) {
      const sign = t.type === "income" ? 1 : -1;
      d += Number(t.amount) * sign;
    }
    if (t.type === "transfer" && t.to_account_id) {
      const to = inScope.get(t.to_account_id);
      if (to) {
        const credit = Number(t.amount) * (Number(t.exchange_rate) || 1) - (Number(t.transfer_charge) || 0);
        d += credit;
      }
    }
    return d;
  };
  const touches = (t: Tx) => inScope.has(t.account_id) || (!!t.to_account_id && inScope.has(t.to_account_id));

  const { start, end, first } = monthBounds(offset);
  const todayISO = toLocalISODate(new Date());
  const isCurrent = offset === 0;

  const data = useMemo(() => {
    const now = wallets.reduce((s, w) => s + Number(w.balance), 0);
    const relevant = transactions.filter(touches);
    // Undo everything dated from the 1st onwards to get the opening balance.
    const fromStart = relevant.filter((t) => t.date >= start);
    const opening = now - fromStart.reduce((s, t) => s + effect(t), 0);

    const monthTx = relevant
      .filter((t) => t.date >= start && t.date <= end)
      .sort((a, b) => (a.date === b.date ? a.created_at.localeCompare(b.created_at) : a.date.localeCompare(b.date)));

    let running = opening;
    let income = 0, expense = 0, transfers = 0;
    const entries: Entry[] = monthTx.map((tx) => {
      const delta = effect(tx);
      running += delta;
      if (tx.type === "income") income += delta;
      else if (tx.type === "expense") expense -= delta;
      else transfers += delta;
      return { tx, delta, balance: running };
    });
    return { opening, closing: running, income, expense, transfers, entries };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactions, wallets, start, end]);

  // Daily balance for the chart (up to today in the current month).
  const chart = useMemo(() => {
    const lastDay = isCurrent ? new Date().getDate() : monthBounds(offset).last.getDate();
    const byDay = new Map<number, number>();
    data.entries.forEach((e) => byDay.set(parseDay(e.tx.date).getDate(), e.balance));
    const points: { day: number; balance: number }[] = [];
    let bal = data.opening;
    for (let d = 1; d <= lastDay; d++) {
      if (byDay.has(d)) bal = byDay.get(d)!;
      points.push({ day: d, balance: Math.round(bal * 100) / 100 });
    }
    return points;
  }, [data, isCurrent, offset]);

  // Group the entries by day for the list.
  const days = useMemo(() => {
    const groups: { date: string; entries: Entry[]; net: number; balance: number }[] = [];
    for (const e of data.entries) {
      if (!showTransfers && e.tx.type === "transfer") continue;
      let g = groups[groups.length - 1];
      if (!g || g.date !== e.tx.date) {
        g = { date: e.tx.date, entries: [], net: 0, balance: e.balance };
        groups.push(g);
      }
      g.entries.push(e);
      g.net += e.delta;
      g.balance = e.balance;
    }
    return groups;
  }, [data, showTransfers]);

  const walletCurrency = useMemo(() => new Map(accounts.map((a) => [a.id, a.currency])), [accounts]);
  /** "100 ILS @ 98.69" for a transfer whose other side is in another currency. */
  const crossNote = (tx: Tx): string | null => {
    const fromCur = walletCurrency.get(tx.account_id);
    const toCur = tx.to_account_id ? walletCurrency.get(tx.to_account_id) : undefined;
    if (!fromCur || !toCur || fromCur === toCur) return null;
    const rate = Number(tx.exchange_rate) || 1;
    const sent = `${Number(tx.amount).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${fromCur}`;
    const got = `${(Number(tx.amount) * rate - (Number(tx.transfer_charge) || 0)).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${toCur}`;
    return `${sent} → ${got} @ ${rate.toLocaleString("en-US", { maximumFractionDigits: 4 })}`;
  };
  const fmt = (n: number) => formatCurrency(n, activeCurrency as Currency);
  const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt(Math.abs(n))}`;
  const transferCount = data.entries.filter((e) => e.tx.type === "transfer").length;
  const walletOptions = [
    { value: "all", label: `All ${activeCurrency} wallets` },
    ...tabWallets.map((w) => ({ value: w.id, label: w.name })),
  ];

  return (
    <div className="glass-card p-4 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div>
          <h3 className="text-sm font-semibold text-muted-foreground tracking-normal">
            Month timeline ({activeCurrency})
          </h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            What you started the month with, every movement in order, and where it ended
          </p>
        </div>
        <div className="flex items-center gap-1 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setOffset((o) => o - 1)}
            className="h-8 w-8 grid place-items-center rounded-full border border-border hover:bg-secondary"
            aria-label="Previous month"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[8.5rem] text-center text-sm font-semibold">{MONTH_FMT.format(first)}</span>
          <button
            type="button"
            onClick={() => setOffset((o) => Math.min(0, o + 1))}
            disabled={isCurrent}
            className="h-8 w-8 grid place-items-center rounded-full border border-border hover:bg-secondary disabled:opacity-30 disabled:hover:bg-transparent"
            aria-label="Next month"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2 mb-4">
        {currencies.length > 1 && (
          <ToggleSelect
            options={currencies.map((c) => ({ value: c, label: c }))}
            value={activeCurrency}
            onValueChange={setCurrency}
          />
        )}
        {tabWallets.length > 1 && (
          <ToggleSelect options={walletOptions} value={walletId} onValueChange={setWalletId} />
        )}
      </div>

      {/* Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
        <div className="rounded-lg bg-secondary/50 p-3">
          <p className="text-[11px] text-muted-foreground">Start of month</p>
          <p className="font-mono text-sm font-semibold mt-0.5">{fmt(data.opening)}</p>
        </div>
        <div className="rounded-lg bg-success/10 p-3">
          <p className="text-[11px] text-muted-foreground">Money in</p>
          <p className="font-mono text-sm font-semibold mt-0.5 text-success">+{fmt(data.income)}</p>
        </div>
        <div className="rounded-lg bg-destructive/10 p-3">
          <p className="text-[11px] text-muted-foreground">Money out</p>
          <p className="font-mono text-sm font-semibold mt-0.5 text-destructive">−{fmt(data.expense)}</p>
        </div>
        <div className="rounded-lg bg-primary/10 p-3">
          <p className="text-[11px] text-muted-foreground">{isCurrent ? "Now" : "End of month"}</p>
          <p className="font-mono text-sm font-semibold mt-0.5">{fmt(data.closing)}</p>
          <p className={cn("text-[11px] mt-0.5", data.closing - data.opening >= 0 ? "text-success" : "text-destructive")}>
            {signed(data.closing - data.opening)}
          </p>
        </div>
      </div>
      {Math.abs(data.transfers) >= 0.005 && (
        <p className="text-[11px] text-muted-foreground -mt-2 mb-3">
          Transfers to/from other wallets: {signed(data.transfers)}
        </p>
      )}

      {/* Balance through the month */}
      <div className="h-44 mb-4">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={chart} margin={{ top: 6, right: 6, bottom: 0, left: -6 }}>
            <defs>
              <linearGradient id="mtBal" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
                <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
            <XAxis dataKey="day" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={16} />
            <YAxis
              tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)))}
              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
              axisLine={false}
              tickLine={false}
              width={44}
              domain={["auto", "auto"]}
            />
            <ReferenceLine y={data.opening} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" />
            <Tooltip
              labelFormatter={(d) => DAY_FMT.format(new Date(first.getFullYear(), first.getMonth(), Number(d)))}
              formatter={(v: number) => [fmt(v), "Balance"]}
              contentStyle={{
                background: "hsl(var(--popover))",
                border: "1px solid hsl(var(--border))",
                borderRadius: 8,
                fontSize: 12,
                color: "hsl(var(--popover-foreground))",
              }}
            />
            <Area type="stepAfter" dataKey="balance" stroke="hsl(var(--primary))" strokeWidth={2} fill="url(#mtBal)" />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      {transferCount > 0 && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground mb-2 w-fit">
          <input
            type="checkbox"
            checked={showTransfers}
            onChange={(e) => setShowTransfers(e.target.checked)}
            className="h-3.5 w-3.5"
          />
          Show transfers ({transferCount})
        </label>
      )}

      {/* Timeline */}
      <ol className="relative ml-2 border-l border-border pl-5 space-y-4">
        <li className="relative">
          <span className="absolute -left-[1.72rem] top-0.5 grid h-5 w-5 place-items-center rounded-full bg-secondary ring-4 ring-card">
            <Flag className="h-3 w-3 text-muted-foreground" />
          </span>
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-xs font-semibold">{DAY_FMT.format(first)} · Start of month</p>
            <p className="font-mono text-xs font-semibold">{fmt(data.opening)}</p>
          </div>
        </li>

        {days.length === 0 && (
          <li className="text-xs text-muted-foreground py-2">No money in or out this month yet.</li>
        )}

        {days.map((g) => (
          <li key={g.date} className="relative">
            <span className="absolute -left-[1.6rem] top-1 h-3 w-3 rounded-full bg-primary ring-4 ring-card" />
            <div className="flex items-baseline justify-between gap-3 mb-1.5">
              <p className="text-xs font-semibold">
                {DAY_FMT.format(parseDay(g.date))}
                {g.date === todayISO && <span className="ml-1.5 text-[10px] font-medium text-primary">Today</span>}
              </p>
              <p className="text-[11px] text-muted-foreground whitespace-nowrap">
                <span className={cn("font-medium", g.net > 0 ? "text-success" : g.net < 0 ? "text-destructive" : "")}>
                  {signed(g.net)}
                </span>
                {" · "}balance <span className="font-mono text-foreground">{fmt(g.balance)}</span>
              </p>
            </div>
            <div className="space-y-1">
              {g.entries.map(({ tx, delta, balance }) => {
                const isTransfer = tx.type === "transfer";
                const Icon = isTransfer ? ArrowLeftRight : tx.type === "income" ? ArrowDownLeft : ArrowUpRight;
                const title = isTransfer
                  ? `${walletName.get(tx.account_id) ?? "?"} → ${walletName.get(tx.to_account_id ?? "") ?? "?"}`
                  : tx.category.replace(" > ", " › ");
                return (
                  <div key={tx.id} className="flex items-center gap-2.5 rounded-lg bg-secondary/30 px-2.5 py-2">
                    <span
                      className={cn(
                        "grid h-7 w-7 shrink-0 place-items-center rounded-full",
                        isTransfer ? "bg-muted text-muted-foreground"
                          : tx.type === "income" ? "bg-success/15 text-success" : "bg-destructive/15 text-destructive",
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{title}</p>
                      <p className="text-[11px] text-muted-foreground break-words">
                        {[
                          tx.description,
                          isTransfer ? crossNote(tx) ?? "Transfer" : walletName.get(tx.account_id),
                        ].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={cn(
                          "font-mono text-sm font-medium",
                          delta > 0 ? "text-success" : delta < 0 ? "text-destructive" : "text-muted-foreground",
                        )}
                      >
                        {Math.abs(delta) < 0.005 && isTransfer ? fmt(Number(tx.amount)) : signed(delta)}
                      </p>
                      <p className="font-mono text-[10px] text-muted-foreground">{fmt(balance)}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </li>
        ))}

        <li className="relative">
          <span className="absolute -left-[1.72rem] top-0.5 grid h-5 w-5 place-items-center rounded-full bg-primary/20 ring-4 ring-card">
            <CircleDot className="h-3 w-3 text-primary" />
          </span>
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-xs font-semibold">
              {isCurrent ? "Now" : `${DAY_FMT.format(monthBounds(offset).last)} · End of month`}
            </p>
            <p className="font-mono text-xs font-semibold">{fmt(data.closing)}</p>
          </div>
        </li>
      </ol>

      <p className="text-[11px] text-muted-foreground mt-4">
        The start-of-month figure is worked out from today's wallet balances by undoing every transaction since the 1st.
        If a wallet balance was ever typed in by hand in Accounts, the older months can be off by that amount.
        Each currency is shown on its own; a transfer to or from another currency shows the amount that moved in
        this currency.
      </p>
    </div>
  );
}
