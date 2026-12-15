import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Plus, PenLine, ArrowLeftRight } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { QuickNoteComposer } from "@/components/dashboard/QuickNoteComposer";

/**
 * Floating "+" button on every page. Tapping it offers the two quick ways in:
 * the full Add Transaction form, or a one-line quick note saved as a draft.
 */
export function QuickNoteFab() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);

  if (!user) return null;

  const actions = [
    {
      label: "Add transaction",
      icon: ArrowLeftRight,
      onClick: () => navigate(`/transactions?add=${Date.now()}`),
    },
    { label: "Quick note", icon: PenLine, onClick: () => setNoteOpen(true) },
  ];

  return (
    <>
      <AnimatePresence>
        {menuOpen && (
          <>
            <motion.div
              key="fab-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]"
              onClick={() => setMenuOpen(false)}
            />
            <div className="fixed right-4 z-50 flex flex-col items-end gap-3 bottom-[calc(10rem+env(safe-area-inset-bottom,0px))] md:bottom-24">
              {actions.map((a, i) => (
                <motion.button
                  key={a.label}
                  type="button"
                  initial={{ opacity: 0, y: 12, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 12, scale: 0.95 }}
                  transition={{ delay: (actions.length - 1 - i) * 0.04, duration: 0.15 }}
                  onClick={() => { setMenuOpen(false); a.onClick(); }}
                  className="flex items-center gap-3 h-12 pl-4 pr-5 rounded-full bg-card border border-border shadow-lg text-sm font-medium active:scale-95 transition-transform"
                >
                  <span className="grid place-items-center h-8 w-8 rounded-full bg-primary/15 text-primary">
                    <a.icon className="h-4 w-4" />
                  </span>
                  {a.label}
                </motion.button>
              ))}
            </div>
          </>
        )}
      </AnimatePresence>

      <button
        type="button"
        onClick={() => setMenuOpen((o) => !o)}
        aria-label={menuOpen ? "Close quick actions" : "Quick actions: add transaction or quick note"}
        aria-expanded={menuOpen}
        data-print-hide
        className="fixed right-4 z-50 h-14 w-14 rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/30 flex items-center justify-center active:scale-95 transition-transform bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] md:bottom-6"
      >
        <Plus className={`h-7 w-7 transition-transform duration-200 ${menuOpen ? "rotate-45" : ""}`} />
      </button>

      <Dialog open={noteOpen} onOpenChange={setNoteOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Jot a quick note</DialogTitle>
            <DialogDescription>
              Type something like "LKR 500 Milk" — we'll save it as a draft.
            </DialogDescription>
          </DialogHeader>
          <QuickNoteComposer onClose={() => setNoteOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}
