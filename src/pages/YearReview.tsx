import { useMemo, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { useTransactions } from "@/hooks/useTransactions";
import { useAccounts } from "@/hooks/useAccounts";
import { useDebts } from "@/hooks/useDebts";
import { useInvestments } from "@/hooks/useInvestments";
import { useAssets } from "@/hooks/useAssets";
import { useConvertToBase } from "@/hooks/useExchangeRates";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { yearReview } from "@/lib/yearReview";
import { netWorthHistory } from "@/lib/networth";
import { formatCurrency, Currency } from "@/lib/data";
import { toLocalISODate } from "@/lib/utils";
import { cn } from "@/lib/utils";

const monthName = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long" });
const perCur = (o: Record<string, number>) =>
  Object.entries(o).sort((a, b) => b[1] - a[1]).map(([c, v]) => formatCurrency(v, c as Currency)).join(" + ") || "—";

function Card({ children, tone = "from-primary/25 to-primary/5" }: { children: React.ReactNode; tone?: string }) {
  return (
    <section className={cn("snap-center shrink-0 w-[86%] sm:w-[420px] rounded-3xl border border-border bg-gradient-to-br p-6 flex flex-col justify-between min-h-[420px]", tone)}>
      {children}
    </section>
  );
}

/** A year of your money in a few swipeable cards. */
export default function YearReviewPage() {
  const params = useParams();
  const navigate = useNavigate();
  const now = new Date();
  // In January, the default is the year that just ended.
  const defaultYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
  const year = Number(params.year) || defaultYear;
  const { user } = useAuth();
  const { data: txs = [] } = useTransactions();
  const { data: accounts = [] } = useAccounts();
  const { data: debts = [] } = useDebts();
  const { data: investments = [] } = useInvestments();
  const { data: assets = [] } = useAssets();
  const convert = useConvertToBase();
  const toBase = (a: number, c: string) => convert(a, c as Currency);
  const scroller = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);

  const { data: extra } = useQuery({
    queryKey: ["networth-contributions", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const [inv, goal] = await Promise.all([
        supabase.from("investment_contributions").select("investment_id, value_change, date"),
        supabase.from("savings_goal_contributions").select("account_id, amount, date"),
      ]);
      return { inv: inv.data ?? [], goal: goal.data ?? [] };
    },
  });

  const currencyOf = useMemo(() => {
    const m = new Map(accounts.map((a) => [a.id, a.currency]));
    return (id: string) => m.get(id);
  }, [accounts]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const r = useMemo(() => yearReview(year, txs, currencyOf, toBase), [year, txs, currencyOf, convert]);

  const nw = useMemo(() => {
    if (!extra) return null;
    const end = year === now.getFullYear() ? toLocalISODate(now) : `${year}-12-31`;
    const pts = netWorthHistory([`${year - 1}-12-31`, end], {
      accounts, txs, debts, investments, assets, invContributions: extra.inv, goalContributions: extra.goal,
    }, toBase);
    return { start: pts[0].net, end: pts[1].net };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extra, accounts, txs, debts, investments, assets, year, convert]);

  const years = useMemo(() => [...new Set(txs.map((t) => Number(t.date.slice(0, 4))))].sort(), [txs]);

  const cards: React.ReactNode[] = [];
  cards.push(
    <Card key="intro">
      <div>
        <Sparkles className="h-8 w-8 text-primary" />
        <p className="mt-6 text-sm text-muted-foreground">Your money in</p>
        <p className="text-6xl font-display font-bold tracking-tight">{year}</p>
      </div>
      <div className="space-y-1">
        <p className="text-lg"><b>{r.count.toLocaleString()}</b> entries on <b>{r.daysTracked}</b> days.</p>
        <p className="text-sm text-muted-foreground">Swipe to see where it all went →</p>
      </div>
    </Card>,
  );
  cards.push(
    <Card key="flow" tone="from-emerald-500/25 to-emerald-500/5">
      <p className="text-sm text-muted-foreground">You earned</p>
      <p className="text-2xl font-bold font-mono">{perCur(r.earned)}</p>
      <p className="text-sm text-muted-foreground mt-4">and spent</p>
      <p className="text-2xl font-bold font-mono text-rose-400">{perCur(r.spent)}</p>
      {r.savingsRate !== null && (
        <div className="mt-6">
          <p className="text-sm text-muted-foreground">You kept</p>
          <p className={cn("text-5xl font-display font-bold", r.savingsRate >= 0 ? "text-emerald-400" : "text-rose-400")}>
            {Math.round(r.savingsRate * 100)}%
          </p>
          <p className="text-xs text-muted-foreground">of what you earned (in Rs. at today's rates)</p>
        </div>
      )}
    </Card>,
  );
  if (r.topCategories.length) {
    cards.push(
      <Card key="cats" tone="from-amber-500/25 to-amber-500/5">
        <p className="text-sm text-muted-foreground">Where most of it went</p>
        <div className="space-y-3 mt-4 flex-1">
          {r.topCategories.map((c, i) => (
            <div key={c.name}>
              <div className="flex justify-between text-sm"><span><b>{i + 1}.</b> {c.name}</span><span className="font-mono">{Math.round(c.share * 100)}%</span></div>
              <div className="h-2 rounded-full bg-background/40 mt-1 overflow-hidden"><div className="h-full bg-amber-400" style={{ width: `${c.share * 100}%` }} /></div>
              <p className="text-[11px] text-muted-foreground font-mono mt-0.5">{formatCurrency(c.amountBase)}</p>
            </div>
          ))}
        </div>
      </Card>,
    );
  }
  if (r.priciestMonth || r.biggest) {
    cards.push(
      <Card key="moments" tone="from-rose-500/25 to-rose-500/5">
        {r.priciestMonth && (
          <div>
            <p className="text-sm text-muted-foreground">Biggest spending month</p>
            <p className="text-3xl font-display font-bold">{monthName(r.priciestMonth.month)}</p>
            <p className="text-sm font-mono">{formatCurrency(r.priciestMonth.amountBase)}</p>
            {r.quietestMonth && <p className="text-xs text-muted-foreground mt-1">Quietest: {monthName(r.quietestMonth.month)} ({formatCurrency(r.quietestMonth.amountBase)})</p>}
          </div>
        )}
        {r.biggest && (
          <div>
            <p className="text-sm text-muted-foreground">Biggest single expense</p>
            <p className="text-2xl font-bold font-mono">{formatCurrency(r.biggest.amount, r.biggest.currency as Currency)}</p>
            <p className="text-sm">{r.biggest.description} · {new Date(r.biggest.date + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</p>
          </div>
        )}
        {r.favourite && (
          <div>
            <p className="text-sm text-muted-foreground">Most often</p>
            <p className="text-xl font-semibold">{r.favourite.name}</p>
            <p className="text-xs text-muted-foreground">{r.favourite.times} times</p>
          </div>
        )}
      </Card>,
    );
  }
  if (r.sentHome.count > 0) {
    cards.push(
      <Card key="home" tone="from-sky-500/25 to-sky-500/5">
        <p className="text-sm text-muted-foreground">Sent home</p>
        <p className="text-4xl font-display font-bold">{r.sentHome.count} times</p>
        <div>
          <p className="text-sm text-muted-foreground">You sent</p>
          <p className="text-xl font-bold font-mono">{perCur(r.sentHome.sent)}</p>
          <p className="text-sm text-muted-foreground mt-2">and it arrived as</p>
          <p className="text-xl font-bold font-mono text-sky-300">{perCur(r.sentHome.received)}</p>
        </div>
      </Card>,
    );
  }
  if (nw) {
    const diff = nw.end - nw.start;
    cards.push(
      <Card key="nw" tone="from-violet-500/25 to-violet-500/5">
        <p className="text-sm text-muted-foreground">Net worth</p>
        <div className="space-y-2">
          <p className="text-sm">Start of {year}: <span className="font-mono">{formatCurrency(nw.start)}</span></p>
          <p className="text-sm">{year === now.getFullYear() ? "Now" : `End of ${year}`}: <span className="font-mono">{formatCurrency(nw.end)}</span></p>
        </div>
        <div>
          <p className={cn("text-4xl font-display font-bold", diff >= 0 ? "text-emerald-400" : "text-rose-400")}>
            {diff >= 0 ? "+" : "−"}{formatCurrency(Math.abs(diff))}
          </p>
          <p className="text-xs text-muted-foreground">Wallets, investments and property, less debts — in Rs. at today's rates.</p>
        </div>
      </Card>,
    );
  }

  const go = (i: number) => {
    const el = scroller.current?.children[i] as HTMLElement | undefined;
    el?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  };

  return (
    <div className="py-4 md:py-6 space-y-4 max-w-3xl mx-auto">
      <div className="px-4 flex items-center justify-between gap-2">
        <h1 className="text-2xl font-display font-semibold tracking-tight">Year in review</h1>
        <div className="flex items-center gap-1">
          {years.map((y) => (
            <button key={y} onClick={() => navigate(`/review/${y}`)}
              className={cn("h-9 px-3 rounded-full text-xs font-medium", y === year ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground")}>
              {y}
            </button>
          ))}
        </div>
      </div>

      {r.count === 0 ? (
        <p className="px-4 text-sm text-muted-foreground">Nothing recorded in {year}.</p>
      ) : (
        <>
          <div
            ref={scroller}
            onScroll={(e) => {
              const el = e.currentTarget;
              const w = (el.children[0] as HTMLElement | undefined)?.offsetWidth ?? 1;
              setPage(Math.round(el.scrollLeft / (w + 12)));
            }}
            className="flex gap-3 overflow-x-auto snap-x snap-mandatory no-scrollbar px-[7%] sm:px-4 pb-2"
          >
            {cards}
          </div>
          <div className="flex items-center justify-center gap-3">
            <button aria-label="Previous" className="h-9 w-9 rounded-full bg-secondary flex items-center justify-center disabled:opacity-30" disabled={page === 0} onClick={() => go(page - 1)}>
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="flex gap-1.5">
              {cards.map((_, i) => (
                <span key={i} className={cn("h-1.5 rounded-full transition-all", i === page ? "w-5 bg-primary" : "w-1.5 bg-muted-foreground/40")} />
              ))}
            </div>
            <button aria-label="Next" className="h-9 w-9 rounded-full bg-secondary flex items-center justify-center disabled:opacity-30" disabled={page >= cards.length - 1} onClick={() => go(page + 1)}>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
