import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ArrowUpRight, ArrowDownRight, X } from "lucide-react";
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from "recharts";
import { formatCurrency, Currency } from "@/lib/data";
import { cn, toLocalISODate } from "@/lib/utils";
import { ToggleSelect } from "@/components/ui/toggle-select";

/**
 * Month-by-month comparison of income or expenses for the last six months,
 * from the type total down to every main category and subcategory.
 *
 * - Each cell is shaded by how large it is within its own row, so the
 *   expensive months stand out at a glance.
 * - The current month is still running, so "Avg" and the change column use
 *   complete months only: the last complete month against the average of the
 *   four before it.
 * - Ticking rows draws them as lines in the chart above the table, to compare
 *   categories against each other.
 * - Tapping a cell lists the transactions behind that number.
 */

type Tx = {
  id: string;
  type: string;
  amount: number;
  currency: string;
  category: string;
  date: string;
  description?: string | null;
};

interface Props<T extends Tx> {
  /** Transactions already limited to the currency tab the page is showing. */
  transactions: T[];
  /** Amount in the page's display currency (converted for the overview tab). */
  amountOf: (t: T) => number;
  currency: string;
  onShowTransactions: (title: string, rows: T[]) => void;
}

const MONTHS = 6;
const LINE_COLORS = [
  "hsl(var(--primary))", "hsl(199, 89%, 48%)", "hsl(38, 92%, 50%)",
  "hsl(280, 65%, 60%)", "hsl(330, 75%, 55%)",
];
const MAX_COMPARE = LINE_COLORS.length;
const TOTAL_KEY = "__total__";
const GENERAL = "(General)";

function parseCategory(raw: string): { main: string; sub: string | null } {
  const idx = raw.indexOf(" > ");
  if (idx === -1) return { main: raw, sub: null };
  return { main: raw.slice(0, idx), sub: raw.slice(idx + 3) };
}

/** The last six calendar months, oldest first, as { key: "2026-07", label: "Jul" }. */
function lastMonths(): { key: string; label: string; start: string; end: string }[] {
  const now = new Date();
  const out = [];
  for (let i = MONTHS - 1; i >= 0; i--) {
    const first = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const last = new Date(now.getFullYear(), now.getMonth() - i + 1, 0);
    const label = first.toLocaleString("en-US", { month: "short" }) +
      (first.getMonth() === 0 || i === MONTHS - 1 ? ` '${String(first.getFullYear()).slice(2)}` : "");
    out.push({ key: toLocalISODate(first).slice(0, 7), label, start: toLocalISODate(first), end: toLocalISODate(last) });
  }
  return out;
}

type Row = {
  key: string; // TOTAL_KEY, "Food", or "Food > Dry" / "Food > (General)"
  name: string;
  level: 0 | 1 | 2;
  values: number[]; // one per month
  children?: Row[];
};

const compact = (n: number) =>
  Math.abs(n) >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M`
    : Math.abs(n) >= 10_000 ? `${Math.round(n / 1000)}k`
    : Math.abs(n) >= 1_000 ? `${(n / 1000).toFixed(1)}k`
    : Math.round(n).toString();

export function CategoryTrends<T extends Tx>({ transactions, amountOf, currency, onShowTransactions }: Props<T>) {
  const [kind, setKind] = useState<"expense" | "income">("expense");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [compare, setCompare] = useState<string[]>([TOTAL_KEY]);

  const months = useMemo(lastMonths, []);
  const scroller = useRef<HTMLDivElement>(null);
  const monthIndex = useMemo(() => new Map(months.map((m, i) => [m.key, i])), [months]);

  const inWindow = useMemo(
    () => transactions.filter((t) => t.type === kind && monthIndex.has(t.date.slice(0, 7))),
    [transactions, kind, monthIndex],
  );

  // Build total -> main -> sub rows with one value per month.
  const { total, mains } = useMemo(() => {
    const zero = () => Array(MONTHS).fill(0) as number[];
    const total: Row = { key: TOTAL_KEY, name: kind === "expense" ? "All expenses" : "All income", level: 0, values: zero() };
    const mainMap = new Map<string, { row: Row; subs: Map<string, Row> }>();
    for (const t of inWindow) {
      const i = monthIndex.get(t.date.slice(0, 7))!;
      const v = amountOf(t);
      const { main, sub } = parseCategory(t.category || "Other");
      total.values[i] += v;
      let m = mainMap.get(main);
      if (!m) {
        m = { row: { key: main, name: main, level: 1, values: zero() }, subs: new Map() };
        mainMap.set(main, m);
      }
      m.row.values[i] += v;
      const subName = sub ?? GENERAL;
      let s = m.subs.get(subName);
      if (!s) {
        s = { key: `${main} > ${subName}`, name: subName, level: 2, values: zero() };
        m.subs.set(subName, s);
      }
      s.values[i] += v;
    }
    const sum = (r: Row) => r.values.reduce((a, b) => a + b, 0);
    const mains = [...mainMap.values()]
      .map(({ row, subs }) => {
        const kids = [...subs.values()].sort((a, b) => sum(b) - sum(a));
        // A main category with only uncategorised spend has nothing to expand.
        row.children = kids.length === 1 && kids[0].name === GENERAL ? [] : kids;
        return row;
      })
      .sort((a, b) => sum(b) - sum(a));
    return { total, mains };
  }, [inWindow, monthIndex, amountOf, kind]);

  // On narrow screens the table scrolls sideways: start at the newest months.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [kind, inWindow.length]);

  const allRows = useMemo(() => {
    const map = new Map<string, Row>([[TOTAL_KEY, total]]);
    for (const m of mains) {
      map.set(m.key, m);
      m.children?.forEach((c) => map.set(c.key, c));
    }
    return map;
  }, [total, mains]);

  const chartRows = compare.map((k) => allRows.get(k)).filter(Boolean) as Row[];
  const chartData = months.map((m, i) => {
    const point: Record<string, number | string> = { month: m.label };
    chartRows.forEach((r) => { point[r.key] = Math.round(r.values[i] * 100) / 100; });
    return point;
  });

  const toggleOpen = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });

  const toggleCompare = (key: string) =>
    setCompare((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key)
        : prev.length >= MAX_COMPARE ? [...prev.slice(1), key]
        : [...prev, key],
    );

  const expandAll = () => setOpen(new Set(mains.filter((m) => m.children?.length).map((m) => m.key)));
  const collapseAll = () => setOpen(new Set());

  const rowsFor = (row: Row, monthIdx: number | null) =>
    inWindow.filter((t) => {
      if (monthIdx !== null && t.date.slice(0, 7) !== months[monthIdx].key) return false;
      if (row.key === TOTAL_KEY) return true;
      const { main, sub } = parseCategory(t.category || "Other");
      if (row.level === 1) return main === row.key;
      const subName = row.key.slice(row.key.indexOf(" > ") + 3);
      return main === row.key.slice(0, row.key.indexOf(" > ")) && (sub ?? GENERAL) === subName;
    }).sort((a, b) => b.date.localeCompare(a.date));

  const label = (row: Row) => row.level === 2
    ? `${row.key.slice(0, row.key.indexOf(" > "))} › ${row.name}`
    : row.name;

  const renderRow = (row: Row) => {
    const max = Math.max(...row.values, 0);
    // Complete months only (the last column is the month still running).
    const full = row.values.slice(0, MONTHS - 1);
    const lastFull = full[full.length - 1];
    const before = full.slice(0, -1);
    const beforeAvg = before.reduce((a, b) => a + b, 0) / before.length;
    const change = beforeAvg > 0 ? ((lastFull - beforeAvg) / beforeAvg) * 100 : null;
    const avg = full.reduce((a, b) => a + b, 0) / full.length;
    const hasKids = row.level === 1 && !!row.children?.length;
    const isOpen = open.has(row.key);
    const colorIdx = compare.indexOf(row.key);
    // Up is bad for expenses and good for income.
    const upIsGood = kind === "income";

    return (
      <tr
        key={row.key}
        className={cn(
          "border-b border-border/60 last:border-0",
          row.level === 0 && "bg-secondary/40 font-semibold",
          row.level === 2 && "text-muted-foreground",
        )}
      >
        <td className="sticky left-0 z-10 bg-card py-2 pr-2">
          <div className={cn("flex items-center gap-1.5 min-w-[9.5rem] max-w-[14rem]", row.level === 2 && "pl-6")}>
            <input
              type="checkbox"
              aria-label={`Compare ${label(row)} in the chart`}
              checked={colorIdx >= 0}
              onChange={() => toggleCompare(row.key)}
              className="h-3.5 w-3.5 shrink-0 accent-[hsl(var(--primary))]"
              style={colorIdx >= 0 ? { accentColor: LINE_COLORS[colorIdx] } : undefined}
            />
            {hasKids ? (
              <button
                type="button"
                onClick={() => toggleOpen(row.key)}
                className="flex items-center gap-1 min-w-0 text-left hover:text-primary"
                aria-expanded={isOpen}
              >
                {isOpen ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                <span className="truncate">{row.name}</span>
              </button>
            ) : (
              <span className={cn("truncate", row.level === 1 && "pl-[1.125rem]")}>{row.name}</span>
            )}
          </div>
        </td>
        {row.values.map((v, i) => {
          const share = max > 0 ? v / max : 0;
          return (
            <td key={i} className="py-1 px-0.5 text-right">
              <button
                type="button"
                disabled={v === 0}
                onClick={() => onShowTransactions(`${label(row)} — ${months[i].label}`, rowsFor(row, i))}
                className="w-full rounded px-1.5 py-1 font-mono text-xs tabular-nums disabled:cursor-default enabled:hover:ring-1 enabled:hover:ring-primary/50"
                style={v > 0 ? {
                  background: `hsl(var(--${kind === "expense" ? "destructive" : "success"}) / ${(0.08 + share * 0.32).toFixed(2)})`,
                } : undefined}
                title={formatCurrency(v, currency as Currency)}
              >
                {v === 0 ? <span className="text-muted-foreground/50">–</span> : compact(v)}
              </button>
            </td>
          );
        })}
        <td className="py-1 px-1.5 text-right font-mono text-xs tabular-nums">{avg ? compact(avg) : "–"}</td>
        <td className="py-1 pl-1.5 text-right text-xs whitespace-nowrap">
          {change === null ? (
            <span className="text-muted-foreground/50">–</span>
          ) : (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 font-medium",
                Math.abs(change) < 1 ? "text-muted-foreground"
                  : (change > 0) === upIsGood ? "text-success" : "text-destructive",
              )}
            >
              {change > 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
              {Math.abs(change) >= 999 ? "999+" : Math.abs(change).toFixed(0)}%
            </span>
          )}
        </td>
      </tr>
    );
  };

  return (
    <div className="glass-card p-4 sm:p-6 lg:col-span-2">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div>
          <h3 className="text-sm font-semibold text-muted-foreground tracking-normal">
            Category trends — last 6 months ({currency})
          </h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Tick rows to compare them in the chart · tap a cell to see its transactions
          </p>
        </div>
        <ToggleSelect
          options={[{ value: "expense", label: "Expenses" }, { value: "income", label: "Income" }]}
          value={kind}
          onValueChange={(v) => { setKind(v as "expense" | "income"); setCompare([TOTAL_KEY]); setOpen(new Set()); }}
        />
      </div>

      {inWindow.length === 0 ? (
        <p className="text-sm text-muted-foreground text-center py-8">
          No {kind === "expense" ? "expenses" : "income"} in the last 6 months.
        </p>
      ) : (
        <>
          {/* Chart of the ticked rows */}
          <div className="h-56 mb-2">
            {chartRows.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                Tick one or more rows below to draw them here.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={compact} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} width={48} />
                  <Tooltip
                    formatter={(v: number, key: string) => [formatCurrency(v, currency as Currency), label(allRows.get(key) ?? { key, name: key, level: 1, values: [] })]}
                    contentStyle={{
                      background: "hsl(var(--popover))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: 8,
                      fontSize: 12,
                      color: "hsl(var(--popover-foreground))",
                    }}
                  />
                  <Legend
                    formatter={(key: string) => {
                      const r = allRows.get(key);
                      return r ? label(r) : key;
                    }}
                    wrapperStyle={{ fontSize: 11 }}
                  />
                  {chartRows.map((r) => (
                    <Line
                      key={r.key}
                      type="monotone"
                      dataKey={r.key}
                      stroke={LINE_COLORS[compare.indexOf(r.key)]}
                      strokeWidth={r.key === TOTAL_KEY ? 2.5 : 2}
                      dot={{ r: 3 }}
                      activeDot={{ r: 5 }}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>

          {compare.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-3">
              {chartRows.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => toggleCompare(r.key)}
                  className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] hover:border-foreground/30"
                >
                  <span className="h-2 w-2 rounded-full" style={{ background: LINE_COLORS[compare.indexOf(r.key)] }} />
                  {label(r)}
                  <X className="h-3 w-3 text-muted-foreground" />
                </button>
              ))}
              {compare.length >= MAX_COMPARE && (
                <span className="text-[11px] text-muted-foreground self-center">Up to {MAX_COMPARE} at a time</span>
              )}
            </div>
          )}

          <div className="flex justify-end gap-4 mb-1 text-xs">
            <button type="button" onClick={expandAll} className="text-primary hover:underline py-2">Expand all</button>
            <button type="button" onClick={collapseAll} className="text-primary hover:underline py-2">Collapse all</button>
          </div>

          {/* Month-by-month table */}
          <div ref={scroller} className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="text-[11px] text-muted-foreground">
                  <th className="sticky left-0 z-10 bg-card text-left font-medium py-1.5 pr-2">Category</th>
                  {months.map((m, i) => (
                    <th key={m.key} className={cn("text-right font-medium py-1.5 px-1.5 whitespace-nowrap", i === MONTHS - 1 && "text-foreground")}>
                      {m.label}
                    </th>
                  ))}
                  <th className="text-right font-medium py-1.5 px-1.5" title={`Monthly average, ${months[0].label} – ${months[MONTHS - 2].label}`}>
                    Avg
                  </th>
                  <th
                    className="text-right font-medium py-1.5 pl-1.5 whitespace-nowrap"
                    title={`${months[MONTHS - 2].label} compared with the average of ${months[0].label} – ${months[MONTHS - 3].label}`}
                  >
                    {months[MONTHS - 2].label.split(" ")[0]} vs avg
                  </th>
                </tr>
              </thead>
              <tbody>
                {renderRow(total)}
                {mains.map((m) => (
                  <Fragment key={m.key}>
                    {renderRow(m)}
                    {open.has(m.key) && m.children?.map(renderRow)}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-muted-foreground mt-2">
            {months[MONTHS - 1].label.split(" ")[0]} is still running, so it is left out of Avg and of the change column:
            Avg covers {months[0].label} – {months[MONTHS - 2].label}, and "{months[MONTHS - 2].label.split(" ")[0]} vs avg"
            compares {months[MONTHS - 2].label.split(" ")[0]} with the average of the four months before it.
          </p>
        </>
      )}
    </div>
  );
}
