import { Link } from "react-router-dom";
import { Inbox, ChevronRight } from "lucide-react";
import { useFamily, useRequests } from "@/hooks/useFamily";
import { formatCurrency, Currency } from "@/lib/data";

/** "Wasana asked for Rs.5,000" — shown on the dashboard while requests are waiting. */
export function FamilyRequestsBanner() {
  const { data: requests } = useRequests();
  const { data: family } = useFamily();
  const pending = (requests?.incoming ?? []).filter((r) => r.status === "pending");
  if (!pending.length) return null;
  const first = pending[0];
  const name = family?.members.find((m) => m.id === first.member_id)?.display_name ?? "Family";
  return (
    <Link to="/requests" className="glass-card p-4 flex items-center gap-3 border-primary/40 hover:bg-secondary/30 transition-colors">
      <span className="h-10 w-10 rounded-xl bg-primary/15 grid place-items-center shrink-0"><Inbox className="h-5 w-5 text-primary" /></span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium truncate">
          {name} asked for {formatCurrency(Number(first.amount), first.currency as Currency)} — {first.description}
        </span>
        <span className="block text-xs text-muted-foreground">
          {pending.length > 1 ? `${pending.length} requests waiting · ` : ""}Tap to approve or decline
        </span>
      </span>
      <ChevronRight className="h-4 w-4 text-muted-foreground" />
    </Link>
  );
}
