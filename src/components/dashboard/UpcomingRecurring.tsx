import { CalendarClock, ArrowUpRight, ArrowDownLeft, ArrowLeftRight } from "lucide-react";
import { useRecurringTransactions, useMarkBillPaid } from "@/hooks/useRecurring";
import { useToast } from "@/hooks/use-toast";
import { errorMessage } from "@/lib/utils";
import { formatCurrency, Currency } from "@/lib/data";
import { Link } from "react-router-dom";
import { format, differenceInDays, parseISO } from "date-fns";

export function UpcomingRecurring() {
  const { data: recurring, isLoading } = useRecurringTransactions();
  const markPaid = useMarkBillPaid();
  const { toast } = useToast();

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const upcoming = (recurring || [])
    .filter((r) => {
      if (!r.is_active) return false;
      const due = parseISO(r.next_due);
      const diff = differenceInDays(due, today);
      return diff <= 7; // overdue ones stay visible until they are processed
    })
    .sort((a, b) => parseISO(a.next_due).getTime() - parseISO(b.next_due).getTime());

  if (isLoading) {
    return (
      <div className="glass-card p-5 space-y-3">
        <div className="flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold text-muted-foreground tracking-normal">
            Upcoming
          </h2>
        </div>
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-12 rounded-lg bg-secondary/40 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const typeIcon = (type: string) => {
    if (type === "income") return <ArrowDownLeft className="h-3.5 w-3.5 text-success" />;
    if (type === "transfer") return <ArrowLeftRight className="h-3.5 w-3.5 text-primary" />;
    return <ArrowUpRight className="h-3.5 w-3.5 text-destructive" />;
  };

  const dueLabel = (dateStr: string) => {
    const diff = differenceInDays(parseISO(dateStr), today);
    if (diff < 0) return `Overdue · was due ${format(parseISO(dateStr), "MMM d")}`;
    if (diff === 0) return "Today";
    if (diff === 1) return "Tomorrow";
    return format(parseISO(dateStr), "EEE, MMM d");
  };

  return (
    <div className="glass-card p-5 space-y-3">
      <div className="flex items-center gap-2">
        <CalendarClock className="h-4 w-4 text-primary" />
        <h2 className="text-sm font-semibold text-muted-foreground tracking-normal">
          Upcoming & overdue
        </h2>
      </div>

      {upcoming.length === 0 ? (
        <p className="text-sm text-muted-foreground py-2">
          No upcoming transactions this week 🎉
        </p>
      ) : (
        <div className="space-y-2">
          {upcoming.map((r) => (
            <Link
              key={r.id}
              to="/recurring"
              className="flex items-center justify-between gap-3 p-3 rounded-lg bg-secondary/30 hover:bg-secondary/50 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="shrink-0">{typeIcon(r.type)}</div>
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">
                    {r.description || r.category}
                  </p>
                  <p className={`text-xs ${differenceInDays(parseISO(r.next_due), today) < 0 ? "text-destructive" : "text-muted-foreground"}`}>
                    {dueLabel(r.next_due)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <p className={`text-sm font-semibold font-mono ${
                  r.type === "income" ? "text-success" : "text-foreground"
                }`}>
                  {r.type === "income" ? "+" : "-"}
                  {formatCurrency(r.amount, r.currency as Currency)}
                </p>
                {r.remind_only && differenceInDays(parseISO(r.next_due), today) <= 0 && (
                  <button
                    type="button"
                    disabled={markPaid.isPending}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      markPaid.mutate({ item: r }, {
                        onSuccess: () => toast({ title: "Marked paid", description: `${r.description} added to your transactions.` }),
                        onError: (err) => toast({ title: "Error", description: errorMessage(err), variant: "destructive" }),
                      });
                    }}
                    className="h-9 px-3 rounded-md bg-primary text-primary-foreground text-xs font-medium active:scale-95"
                  >
                    Paid
                  </button>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
