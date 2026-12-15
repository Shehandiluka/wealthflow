import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { useAccounts } from "@/hooks/useAccounts";
import { useTransactions } from "@/hooks/useTransactions";
import { useRecurringTransactions } from "@/hooks/useRecurring";
import { buildWidgetSnapshot, pushWidgetSnapshot } from "@/lib/widget";

/** Where each widget / home-screen link opens inside the app. */
const ROUTES: Record<string, string> = {
  add: "/transactions?add=1",
  home: "/",
  bills: "/recurring",
  wallets: "/accounts",
};

/**
 * iPhone-only glue: keeps the home-screen widget's numbers fresh and opens the
 * right screen when the widget (wealthflow://add etc.) is tapped.
 */
export function NativeBridge() {
  const navigate = useNavigate();
  const { data: accounts } = useAccounts();
  const { data: txs } = useTransactions();
  const { data: bills } = useRecurringTransactions();

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const handle = CapApp.addListener("appUrlOpen", ({ url }) => {
      try {
        const u = new URL(url);
        const key = (u.host || u.pathname.replace(/^\/+/, "")).toLowerCase();
        navigate(ROUTES[key] ?? "/");
      } catch {
        /* not a URL we understand */
      }
    });
    return () => {
      void handle.then((h) => h.remove());
    };
  }, [navigate]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !accounts || !txs) return;
    void pushWidgetSnapshot(
      buildWidgetSnapshot(
        new Date(),
        accounts.map((a) => ({ id: a.id, name: a.name, balance: Number(a.balance), currency: a.currency })),
        txs,
        bills ?? [],
      ),
    );
  }, [accounts, txs, bills]);

  return null;
}
