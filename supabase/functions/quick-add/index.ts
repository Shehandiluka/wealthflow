// WealthFlow quick add — used by Siri ("Hey Siri, add expense in WealthFlow")
// and the iPhone widget's one-tap buttons.
//
// Auth: an API key from the user's "iPhone quick add" key (same sms_api_keys
// table the SMS shortcut uses; only its SHA-256 hash is stored).
//
// POST { text: "50 shekel food" }                       → parses amount, currency, category
// POST { amount, category, account_id?, description? } → exact entry (widget buttons)
// Saves a real transaction (not a draft) and updates the wallet balance.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-api-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface Account { id: string; name: string; currency: string }
interface Category { id: string; name: string; parent_id: string | null; kind: string }
interface Recent { account_id: string; category: string; description: string | null }

const norm = (s: string) => s.toLowerCase().normalize("NFKC").trim();

const CURRENCY_WORDS: [RegExp, string][] = [
  [/(₪|\b(shekels?|shekel|ils|nis|sheqel)\b|ශෙකල්)/i, "ILS"],
  [/(රු\.?|\b(rupees?|rs\.?|lkr)\b|රුපියල්)/i, "LKR"],
  [/(\$|\b(dollars?|usd)\b)/i, "USD"],
];
const INCOME_HINT = /\b(salary|income|received|refund|bonus|advance|cashback|got)\b|පඩිය|ලැබුණා/i;
const FILLER = /\b(for|on|at|spent|spend|paid|pay|add|expense|in|the|a|an|of|to|wealthflow|and)\b/gi;

export function parseSpoken(text: string) {
  const m = text.match(/(\d[\d,]*(?:\.\d{1,2})?)/);
  if (!m) return null;
  const amount = Number(m[1].replace(/,/g, ""));
  if (!isFinite(amount) || amount <= 0) return null;
  let currency: string | null = null;
  for (const [re, c] of CURRENCY_WORDS) if (re.test(text)) { currency = c; break; }
  let note = text.replace(m[0], " ");
  for (const [re] of CURRENCY_WORDS) note = note.replace(new RegExp(re.source, "gi"), " ");
  note = note.replace(FILLER, " ").replace(/\s+/g, " ").trim();
  return { amount, currency, note, type: INCOME_HINT.test(text) ? "income" : "expense" as "income" | "expense" };
}

export function guessCategory(note: string, cats: Category[], kind: string, recent: Recent[]): string | undefined {
  const text = norm(note);
  if (!text) return undefined;
  const words = text.split(/[\s,.;:!?()/-]+/).filter((w) => w.length >= 3);
  const mine = cats.filter((c) => c.kind === kind || c.kind === "both");
  const fullName = (c: Category) => {
    if (!c.parent_id) return c.name;
    const p = cats.find((x) => x.id === c.parent_id);
    return p ? `${p.name} > ${c.name}` : undefined;
  };
  const named = (c: Category) => {
    const n = norm(c.name);
    return n.length >= 3 && (text.includes(n) || words.some((w) => n.startsWith(w) || w.startsWith(n)));
  };
  const sub = mine.find((c) => c.parent_id && named(c));
  if (sub) return fullName(sub);
  const main = mine.find((c) => !c.parent_id && named(c));
  if (main) return main.name;
  const valid = new Set(mine.map(fullName).filter(Boolean) as string[]);
  const votes = new Map<string, number>();
  for (const t of recent) {
    if (!t.description || !valid.has(t.category)) continue;
    const d = norm(t.description);
    if (words.some((w) => d.includes(w))) votes.set(t.category, (votes.get(t.category) ?? 0) + 1);
  }
  return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
}

async function today(userId: string) {
  let tz = "Asia/Jerusalem";
  const { data } = await admin.from("draft_reminder_settings").select("timezone").eq("user_id", userId).maybeSingle();
  if (data?.timezone) tz = data.timezone as string;
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

const SYMBOL: Record<string, string> = { LKR: "Rs.", ILS: "₪", USD: "$" };
const money = (n: number, c: string) =>
  `${SYMBOL[c] ?? c + " "}${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const key = req.headers.get("x-api-key") ?? "";
  if (key.length < 16) return json({ error: "Missing key" }, 401);
  const { data: keyRow } = await admin
    .from("sms_api_keys")
    .select("id, user_id, default_account_id")
    .eq("key_hash", await sha256(key))
    .maybeSingle();
  if (!keyRow) return json({ error: "Invalid key" }, 401);
  const userId = keyRow.user_id as string;

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* empty */ }

  const [{ data: accounts }, { data: cats }] = await Promise.all([
    admin.from("accounts").select("id, name, currency").eq("user_id", userId).order("created_at"),
    admin.from("categories").select("id, name, parent_id, kind").eq("user_id", userId),
  ]);
  const accs = (accounts ?? []) as Account[];
  if (!accs.length) return json({ error: "No wallets yet" }, 400);

  let amount: number;
  let type: "income" | "expense" = body.type === "income" ? "income" : "expense";
  let category: string | undefined = typeof body.category === "string" ? body.category : undefined;
  let description = typeof body.description === "string" ? body.description : "";
  let accountId = typeof body.account_id === "string" ? body.account_id : undefined;
  let currency: string | null = null;

  if (typeof body.text === "string" && body.text.trim()) {
    const p = parseSpoken(body.text);
    if (!p) return json({ ok: false, message: "I couldn't hear an amount. Try: 50 shekel food." }, 200);
    amount = p.amount;
    type = p.type;
    currency = p.currency;
    description = p.note;
  } else {
    amount = Number(body.amount);
    if (!isFinite(amount) || amount <= 0) return json({ error: "amount is required" }, 400);
  }

  const { data: recentRows } = await admin
    .from("transactions")
    .select("account_id, category, description")
    .eq("user_id", userId)
    .eq("type", type)
    .order("created_at", { ascending: false })
    .limit(200);
  const recent = (recentRows ?? []) as Recent[];

  if (!accountId || !accs.some((a) => a.id === accountId)) {
    const pool = currency ? accs.filter((a) => a.currency === currency) : accs;
    const fromPool = new Set(pool.map((a) => a.id));
    accountId =
      recent.find((t) => fromPool.has(t.account_id))?.account_id ??
      (keyRow.default_account_id && fromPool.has(keyRow.default_account_id) ? keyRow.default_account_id : undefined) ??
      pool[0]?.id ?? accs[0].id;
  }
  const account = accs.find((a) => a.id === accountId)!;
  if (!category) category = guessCategory(description, (cats ?? []) as Category[], type, recent);
  if (!category) category = type === "income" ? "Other Income" : "Other";

  const date = await today(userId);
  const { data: tx, error } = await admin
    .from("transactions")
    .insert({
      user_id: userId,
      type,
      amount,
      account_id: account.id,
      category,
      description: description || category,
      date,
    })
    .select("id")
    .single();
  if (error || !tx) return json({ error: error?.message ?? "Could not save" }, 500);

  const { error: balErr } = await admin.rpc("update_account_balance", {
    _account_id: account.id,
    _amount: type === "income" ? amount : -amount,
  });
  if (balErr) {
    await admin.from("transactions").delete().eq("id", tx.id);
    return json({ error: balErr.message }, 500);
  }
  await admin.from("sms_api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", keyRow.id);

  const { data: acc } = await admin.from("accounts").select("balance").eq("id", account.id).single();
  const verb = type === "income" ? "Added income" : "Saved";
  return json({
    ok: true,
    id: tx.id,
    message: `${verb} ${money(amount, account.currency)} · ${category} · ${account.name}`,
    balance: acc ? money(Number(acc.balance), account.currency) : null,
  });
});
