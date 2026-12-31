import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useSmsImports } from "@/hooks/useSmsImports";
import { pendingDrafts } from "@/lib/draftReview";
import { DraftReviewSheet } from "@/components/sms/DraftReviewSheet";

const seenKey = (uid: string) => `wf-review-seen-${uid}`;

/**
 * Asks "What was this?" as soon as the app opens after a new bank message
 * arrived (from the iPhone Shortcut), or when opened with ?review=1
 * (the Shortcut's "open WealthFlow" step). Each message is asked about once
 * by itself; the rest wait in Drafts and the dashboard reminder.
 */
export function DraftReviewPrompt() {
  const { user } = useAuth();
  const { data: drafts = [] } = useSmsImports();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const pending = pendingDrafts(drafts);
  const newest = pending.length ? pending[pending.length - 1].received_at : "";

  // Opened from the Shortcut / a link.
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (p.get("review") !== "1") return;
    p.delete("review");
    navigate({ pathname: location.pathname, search: p.toString() }, { replace: true });
    if (pending.length) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, pending.length]);

  // New messages since we last asked.
  useEffect(() => {
    if (!user || !newest || open || location.pathname.startsWith("/sms")) return;
    let seen = "";
    try {
      seen = localStorage.getItem(seenKey(user.id)) ?? "";
    } catch {
      /* ignore */
    }
    if (newest > seen) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, newest]);

  const onOpenChange = (o: boolean) => {
    setOpen(o);
    if (!o && user && newest) {
      try {
        localStorage.setItem(seenKey(user.id), newest);
      } catch {
        /* ignore */
      }
    }
  };

  return <DraftReviewSheet open={open} onOpenChange={onOpenChange} />;
}
