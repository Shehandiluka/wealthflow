import { Link } from "react-router-dom";
import { Sparkles, ChevronRight } from "lucide-react";

/** From mid-December to the end of January: a way into the year's review. */
export function YearReviewBanner() {
  const now = new Date();
  const m = now.getMonth();
  if (!((m === 11 && now.getDate() >= 15) || m === 0)) return null;
  const year = m === 0 ? now.getFullYear() - 1 : now.getFullYear();
  return (
    <Link to={`/review/${year}`} className="glass-card p-4 flex items-center gap-3 hover:bg-secondary/40 transition-colors">
      <span className="h-10 w-10 rounded-xl bg-primary/15 flex items-center justify-center shrink-0"><Sparkles className="h-5 w-5 text-primary" /></span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold">Your {year} in review</span>
        <span className="block text-xs text-muted-foreground">What you earned, spent, kept and sent home</span>
      </span>
      <ChevronRight className="h-4 w-4 text-muted-foreground" />
    </Link>
  );
}
