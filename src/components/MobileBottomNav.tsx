import { useState } from "react";
import { useLocation } from "react-router-dom";
import { NavLink } from "@/components/NavLink";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import {
  LayoutDashboard,
  Wallet,
  ArrowRightLeft,
  BarChart3,
  MoreHorizontal,
  TrendingUp,
  Receipt,
  Target,
  RefreshCw,
  Plane,
  HandCoins,
  Users,
  Tag,
  MessageSquare,
  Settings,
  LogOut,
  Sun,
  Moon,
  X,
  PiggyBank,
  CalendarCheck,
  Hammer,
  Building2,
  FolderLock,
  Sparkles,
  Send,
  Inbox,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

const mainItems = [
  { title: "Home", url: "/", icon: LayoutDashboard },
  { title: "Accounts", url: "/accounts", icon: Wallet },
  { title: "Txns", url: "/transactions", icon: ArrowRightLeft },
  { title: "Analytics", url: "/analytics", icon: BarChart3 },
];

// Same routes as before, grouped under headings instead of one flat list —
// nothing removed, nothing reordered across groups.
const moreGroups = [
  {
    label: "Money",
    items: [
      { title: "Budgets", url: "/budgets", icon: Target },
      { title: "Payday plan", url: "/payday", icon: CalendarCheck },
      { title: "Projects", url: "/projects", icon: Hammer },
      { title: "Money sent home", url: "/remittances", icon: Send },
      { title: "Year in review", url: "/review", icon: Sparkles },
      { title: "Family requests", url: "/requests", icon: Inbox },
    ],
  },
  {
    label: "Growth & Goals",
    items: [
      { title: "Investments", url: "/investments", icon: TrendingUp },
      { title: "Property & assets", url: "/assets", icon: Building2 },
      { title: "Savings Goals", url: "/savings-goals", icon: PiggyBank },
      { title: "Documents", url: "/documents", icon: FolderLock },
      { title: "Recurring", url: "/recurring", icon: RefreshCw },
      { title: "Trips", url: "/trips", icon: Plane },
    ],
  },
  {
    label: "Credit & Lending",
    items: [
      { title: "Debts & EMI", url: "/debts", icon: Receipt },
      { title: "Pay Later", url: "/pay-later", icon: HandCoins },
      { title: "Lend & Borrow", url: "/lending", icon: Users },
    ],
  },
  {
    label: "Setup",
    items: [
      { title: "Categories", url: "/categories", icon: Tag },
      { title: "SMS Imports", url: "/sms-imports", icon: MessageSquare },
      { title: "Settings", url: "/settings", icon: Settings },
    ],
  },
];

export function MobileBottomNav() {
  const [moreOpen, setMoreOpen] = useState(false);
  const { signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { pathname } = useLocation();
  // Highlight "More" when the current page lives inside it.
  const inMore = moreGroups.some((g) => g.items.some((i) => pathname.startsWith(i.url)));

  return (
    <>
      {/* More menu overlay */}
      <AnimatePresence>
        {moreOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="md:hidden fixed inset-0 z-40 bg-black/50 backdrop-blur-sm"
              onClick={() => setMoreOpen(false)}
            />
            <motion.div
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-card border-t border-border rounded-t-2xl px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] max-h-[85dvh] overflow-y-auto overscroll-contain"
            >
              <div className="mx-auto mb-2 h-1.5 w-12 rounded-full bg-muted-foreground/30" />
              <div className="flex items-center justify-between mb-2 px-1">
                <span className="text-base font-semibold">More</span>
                <button onClick={() => setMoreOpen(false)} aria-label="Close more menu" className="h-10 w-10 -mr-2 grid place-items-center rounded-full hover:bg-secondary">
                  <X className="h-5 w-5 text-muted-foreground" />
                </button>
              </div>

              <div className="space-y-4">
                {moreGroups.map((group) => (
                  <div key={group.label}>
                    <p className="px-3 mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                      {group.label}
                    </p>
                    {/* Icon grid: every page is one tap away without scrolling a long list. */}
                    <div className="grid grid-cols-3 gap-2">
                      {group.items.map((item) => (
                        <NavLink
                          key={item.url}
                          to={item.url}
                          end={false}
                          className="flex flex-col items-center justify-center gap-1.5 h-[76px] px-1 rounded-xl bg-secondary/40 text-xs text-foreground text-center leading-tight active:scale-[0.97] transition"
                          activeClassName="bg-primary/15 text-primary font-medium ring-1 ring-primary/40"
                          onClick={() => setMoreOpen(false)}
                        >
                          <item.icon className="h-5 w-5" />
                          <span>{item.title}</span>
                        </NavLink>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2 mt-4 pt-4 border-t border-border">
                <button
                  onClick={toggleTheme}
                  className="flex items-center justify-center gap-2 h-12 rounded-xl bg-secondary/40 text-sm text-foreground active:scale-[0.98] transition"
                >
                  {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                  <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
                </button>
                <button
                  onClick={signOut}
                  className="flex items-center justify-center gap-2 h-12 rounded-xl bg-secondary/40 text-sm text-destructive active:scale-[0.98] transition"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Sign out</span>
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Bottom tab bar */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-card/90 backdrop-blur-xl border-t border-border safe-area-bottom">
        <div className="flex items-stretch py-1.5">
          {mainItems.map((item) => (
            <NavLink
              key={item.url}
              to={item.url}
              end={item.url === "/"}
              className="flex-1 flex flex-col items-center gap-0.5 py-1.5 text-muted-foreground transition-colors active:scale-95"
              activeClassName="text-primary"
            >
              <item.icon className="h-5 w-5" />
              <span className="text-[10px] font-medium">{item.title}</span>
            </NavLink>
          ))}
          <button
            onClick={() => setMoreOpen(true)}
            aria-label="More pages"
            className={`flex-1 flex flex-col items-center gap-0.5 py-1.5 transition-colors active:scale-95 ${inMore ? "text-primary" : "text-muted-foreground"}`}
          >
            <MoreHorizontal className="h-5 w-5" />
            <span className="text-[10px] font-medium">More</span>
          </button>
        </div>
      </nav>
    </>
  );
}
