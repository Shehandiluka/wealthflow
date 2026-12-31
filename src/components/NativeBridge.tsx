import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { useAccounts } from "@/hooks/useAccounts";
import { useTransactions } from "@/hooks/useTransactions";
import { useRecurringTransactions } from "@/hooks/useRecurring";
import { buildWidgetSnapshot, hasQuickAddKey, pushWidgetSnapshot, setQuickAddKey, WIDGET_PREF_EVENT, type WidgetPreset } from "@/lib/widget";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

const QUICK_ADD_LABEL = "iPhone — Siri & widget";

async function sha256Hex(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Make the key Siri and the widget buttons use (once per install). */
async function ensureQuickAddKey(userId: string) {
  if (await hasQuickAddKey()) return;
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const key = "sk_qa_" + Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
  // An older install's key is no longer on this phone — remove it.
  await supabase.from("sms_api_keys").delete().eq("user_id", userId).eq("label", QUICK_ADD_LABEL);
  const { error } = await supabase.from("sms_api_keys").insert({
    user_id: userId,
    key_hash: await sha256Hex(key),
    key_prefix: key.slice(0, 14),
    label: QUICK_ADD_LABEL,
  });
  if (!error) await setQuickAddKey(import.meta.env.VITE_SUPABASE_URL, key);
}

/** Where each widget / home-screen link opens inside the app. */
const ROUTES: Record<string, string> = {
  add: "/transactions?add=1",
  home: "/",
  bills: "/recurring",
  wallets: "/accounts",
  review: "/?review=1", // the bank-SMS Shortcut: "What was this?"
};

/**
 * iPhone-only glue: keeps the home-screen widget's numbers fresh and opens the
 * right screen when the widget (wealthflow://add etc.) is tapped.
 */
export function NativeBridge() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const presets = useRef<WidgetPreset[]>([]);
  // Re-send the snapshot when the "hide amounts" choice changes.
  const [prefTick, setPrefTick] = useState(0);
  useEffect(() => {
    const on = () => setPrefTick((n) => n + 1);
    window.addEventListener(WIDGET_PREF_EVENT, on);
    return () => window.removeEventListener(WIDGET_PREF_EVENT, on);
  }, []);
  const { data: accounts } = useAccounts();
  const { data: txs } = useTransactions();
  const { data: bills } = useRecurringTransactions();

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const handle = CapApp.addListener("appUrlOpen", ({ url }) => {
      try {
        const u = new URL(url);
        const key = (u.host || u.pathname.replace(/^\/+/, "")).toLowerCase();
        const preset = presets.current[Number(u.searchParams.get("preset"))];
        if (key === "add" && preset) {
          const q = new URLSearchParams({ add: "1", amount: String(preset.amount), category: preset.category });
          if (preset.accountId) q.set("account", preset.accountId);
          navigate(`/transactions?${q}`);
          return;
        }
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
    if (!Capacitor.isNativePlatform() || !user) return;
    void ensureQuickAddKey(user.id).catch(() => undefined);
  }, [user]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !accounts || !txs) return;
    const snap = buildWidgetSnapshot(
        new Date(),
        accounts.map((a) => ({ id: a.id, name: a.name, balance: Number(a.balance), currency: a.currency })),
        txs,
        bills ?? [],
    );
    presets.current = snap.presets;
    void pushWidgetSnapshot(snap);
  }, [accounts, txs, bills, prefTick]);

  return null;
}
