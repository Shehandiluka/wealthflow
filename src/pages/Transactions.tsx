import { toLocalISODate } from "@/lib/utils";
import { useState, useMemo, useEffect } from "react";
import { motion } from "framer-motion";
import { Link, useSearchParams } from "react-router-dom";
import { useSmsImports } from "@/hooks/useSmsImports";
import { ArrowDownLeft, ArrowUpRight, ArrowRightLeft, Plus, Search, Loader2, Download, ChevronDown, Inbox, ShoppingCart, Clock } from "lucide-react";

import { formatCurrency, Currency } from "@/lib/data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTransactions, useDeleteTransaction, Transaction } from "@/hooks/useTransactions";
import { usePendingPayLaterItems } from "@/hooks/usePayLater";
import { useAccounts } from "@/hooks/useAccounts";
import { useToast } from "@/hooks/use-toast";
import { ReceiptScanner } from "@/components/transactions/ReceiptScanner";
import { EditTransactionDialog } from "@/components/transactions/EditTransactionDialog";
import { TransactionDetails } from "@/components/transactions/TransactionDetails";
import { PullToRefreshWrapper } from "@/components/PullToRefreshWrapper";
import { SwipeToDelete } from "@/components/SwipeToDelete";
import { QuickAddBar } from "@/components/transactions/QuickAddBar";
import { QuickAddSheet, type QuickAddPrefill } from "@/components/transactions/QuickAddSheet";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

const typeConfig = {
  income: { icon: ArrowDownLeft, colorClass: "text-success", bgClass: "bg-success/10", label: "Income" },
  expense: { icon: ArrowUpRight, colorClass: "text-destructive", bgClass: "bg-destructive/10", label: "Expense" },
  transfer: { icon: ArrowRightLeft, colorClass: "text-primary", bgClass: "bg-primary/10", label: "Transfer" },
};

const PAGE = 60;

const TransactionsPage = () => {
  const { data: transactions = [], isLoading } = useTransactions();
  const { data: pendingData } = usePendingPayLaterItems();
  const pendingPurchases = pendingData?.items || [];
  const tabRemaining = pendingData?.tabRemaining || new Map<string, number>();
  const { data: accounts = [] } = useAccounts();
  const { toast } = useToast();
  const { data: drafts = [] } = useSmsImports();
  const pendingDrafts = drafts.filter(d => d.status === "pending").length;

  const deleteTransaction = useDeleteTransaction();
  const [filter, setFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [visible, setVisible] = useState(PAGE);
  const [addOpen, setAddOpen] = useState(false);
  const [prefill, setPrefill] = useState<QuickAddPrefill | null>(null);
  const openQuickAdd = (p: QuickAddPrefill | null) => {
    setPrefill(p);
    setAddOpen(true);
  };
  const [showPending, setShowPending] = useState(false);
  const [editTx, setEditTx] = useState<Transaction | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [detailTx, setDetailTx] = useState<Transaction | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  // Smart defaults: most-used account & last-used category
  const smartDefaults = useMemo(() => {
    if (transactions.length === 0) return { accountId: accounts[0]?.id || "", category: "Food" };
    const accountCounts: Record<string, number> = {};
    const categoryCounts: Record<string, number> = {};
    transactions.forEach(tx => {
      accountCounts[tx.account_id] = (accountCounts[tx.account_id] || 0) + 1;
      if (tx.type === "expense") categoryCounts[tx.category] = (categoryCounts[tx.category] || 0) + 1;
    });
    const topAccount = Object.entries(accountCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || accounts[0]?.id || "";
    const topCategory = Object.entries(categoryCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || "Food";
    return { accountId: topAccount, category: topCategory };
  }, [transactions, accounts]);

  // The floating "+" button sends people here with ?add=… to open the form straight away.
  const [searchParams, setSearchParams] = useSearchParams();
  const addParam = searchParams.get("add");
  useEffect(() => {
    if (!addParam || isLoading) return;
    // The iPhone widget (older iOS) passes a ready-made entry to confirm.
    const amt = searchParams.get("amount"), cat = searchParams.get("category"), acc = searchParams.get("account");
    openQuickAdd(amt || cat || acc ? { amount: amt ?? undefined, category: cat ?? undefined, accountId: acc ?? undefined } : null);
    setSearchParams((p) => { ["add", "amount", "category", "account"].forEach((k) => p.delete(k)); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addParam, isLoading]);

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    transactions.forEach(tx => months.add(tx.date.substring(0, 7)));
    return Array.from(months).sort().reverse();
  }, [transactions]);

  const exportCSV = (month?: string) => {
    const txToExport = month
      ? transactions.filter(tx => tx.date.startsWith(month))
      : filtered;
    if (txToExport.length === 0) {
      toast({ title: "No data to export", variant: "destructive" });
      return;
    }
    const header = "Date,Type,Category,Description,Amount,Currency\n";
    const rows = txToExport.map(tx =>
      `${tx.date},${tx.type},${tx.category},"${tx.description.replace(/"/g, '""')}",${tx.type === "expense" ? "-" : ""}${tx.amount},${tx.currency}`
    ).join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `transactions${month ? `-${month}` : ""}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: "CSV downloaded!" });
  };

  const q = search.trim().toLowerCase();
  const filtered = transactions
    .filter((tx) => filter === "all" || tx.type === filter)
    .filter((tx) => !q || (tx.description || "").toLowerCase().includes(q) || (tx.category || "").toLowerCase().includes(q) || String(tx.amount).includes(q));

  // Date-grouped, paged list: long histories stay quick to render and easy to scan.
  const groups = useMemo(() => {
    const today = toLocalISODate(new Date());
    const y = new Date(); y.setDate(y.getDate() - 1);
    const yesterday = toLocalISODate(y);
    const out: { date: string; label: string; items: Transaction[] }[] = [];
    for (const tx of filtered.slice(0, visible)) {
      let g = out[out.length - 1];
      if (!g || g.date !== tx.date) {
        const d = new Date(tx.date + "T00:00:00");
        const label = tx.date === today ? "Today" : tx.date === yesterday ? "Yesterday"
          : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
        g = { date: tx.date, label, items: [] };
        out.push(g);
      }
      g.items.push(tx);
    }
    return out;
  }, [filtered, visible]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <PullToRefreshWrapper className="h-full">
    <div className="p-4 md:p-6 lg:p-8 max-w-4xl mx-auto space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-display font-semibold tracking-tight truncate">Transactions</h1>
          <p className="text-sm text-muted-foreground mt-0.5">{transactions.length} records</p>
        </div>
        <div className="flex gap-1.5 sm:gap-2 items-center shrink-0">
          <Button asChild size="sm" variant="outline" className={`gap-1.5 h-10 px-3 text-xs relative ${pendingDrafts > 0 ? "" : "hidden sm:inline-flex"}`} aria-label="Drafts">
            <Link to="/sms-imports">
              <Inbox className="h-4 w-4" /><span className="hidden sm:inline">Drafts</span>
              {pendingDrafts > 0 && (
                <span className="ml-1 min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-primary-foreground text-[10px] flex items-center justify-center">
                  {pendingDrafts}
                </span>
              )}
            </Link>
          </Button>
          <ReceiptScanner />

          <Select onValueChange={(val) => {
            if (val === "all") exportCSV();
            else exportCSV(val);
          }}>
            <SelectTrigger className="w-auto gap-1 sm:gap-1.5 h-10 px-3 text-xs bg-secondary border-border [&>span:first-of-type]:hidden sm:[&>span:first-of-type]:inline" aria-label="Export">
              <Download className="h-4 w-4" />
              <SelectValue placeholder="Export" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Transactions</SelectItem>
              {availableMonths.map(m => {
                const label = new Date(m + "-01").toLocaleString("default", { month: "long", year: "numeric" });
                return <SelectItem key={m} value={m}>{label}</SelectItem>;
              })}
            </SelectContent>
          </Select>

          <Button size="sm" className="gap-1.5 h-10 px-3.5" onClick={() => openQuickAdd(null)}>
            <Plus className="h-4 w-4" /> Add
          </Button>
          <QuickAddSheet open={addOpen} onOpenChange={setAddOpen} prefill={prefill} />
        </div>
      </div>

      {/* Quick Add Bar — the fastest way in, right under the title */}
      <QuickAddBar
        lastUsedAccountId={smartDefaults.accountId}
        lastUsedCategory={smartDefaults.category}
        onOpenFull={() => {
          openQuickAdd(null);
        }}
      />

      {pendingPurchases.length > 0 && (
        <div className="glass-card overflow-hidden">
          <button
            onClick={() => setShowPending((s) => !s)}
            className="w-full flex items-center justify-between gap-2 p-3.5 text-left"
          >
            <span className="flex items-center gap-2 text-sm font-medium">
              <Clock className="h-4 w-4 text-warning" />
              Pending Pay Later ({pendingPurchases.length})
            </span>
            <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${showPending ? "rotate-180" : ""}`} />
          </button>
          {showPending && (
            <div className="divide-y divide-border border-t border-border">
              {pendingPurchases.map((item) => (
                <Link
                  key={item.id}
                  to="/pay-later"
                  className="flex items-center gap-3 p-3.5 hover:bg-secondary/30 transition-colors border-l-2 border-l-warning"
                >
                  <div className="h-8 w-8 rounded-lg bg-warning/10 flex items-center justify-center shrink-0">
                    <ShoppingCart className="h-4 w-4 text-warning" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{item.description || item.category}</p>
                    <p className="text-xs text-muted-foreground truncate">
                      {item.person_or_store} · {item.category} · {item.purchased_at}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-semibold font-mono text-warning">
                      {formatCurrency(item.amount, item.currency as Currency)}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {formatCurrency(tabRemaining.get(item.pay_later_id) ?? item.amount, item.currency as Currency)} remaining on tab
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search transactions..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setVisible(PAGE); }}
            className="pl-9 bg-secondary border-border"
          />
        </div>
        <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-secondary/60 sm:w-auto">
          {["all", "income", "expense", "transfer"].map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => { setFilter(f); setVisible(PAGE); }}
              className={`capitalize text-xs font-medium h-9 px-3 rounded-md transition-colors ${filter === f ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="glass-card p-8 text-center text-muted-foreground">
          <p>No transactions found. Add your first transaction!</p>
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <section key={g.date} aria-label={g.label}>
              <div className="sticky top-[env(safe-area-inset-top,0px)] z-20 -mx-4 px-4 md:mx-0 md:px-1 py-2 bg-background/95 backdrop-blur flex items-baseline justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{g.label}</h2>
                <span className="text-[11px] text-muted-foreground font-mono">{g.items.length}</span>
              </div>
              <div className="glass-card divide-y divide-border overflow-hidden">
                {g.items.map((tx, i) => {
                  const config = typeConfig[tx.type as keyof typeof typeConfig] || typeConfig.expense;
                  const Icon = config.icon;
                  const isTransfer = tx.type === "transfer";
                  const from = accounts.find(a => a.id === tx.account_id);
                  const to = accounts.find(a => a.id === tx.to_account_id);
                  const rate = tx.exchange_rate || 1;
                  const received = tx.amount * rate - (tx.transfer_charge || 0);
                  const [mainCat, subCat] = (tx.category || "").split(" > ");
                  const title = isTransfer
                    ? `${from?.name || "Account"} → ${to?.name || "Account"}`
                    : tx.description || subCat || mainCat || "Transaction";
                  const subtitle = isTransfer
                    ? (tx.description && tx.description !== "Transfer" ? tx.description : "Transfer")
                    : [tx.description ? tx.category : subCat ? mainCat : null, from?.name].filter(Boolean).join(" · ");
                  return (
                    <SwipeToDelete
                      key={tx.id}
                      itemLabel="Transaction deleted"
                      onDelete={() => deleteTransaction.mutate(tx)}
                    >
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: Math.min(i, 8) * 0.03 }}
                        className="flex items-center gap-3 px-4 py-3.5 min-h-[64px] hover:bg-secondary/30 active:bg-secondary/50 transition-colors cursor-pointer"
                        onClick={() => { setDetailTx(tx); setDetailOpen(true); }}
                      >
                        <div className={`h-10 w-10 rounded-xl ${config.bgClass} flex items-center justify-center shrink-0`}>
                          <Icon className={`h-4 w-4 ${config.colorClass}`} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-[15px] font-medium truncate">{title}</p>
                          <p className="text-xs text-muted-foreground truncate">{subtitle}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className={`text-sm font-semibold font-mono ${tx.type === "income" ? "text-success" : tx.type === "expense" ? "text-destructive" : "text-foreground"}`}>
                            {tx.type === "income" ? "+" : tx.type === "expense" ? "-" : ""}
                            {formatCurrency(tx.amount, (from?.currency || tx.currency) as Currency)}
                          </p>
                          {isTransfer && (
                            <p className="text-[11px] text-muted-foreground font-mono">
                              → {formatCurrency(received, (to?.currency || tx.currency) as Currency)}
                              {tx.transfer_charge ? ` · fee ${tx.transfer_charge}` : ""}
                            </p>
                          )}
                        </div>
                      </motion.div>
                    </SwipeToDelete>
                  );
                })}
              </div>
            </section>
          ))}
          {filtered.length > visible && (
            <Button variant="outline" className="w-full h-11" onClick={() => setVisible((v) => v + PAGE)}>
              Show more ({filtered.length - visible} left)
            </Button>
          )}
        </div>
      )}
    </div>

    <TransactionDetails
      transaction={detailTx}
      open={detailOpen}
      onOpenChange={setDetailOpen}
      onEdit={(tx) => { setDetailOpen(false); setEditTx(tx); setEditOpen(true); }}
      onDelete={(tx) => {
        setDetailOpen(false);
        deleteTransaction.mutate(tx);
        toast({ title: "Transaction deleted" });
      }}
    />
    <EditTransactionDialog transaction={editTx} open={editOpen} onOpenChange={setEditOpen} />
    </PullToRefreshWrapper>
  );
};

export default TransactionsPage;
