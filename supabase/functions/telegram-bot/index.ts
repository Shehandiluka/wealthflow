// WealthFlow Telegram bot — Supabase Edge Function (webhook).
//
// Button-driven entry. The chat always shows three buttons:
//   Expense · Income · Menu
// Menu holds everything else: Transfer, Pay Later, Lend & Borrow, Balances,
// Recent, Today, This month, Budgets, Drafts and Undo last.
// Tap one, then keep tapping: wallet -> (destination wallet | category) ->
// type the amount -> optional note -> Save.
// The category screen lists every category and subcategory at once (most-used
// ones first), and "New category" adds one without leaving the chat.
//
// Fastest way: just type "1500 dry food" (or "+50000 salary" for income). The
// bot picks the wallet you used last and guesses the category from the words
// (category names, then what you called similar entries before), and shows
// one card to Save — or change the type, wallet or category with a tap.
//
// On Save the bot creates the transaction and updates the wallet balance(s)
// in the same order the app does (insert row, then update_account_balance).
// Only the chat ids in TELEGRAM_ALLOWED_CHAT_ID can use it.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const USER_ID = Deno.env.get("WEALTHFLOW_USER_ID") ?? "";
const ALLOWED_CHATS = (Deno.env.get("TELEGRAM_ALLOWED_CHAT_ID") ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const SESSION_TTL_MS = 60 * 60 * 1000; // a half-finished entry expires after 1 hour

const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// ---------- types ----------

type TxType = "expense" | "income" | "transfer";
type Account = { id: string; name: string; currency: string; type: string };
type Category = { id: string; name: string; parent_id: string | null; kind: string };

type State = {
  step:
    | "wallet" | "to" | "category" | "newcat_where" | "newcat_name"
    | "amount" | "received" | "note" | "confirm"
    | "pl_name" | "pl_cur" | "pl_wallet"
    | "lb_name" | "lb_wallet" | "lb_cur" | "lb_base";
  // A transaction, a Pay Later action (new tab / purchase / payment),
  // or a Lend & Borrow action (new person / an entry for a person).
  type: TxType | "pl_new" | "pl_buy" | "pl_pay" | "lb_new" | "lb_tx";
  accountId?: string;
  toAccountId?: string; // transfer only
  category?: string;
  newParentId?: string; // while adding a category: "" = main, else the parent's id
  amount?: number;
  received?: number; // transfer between different currencies
  description?: string;
  // Pay Later
  tabId?: string;
  plName?: string; // the tab's person / store
  currency?: string; // the tab's currency
  remaining?: number; // what is still owed on the tab (payment only)
  noWallet?: boolean; // payment recorded without touching a wallet
  // Lend & Borrow
  contactId?: string;
  lbName?: string;
  lbAction?: LbAction;
  lbCurrency?: string | null; // the person's balance currency, null for a fresh person
  lbOwed?: number; // what is outstanding in the direction this repayment settles
  base?: number; // the amount in the person's currency, when the wallet's differs
  // Quick entry ("1500 dry food") and shortcuts
  quick?: boolean; // short flow: wallet preset, note optional, card offers change buttons
  recent?: string[]; // most-used categories, shown first on the category screen
  hints?: number[]; // recent amounts for the chosen category, offered as buttons
  browse?: string; // category screen: the main category whose subcategories are open
  typed?: string; // digits entered on the on-screen number pad
  msgId?: number; // the one message this entry lives in (edited at every step)
  wantNote?: boolean; // "📝 Note" tapped on the card
};

type LbAction = "lent" | "borrowed" | "repaid_to_me" | "repaid_by_me";

// style: Telegram's button colours — success (green), primary (blue), danger (red).
type Button = { text: string; callback_data: string; style?: "primary" | "success" | "danger" };

// ---------- small helpers ----------

const BTN_EXPENSE = "💸 Expense";
const BTN_INCOME = "💰 Income";
const BTN_TRANSFER = "🔁 Transfer";
const BTN_MENU = "☰ Menu";
const MENU = {
  keyboard: [[{ text: BTN_EXPENSE }, { text: BTN_INCOME }, { text: BTN_MENU }]],
  resize_keyboard: true,
  is_persistent: true,
};

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const round2 = (n: number) => Math.round(n * 100) / 100;

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Telegram replies vary by method
async function tg(method: string, body: Record<string, unknown>): Promise<any> {
  const resp = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    console.error("telegram", method, resp.status, await resp.text());
    return null;
  }
  try { return (await resp.json())?.result ?? null; } catch { return null; }
}

/** Remove a message (e.g. the user's typed amount) so the chat stays one clean panel. */
async function drop(chatId: number, messageId?: number) {
  if (messageId) await tg("deleteMessage", { chat_id: chatId, message_id: messageId });
}

const chunk = <T,>(arr: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};

/** Edit the given message, or send a new one; returns the message id shown. */
async function show(chatId: number, text: string, rows: Button[][], messageId?: number): Promise<number | undefined> {
  const payload = {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: rows },
  };
  if (messageId) {
    await tg("editMessageText", { ...payload, message_id: messageId });
    return messageId;
  }
  const sentMsg = await tg("sendMessage", payload);
  return sentMsg?.message_id;
}

async function sendMenu(chatId: number, text: string) {
  await tg("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", reply_markup: MENU });
}

/** "1,500.50" / "Rs 1500" / "1500 LKR" -> 1500.5 ; null when there is no positive number. */
function parseAmount(text: string): number | null {
  const m = text.replace(/,/g, "").match(/\d+(?:\.\d{1,2})?/);
  if (!m) return null;
  const n = Number(m[0]);
  return isFinite(n) && n > 0 ? n : null;
}

const BTN_PAYLATER = "🛒 Pay Later";
const BTN_LEND = "🤝 Lend & Borrow";
const LB_LABEL: Record<LbAction, string> = {
  lent: "📤 මම දුන්නා (Lent)",
  borrowed: "📥 මම ගත්තා (Borrowed)",
  repaid_to_me: "✅ එයා ආපහු දුන්නා",
  repaid_by_me: "💵 මම ආපහු දුන්නා",
};
const typeLabel = (t: State["type"]) =>
  t === "income" ? BTN_INCOME
    : t === "transfer" ? BTN_TRANSFER
    : t === "pl_new" ? `${BTN_PAYLATER} · New tab`
    : t === "pl_buy" ? `${BTN_PAYLATER} · Purchase`
    : t === "pl_pay" ? `${BTN_PAYLATER} · Payment`
    : t === "lb_new" ? `${BTN_LEND} · New person`
    : t === "lb_tx" ? BTN_LEND
    : BTN_EXPENSE;
/** Categories offered for this entry: income ones for Income, expense ones otherwise. */
const kindOf = (st: State) => (st.type === "income" ? "income" : "expense");
const money = (n: number, c?: string) =>
  `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}${c ? " " + c : ""}`;

// ---------- data access ----------

async function loadAccounts(): Promise<Account[]> {
  const { data, error } = await admin
    .from("accounts")
    .select("id, name, currency, type")
    .eq("user_id", USER_ID)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as Account[];
}

async function loadCategories(): Promise<Category[]> {
  const { data, error } = await admin
    .from("categories")
    .select("id, name, parent_id, kind, sort_order")
    .eq("user_id", USER_ID)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (error) throw error;
  return (data ?? []) as Category[];
}

async function loadSession(chatId: number): Promise<State | null> {
  const { data } = await admin
    .from("telegram_sessions")
    .select("state, updated_at")
    .eq("chat_id", chatId)
    .maybeSingle();
  if (!data) return null;
  if (Date.now() - new Date(data.updated_at).getTime() > SESSION_TTL_MS) return null;
  return data.state as State;
}

async function saveSession(chatId: number, state: State) {
  await admin
    .from("telegram_sessions")
    .upsert({ chat_id: chatId, state, updated_at: new Date().toISOString() });
}

async function clearSession(chatId: number) {
  await admin.from("telegram_sessions").delete().eq("chat_id", chatId);
}

/** Today's date (YYYY-MM-DD) in the timezone saved in the user's reminder settings. */
// The owner's home time zone, used when no timezone is saved in Draft reminder settings.
const DEFAULT_TZ = Deno.env.get("WEALTHFLOW_TIMEZONE") ?? "Asia/Jerusalem";

async function todayForUser(): Promise<string> {
  let tz = DEFAULT_TZ;
  try {
    const { data } = await admin
      .from("draft_reminder_settings")
      .select("timezone")
      .eq("user_id", USER_ID)
      .maybeSingle();
    if (data?.timezone) tz = data.timezone as string;
  } catch (_) { /* fall back to UTC */ }
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  } catch (_) {
    return new Date().toISOString().slice(0, 10);
  }
}

async function updateBalance(accountId: string, amount: number) {
  const { error } = await admin.rpc("update_account_balance", {
    _account_id: accountId,
    _amount: amount,
  });
  if (error) throw error;
}

// ---------- the conversation ----------

const FALLBACK_EXPENSE = ["Food", "Transport", "Shopping", "Utilities", "Health", "Entertainment"];
const FALLBACK_INCOME = ["Salary", "Freelance", "Gifts Received", "Refunds"];

/** Decide which question comes next. Steps with a single possible answer are filled in. */
function settle(st: State, accounts: Account[]) {
  const keepNewCat = st.step === "newcat_where" || st.step === "newcat_name";

  if (st.type === "pl_new") {
    if (!st.plName) { st.step = "pl_name"; return; }
    if (!st.currency) {
      const currencies = [...new Set(accounts.map((a) => a.currency))];
      if (currencies.length === 1) st.currency = currencies[0];
      else { st.step = "pl_cur"; return; }
    }
    st.step = "confirm";
    return;
  }
  if (st.type === "pl_buy") {
    if (!st.category) { if (!keepNewCat) st.step = "category"; return; }
    if (st.amount == null) { st.step = "amount"; return; }
    if (st.description == null) { st.step = "note"; return; }
    st.step = "confirm";
    return;
  }
  if (st.type === "lb_new") {
    st.step = st.lbName ? "confirm" : "lb_name";
    return;
  }
  if (st.type === "lb_tx") {
    if (!st.accountId && !st.noWallet) { st.step = "lb_wallet"; return; }
    if (st.noWallet && !st.currency) {
      if (st.lbCurrency) st.currency = st.lbCurrency;
      else {
        const currencies = [...new Set(accounts.map((a) => a.currency))];
        if (currencies.length === 1) st.currency = currencies[0];
        else { st.step = "lb_cur"; return; }
      }
    }
    if (st.amount == null) { st.step = "amount"; return; }
    if (st.lbCurrency && st.currency !== st.lbCurrency && st.base == null) { st.step = "lb_base"; return; }
    if (st.description == null) { st.step = "note"; return; }
    st.step = "confirm";
    return;
  }
  if (st.type === "pl_pay") {
    if (st.amount == null) { st.step = "amount"; return; }
    if (!st.accountId && !st.noWallet) { st.step = "pl_wallet"; return; }
    if (st.description == null) { st.step = "note"; return; }
    st.step = "confirm";
    return;
  }

  if (!st.accountId) {
    if (accounts.length === 1 && st.type !== "transfer") st.accountId = accounts[0].id;
    else { st.step = "wallet"; return; }
  }

  if (st.type === "transfer") {
    if (!st.toAccountId) {
      const others = accounts.filter((a) => a.id !== st.accountId);
      if (others.length === 1) st.toAccountId = others[0].id;
      else { st.step = "to"; return; }
    }
  } else if (!st.category) {
    // Stay on the "add a category" screens while they are in progress.
    if (!keepNewCat) st.step = "category";
    return;
  }

  if (st.amount == null) { st.step = "amount"; return; }

  if (st.type === "transfer" && st.received == null) {
    const from = accounts.find((a) => a.id === st.accountId);
    const to = accounts.find((a) => a.id === st.toAccountId);
    if (from && to && from.currency !== to.currency) { st.step = "received"; return; }
  }

  // In the short flow the note is optional: it is added from the card instead.
  if (st.wantNote || (st.description == null && !st.quick)) { st.step = "note"; return; }
  st.step = "confirm";
}

/** On-screen number pad for amount questions — no phone keyboard needed. */
function keypad(typed: string | undefined): Button[][] {
  const k = (t: string): Button => ({ text: t, callback_data: `kp:${t}` });
  const value = Number(typed || "0");
  return [
    [k("1"), k("2"), k("3")],
    [k("4"), k("5"), k("6")],
    [k("7"), k("8"), k("9")],
    [k("."), k("0"), k("000"), { text: "⌫", callback_data: "kp:del" }],
    typed && value > 0
      ? [{ text: `✅ ${money(value)} OK`, callback_data: "kp:ok", style: "success" } as Button]
      : [],
  ].filter((r) => r.length);
}

function view(st: State, accounts: Account[], cats: Category[]): { text: string; rows: Button[][] } {
  const cancel: Button = { text: "❌ Cancel", callback_data: "x", style: "danger" };
  const from = accounts.find((a) => a.id === st.accountId);
  const to = accounts.find((a) => a.id === st.toAccountId);

  // What has been chosen so far, shown above every question.
  const lines = [`<b>${typeLabel(st.type)}</b>`];
  if (st.plName) lines.push(`Tab: ${esc(st.plName)}${st.currency ? ` (${st.currency})` : ""}`);
  if (st.lbName) lines.push(`Person: ${esc(st.lbName)}`);
  if (st.lbAction) lines.push(LB_LABEL[st.lbAction]);
  if (st.lbOwed) lines.push(`ඉතිරි: ${money(st.lbOwed, st.lbCurrency ?? undefined)}`);
  if (st.type === "pl_pay" && st.remaining != null) lines.push(`Remaining: ${money(st.remaining, st.currency)}`);
  if (from) lines.push(`${st.type === "transfer" ? "From" : "Wallet"}: ${esc(from.name)} (${from.currency})`);
  if (to) lines.push(`To: ${esc(to.name)} (${to.currency})`);
  if (st.category) lines.push(`Category: ${esc(st.category)}`);
  if (st.amount != null) lines.push(`Amount: <b>${money(st.amount, from?.currency ?? st.currency)}</b>`);
  if (st.noWallet) lines.push("Wallet: — (record විතරයි)");
  if (st.base != null) lines.push(`${st.lbCurrency} වලින්: <b>${money(st.base, st.lbCurrency ?? undefined)}</b>`);
  if (st.received != null) lines.push(`Received: <b>${money(st.received, to?.currency)}</b>`);
  if (st.description) lines.push(`Note: ${esc(st.description)}`);
  const head = lines.join("\n");

  const walletButtons = (list: Account[], prefix: string) =>
    chunk(
      list.map((a) => ({
        text: `${a.name} (${a.currency})`,
        callback_data: `${prefix}:${a.id.slice(0, 8)}`,
        style: "primary" as const,
      })),
      2,
    );

  if (st.step === "wallet") {
    const q = st.type === "transfer"
      ? "කොයි wallet එකෙන්ද යවන්නේ?"
      : st.type === "income" ? "කොයි wallet එකටද ලැබුණේ?" : "කොයි wallet එකෙන්ද ගෙව්වේ?";
    return { text: `${head}\n\n${q}`, rows: [...walletButtons(accounts, "a"), [cancel]] };
  }

  if (st.step === "to") {
    const others = accounts.filter((a) => a.id !== st.accountId);
    return {
      text: `${head}\n\nකොයි wallet එකටද යවන්නේ?`,
      rows: [...walletButtons(others, "d"), [cancel]],
    };
  }

  if (st.step === "category") {
    const kind = kindOf(st);
    const parents = cats.filter((c) => !c.parent_id && (c.kind === kind || c.kind === "both"));
    const other = kind === "income" ? "Other Income" : "Other";
    const rows: Button[][] = [];
    const browsing = st.browse ? cats.find((c) => c.id === st.browse) : undefined;
    if (browsing) {
      // Second screen: the subcategories of one main category.
      const kids = cats.filter((c) => c.parent_id === browsing.id);
      rows.push([{ text: `${browsing.name} (සාමාන්‍ය)`, callback_data: "g", style: "primary" }]);
      rows.push(...chunk(kids.map((c) => ({ text: c.name, callback_data: `s:${c.id.slice(0, 8)}` })), 2));
      rows.push([{ text: "↩️ Back", callback_data: "bk" }, cancel]);
      return { text: `${head}\n\n<b>${esc(browsing.name)}</b> — තෝරන්න:`, rows };
    }
    // First screen: the most-used categories (one tap), then the main categories.
    if (st.recent?.length) {
      rows.push(...chunk(st.recent.map((c, i) => ({
        text: `⭐ ${c.includes(" > ") ? c.slice(c.indexOf(" > ") + 3) : c}`,
        callback_data: `r:${i}`,
        style: "success" as const,
      })), 2));
    }
    const mains: Button[] = parents.map((p) => ({
      text: cats.some((c) => c.parent_id === p.id) ? `${p.name} ›` : p.name,
      callback_data: `k:${p.id.slice(0, 8)}`,
      style: "primary" as const,
    }));
    if (!parents.length) {
      mains.push(...(kind === "income" ? FALLBACK_INCOME : FALLBACK_EXPENSE).map((n) => ({ text: n, callback_data: `f:${n}`, style: "primary" as const })));
    }
    if (!parents.some((c) => c.name === other)) mains.push({ text: other, callback_data: `f:${other}` });
    rows.push(...chunk(mains, 3));
    const walletBtn: Button[] = st.quick && from ? [{ text: `👛 ${from.name} ⇄`, callback_data: "cw" }] : [];
    rows.push([{ text: "➕ New", callback_data: "nc" }, ...walletBtn, cancel]);
    return { text: `${head}\n\nCategory එක තෝරන්න:`, rows };
  }

  if (st.step === "newcat_where") {
    const kind = kindOf(st);
    const parents = cats.filter((c) => !c.parent_id && (c.kind === kind || c.kind === "both"));
    return {
      text: `${head}\n\n➕ අලුත් category එක කොතනටද එකතු කරන්නේ?`,
      rows: [
        [{ text: "🆕 Main category එකක් විදියට", callback_data: "np:" }],
        ...chunk(parents.map((p) => ({ text: `📁 ${p.name} යටතට`, callback_data: `np:${p.id.slice(0, 8)}` })), 2),
        [{ text: "↩️ Back", callback_data: "bk" }, cancel],
      ],
    };
  }

  if (st.step === "newcat_name") {
    const parent = cats.find((c) => c.id === st.newParentId);
    const where = parent ? `<b>${esc(parent.name)}</b> යටතට` : "main category එකක් විදියට";
    return {
      text: `${head}\n\n✏️ අලුත් category එකේ නම type කරලා එවන්න (${where}).`,
      rows: [[{ text: "↩️ Back", callback_data: "bk" }, cancel]],
    };
  }

  if (st.step === "pl_name") {
    return { text: `${head}\n\n✏️ කඩේ හෝ කෙනාගේ නම type කරලා එවන්න.`, rows: [[cancel]] };
  }

  if (st.step === "pl_cur") {
    const currencies = [...new Set(accounts.map((a) => a.currency))];
    return {
      text: `${head}\n\nකරන්සිය තෝරන්න:`,
      rows: [...chunk(currencies.map((c) => ({ text: c, callback_data: `pc:${c}` })), 3), [cancel]],
    };
  }

  if (st.step === "pl_wallet") {
    const wallets = accounts.filter((a) => a.currency === st.currency);
    return {
      text: `${head}\n\nකොයි wallet එකෙන්ද ගෙව්වේ?`,
      rows: [
        ...chunk(wallets.map((a) => ({ text: `${a.name} (${a.currency})`, callback_data: `w:${a.id.slice(0, 8)}` })), 2),
        [{ text: "Wallet නැතුව (record විතරක්)", callback_data: "w:none" }],
        [cancel],
      ],
    };
  }

  if (st.step === "lb_name") {
    return { text: `${head}\n\n✏️ කෙනාගේ නම type කරලා එවන්න.`, rows: [[cancel]] };
  }

  if (st.step === "lb_wallet") {
    const q = st.lbAction === "lent" || st.lbAction === "repaid_by_me"
      ? "කොයි wallet එකෙන්ද දුන්නේ?"
      : "කොයි wallet එකටද ලැබුණේ?";
    return {
      text: `${head}\n\n${q}`,
      rows: [
        ...walletButtons(accounts, "lw"),
        [{ text: "Wallet නැතුව (record විතරක්)", callback_data: "lw:none" }],
        [cancel],
      ],
    };
  }

  if (st.step === "lb_cur") {
    const currencies = [...new Set(accounts.map((a) => a.currency))];
    return {
      text: `${head}\n\nකරන්සිය තෝරන්න:`,
      rows: [...chunk(currencies.map((c) => ({ text: c, callback_data: `lc:${c}` })), 3), [cancel]],
    };
  }

  if (st.step === "lb_base") {
    return {
      text:
        `${head}\n\n✏️ ${esc(st.lbName ?? "")}ගේ ගිණුම තියෙන්නේ ${st.lbCurrency} වලින්. ` +
        `මේ මුදල ${st.lbCurrency} වලින් කීයද?`+`${st.typed ? `\n\n🔢 <b>${esc(st.typed)}</b>` : ""}`,
      rows: [...keypad(st.typed), [cancel]],
    };
  }

  if (st.step === "amount") {
    const cur = from?.currency ?? st.currency ?? "";
    const full: Button[][] = st.type === "pl_pay" && (st.remaining ?? 0) > 0
      ? [[{ text: `සම්පූර්ණ ඉතිරිය: ${money(st.remaining!, cur)}`, callback_data: "pf" }]]
      : st.type === "lb_tx" && (st.lbOwed ?? 0) > 0 && cur === st.lbCurrency
      ? [[{ text: `සම්පූර්ණ ඉතිරිය: ${money(st.lbOwed!, cur)}`, callback_data: "lf" }]]
      : st.hints?.length
      ? [st.hints.map((h, i) => ({ text: money(h), callback_data: `am:${i}`, style: "primary" as const }))]
      : [];
    return {
      text: `${head}\n\n🔢 මුදල (${cur}) — බොත්තම් වලින් ඔබන්න, නැත්නම් type කරන්න.${st.typed ? `\n\n🔢 <b>${esc(st.typed)}</b>` : ""}`,
      rows: [...full, ...keypad(st.typed), [cancel]],
    };
  }

  if (st.step === "received") {
    return {
      text:
        `${head}\n\n✏️ Wallet දෙකේ කරන්සි වෙනස්. <b>${esc(to?.name ?? "")}</b> එකට ලැබුණු මුදල ` +
        `(${to?.currency ?? ""}).${st.typed ? `\n\n🔢 <b>${esc(st.typed)}</b>` : ""}`,
      rows: [...keypad(st.typed), [cancel]],
    };
  }

  if (st.step === "note") {
    return {
      text: `${head}\n\n📝 Note එකක් type කරලා එවන්න, නැත්නම් Skip එබුවා.`,
      rows: [[{ text: st.wantNote ? "↩️ Back" : "⏭ Skip", callback_data: "n" }], [cancel]],
    };
  }

  const change: Button[][] = st.quick && (st.type === "expense" || st.type === "income")
    ? [
      [
        { text: "👛 Wallet", callback_data: "cw" },
        { text: "🏷 Category", callback_data: "cc" },
        { text: st.description ? "📝 Edit note" : "📝 Note", callback_data: "cn" },
      ],
      [{ text: st.type === "expense" ? "⇄ Income එකක්" : "⇄ Expense එකක්", callback_data: "ct" }, cancel],
    ]
    : [[cancel]];
  return {
    text: `${head}\n\nSave කරන්නද?`,
    rows: [[{ text: "✅ Save", callback_data: "ok", style: "success" }], ...change],
  };
}

/**
 * Add a category (or reuse one with the same name in the same place) and
 * return the value transactions store: "Parent" or "Parent > Child".
 */
async function addCategory(st: State, rawName: string, cats: Category[]): Promise<string> {
  const name = rawName.replace(/\s+/g, " ").trim().slice(0, 40);
  const parent = st.newParentId ? cats.find((c) => c.id === st.newParentId) : undefined;
  if (st.newParentId && !parent) throw new Error("parent category not found");
  const parentId = parent?.id ?? null;

  const existing = cats.find(
    (c) => (c.parent_id ?? null) === parentId && c.name.toLowerCase() === name.toLowerCase(),
  );
  const finalName = existing?.name ?? name;
  if (!existing) {
    const { error } = await admin.from("categories").insert({
      user_id: USER_ID,
      name,
      parent_id: parentId,
      icon: "Tag",
      color: "primary",
      kind: parent ? parent.kind : kindOf(st),
    });
    if (error) throw error;
  }
  return parent ? `${parent.name} > ${finalName}` : finalName;
}

/**
 * Create the transaction and apply its balance effect — the same sequence the
 * app uses: insert the row first, then update_account_balance. If a balance
 * update fails, what was already applied is undone so nothing is left half-saved.
 */
async function postTransaction(st: State, accounts: Account[]): Promise<void> {
  const from = accounts.find((a) => a.id === st.accountId);
  if (!from || st.amount == null) throw new Error("incomplete entry");
  const amount = round2(st.amount);

  const row: Record<string, unknown> = {
    user_id: USER_ID,
    account_id: from.id,
    type: st.type,
    amount,
    currency: from.currency,
    category: st.type === "transfer" ? "Transfer" : st.category ?? "Other",
    description: st.description ?? "",
    date: await todayForUser(),
  };

  let credit = 0; // what the destination wallet receives (transfer only)
  let to: Account | undefined;
  if (st.type === "transfer") {
    to = accounts.find((a) => a.id === st.toAccountId);
    if (!to || to.id === from.id) throw new Error("invalid destination wallet");
    row.to_account_id = to.id;
    if (from.currency !== to.currency) {
      if (st.received == null) throw new Error("missing received amount");
      row.exchange_rate = st.received / amount;
      credit = amount * (st.received / amount);
    } else {
      credit = amount;
    }
  }

  const { data, error } = await admin.from("transactions").insert(row).select("id").single();
  if (error || !data) throw error ?? new Error("insert failed");
  const txId = data.id as string;

  const sign = st.type === "income" ? 1 : -1;
  try {
    await updateBalance(from.id, amount * sign);
  } catch (e) {
    await admin.from("transactions").delete().eq("id", txId);
    throw e;
  }

  if (st.type === "transfer" && to) {
    try {
      await updateBalance(to.id, credit);
    } catch (e) {
      // Undo the debit and the row so the two wallets stay consistent.
      try { await updateBalance(from.id, -amount * sign); } catch (e2) { console.error("undo failed", e2); }
      await admin.from("transactions").delete().eq("id", txId);
      throw e;
    }
  }
}

// ---------- menu: reports and undo ----------

const MENU_ROWS: Button[][] = [
  [{ text: BTN_TRANSFER, callback_data: "m:tr" }, { text: BTN_PAYLATER, callback_data: "m:pl" }],
  [{ text: BTN_LEND, callback_data: "m:lb" }],
  [{ text: "💼 Balances", callback_data: "m:bal" }, { text: "🧾 Recent", callback_data: "m:rec" }],
  [{ text: "📊 Today", callback_data: "m:day" }, { text: "📅 This month", callback_data: "m:mon" }],
  [{ text: "🎯 Budgets", callback_data: "m:bud" }, { text: "📥 Drafts", callback_data: "m:dr" }],
  [{ text: "↩️ Undo last", callback_data: "m:undo" }],
];
const MENU_TEXT = "<b>☰ Menu</b>\n\nතෝරන්න:";
const BACK: Button[][] = [[{ text: BTN_MENU, callback_data: "m" }]];

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows from several tables
type Tx = Record<string, any>;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ""}`;

function txLine(tx: Tx, names: Map<string, string>): string {
  const amt = money(Number(tx.amount), tx.currency);
  const note = tx.description ? ` — ${esc(String(tx.description).slice(0, 40))}` : "";
  if (tx.type === "transfer") {
    const a = esc(names.get(tx.account_id) ?? "?");
    const b = esc(names.get(tx.to_account_id) ?? "?");
    return `${shortDate(tx.date)} · 🔁 ${amt} · ${a} → ${b}${note}`;
  }
  const sign = tx.type === "income" ? "+" : "−";
  return `${shortDate(tx.date)} · ${sign}${amt} · ${esc(tx.category ?? "")}${note}`;
}

async function accountNames(): Promise<Map<string, string>> {
  return new Map((await loadAccounts()).map((a) => [a.id, a.name]));
}

async function reportBalances(): Promise<string> {
  const { data, error } = await admin
    .from("accounts")
    .select("name, currency, balance")
    .eq("user_id", USER_ID)
    .order("created_at", { ascending: true });
  if (error) throw error;
  const rows = (data ?? []) as { name: string; currency: string; balance: number }[];
  if (!rows.length) return "💼 <b>Balances</b>\n\nWallet එකක්වත් නැහැ.";
  const totals = new Map<string, number>();
  const lines = rows.map((a) => {
    totals.set(a.currency, (totals.get(a.currency) ?? 0) + Number(a.balance));
    return `${esc(a.name)} — <b>${money(Number(a.balance), a.currency)}</b>`;
  });
  const totalLines = [...totals].map(([c, n]) => `Total ${c}: <b>${money(round2(n), c)}</b>`);
  return `💼 <b>Balances</b>\n\n${lines.join("\n")}\n\n${totalLines.join("\n")}`;
}

/**
 * Same rules as the app (src/lib/flows.ts): investments, loan principal, loans
 * received and Lend & Borrow move money but are not spending or income.
 */
type Flow = "spending" | "income" | "investment" | "debt_repayment" | "lending" | "loan_received" | "adjustment" | "transfer";
function flowKind(t: Tx): Flow {
  const cat = String(t.category ?? "").trim();
  if (t.type === "transfer") return "transfer";
  if (cat === "Balance adjustment") return "adjustment";
  if (t.type === "expense") {
    if (t.investment_id || cat === "Investment") return "investment";
    if (cat === "Lend & Borrow") return "lending";
    if ((t.debt_id && !t.is_interest_payment) || cat === "Loan Principal" || cat === "Loan/EMI") return "debt_repayment";
    return "spending";
  }
  if (t.type === "income") {
    if (cat === "Lend & Borrow") return "lending";
    if (cat === "Loan Received" || t.debt_id) return "loan_received";
    return "income";
  }
  return "transfer";
}

/** Real spending and income for a range, per currency: [currency → {income, expense, byCat}]. */
async function periodTotals(from: string, to: string) {
  const { data, error } = await admin
    .from("transactions")
    .select("type, amount, currency, category, investment_id, debt_id, is_interest_payment")
    .eq("user_id", USER_ID)
    .gte("date", from)
    .lte("date", to);
  if (error) throw error;
  const out = new Map<string, { income: number; expense: number; byCat: Map<string, number>; moved: number }>();
  for (const t of (data ?? []) as Tx[]) {
    const k = flowKind(t);
    if (k === "transfer") continue;
    const cur = String(t.currency);
    const e = out.get(cur) ?? { income: 0, expense: 0, byCat: new Map(), moved: 0 };
    const a = Number(t.amount);
    if (k === "income") e.income += a;
    else if (k === "spending") {
      e.expense += a;
      const main = String(t.category ?? "Other").split(" > ")[0];
      e.byCat.set(main, (e.byCat.get(main) ?? 0) + a);
    } else if (t.type === "expense") e.moved += a;
    out.set(cur, e);
  }
  return out;
}

/** Income, spending and net per currency for a date range, with the top categories. */
async function reportSummary(title: string, from: string, to: string, compare?: { from: string; to: string; label: string }): Promise<string> {
  const totals = await periodTotals(from, to);
  const before = compare ? await periodTotals(compare.from, compare.to) : null;
  if (![...totals.values()].some((v) => v.income || v.expense)) return `${title}\n\nIncome හෝ වියදමක් නැහැ.`;

  const blocks: string[] = [];
  for (const [cur, v] of totals) {
    if (!v.income && !v.expense) continue;
    const top = [...v.byCat].sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([c, n]) => `  • ${esc(c)} — ${money(round2(n))}`);
    let vs = "";
    const prev = before?.get(cur)?.expense ?? 0;
    if (compare && prev > 0) {
      const pct = Math.round(((v.expense - prev) / prev) * 100);
      vs = `\n${pct > 0 ? "📈" : "📉"} වියදම ${compare.label} වඩා ${Math.abs(pct)}% ${pct > 0 ? "වැඩියි" : "අඩුයි"}`;
    }
    blocks.push(
      `<b>${cur}</b>\n💰 Income: ${money(round2(v.income))}\n💸 වියදම: ${money(round2(v.expense))}\n` +
      `Net: <b>${money(round2(v.income - v.expense))}</b>${vs}` +
      (top.length ? `\nවැඩිම වියදම්:\n${top.join("\n")}` : "") +
      (v.moved > 0 ? `\n<i>Invest / ණය ගෙවීම් / Lend වලට ගිය ${money(round2(v.moved))} වියදමට ගණන් කළේ නැහැ.</i>` : ""),
    );
  }
  return `${title}\n\n${blocks.join("\n\n")}`;
}

async function reportRecent(): Promise<string> {
  const { data, error } = await admin
    .from("transactions")
    .select("type, amount, currency, category, description, date, account_id, to_account_id, created_at")
    .eq("user_id", USER_ID)
    .order("date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) throw error;
  const rows = (data ?? []) as Tx[];
  if (!rows.length) return "🧾 <b>Recent</b>\n\nගනුදෙනු නැහැ.";
  const names = await accountNames();
  return `🧾 <b>Recent</b> (අන්තිම ${rows.length})\n\n${rows.map((t) => txLine(t, names)).join("\n")}`;
}

/** This month's spend against each budget — same rule as the app: category (sub-categories roll up), same currency. */
async function reportBudgets(today: string): Promise<string> {
  const { data: budgets, error } = await admin
    .from("budgets")
    .select("category, monthly_limit, currency")
    .eq("user_id", USER_ID)
    .order("category", { ascending: true });
  if (error) throw error;
  const list = (budgets ?? []) as { category: string; monthly_limit: number; currency: string }[];
  if (!list.length) return "🎯 <b>Budgets</b>\n\nBudget එකක්වත් නැහැ. App එකේ Budgets වලින් හදන්න.";

  const { data: txs, error: e2 } = await admin
    .from("transactions")
    .select("category, amount, currency, type")
    .eq("user_id", USER_ID)
    .eq("type", "expense")
    .gte("date", `${today.slice(0, 7)}-01`)
    .lte("date", today);
  if (e2) throw e2;
  const spent = new Map<string, number>();
  for (const t of (txs ?? []) as Tx[]) {
    // A main-category budget ("Food") also covers its sub-categories ("Food > Dry").
    const cats = [String(t.category), String(t.category).split(" > ")[0]];
    for (const c of new Set(cats)) {
      const k = `${c}::${t.currency}`;
      spent.set(k, (spent.get(k) ?? 0) + Number(t.amount));
    }
  }
  const lines = list.map((b) => {
    const used = round2(spent.get(`${b.category}::${b.currency}`) ?? 0);
    const limit = Number(b.monthly_limit);
    const pct = limit > 0 ? Math.round((used / limit) * 100) : 0;
    const mark = pct >= 100 ? "🔴" : pct >= 80 ? "⚠️" : "✅";
    return `${mark} ${esc(b.category)} — ${money(used)} / ${money(limit, b.currency)} (${pct}%)`;
  });
  return `🎯 <b>Budgets</b> (මේ මාසය)\n\n${lines.join("\n")}`;
}

async function reportDrafts(): Promise<string> {
  const { data, error } = await admin
    .from("sms_imports")
    .select("sender, parsed_amount, parsed_type, message, received_at, status")
    .eq("user_id", USER_ID)
    .in("status", ["draft", "unparsed"])
    .order("received_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  const rows = (data ?? []) as Tx[];
  if (!rows.length) return "📥 <b>Drafts</b>\n\nConfirm කරන්න තියෙන draft නැහැ ✅";
  const lines = rows.slice(0, 8).map((d) => {
    const amt = d.parsed_amount != null ? money(Number(d.parsed_amount)) : "?";
    return `• ${amt} · ${esc(String(d.sender))} — ${esc(String(d.message).slice(0, 45))}`;
  });
  const more = rows.length > 8 ? `\n… තව ${rows.length - 8}${rows.length === 50 ? "+" : ""}` : "";
  return `📥 <b>Drafts</b> (${rows.length}${rows.length === 50 ? "+" : ""})\n\n${lines.join("\n")}${more}\n\n` +
    "Confirm කරන්න WealthFlow → Draft Inbox එකට යන්න.";
}

// ---------- Voice entry ----------

/** Gemini key: Edge Function secret GEMINI_API_KEY, or Vault secret wf_gemini_key. */
async function geminiKey(): Promise<string | null> {
  const env = Deno.env.get("GEMINI_API_KEY");
  if (env) return env;
  const { data } = await admin.rpc("app_secret", { _name: "wf_gemini_key" });
  return data ? String(data) : null;
}

/**
 * A voice note like "එක්දාස් පන්සීයක් dry food" → the same one-card entry as
 * typing "1500 dry food". Gemini listens to the audio and returns the amount
 * and a short note; nothing is saved until ✅ Save is tapped.
 */
async function onVoice(chatId: number, fileId: string, userMsgId?: number) {
  const key = await geminiKey();
  if (!key) {
    await tg("sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: "🎤 Voice entry වැඩ කරන්න Gemini API key එකක් සෙට් කරන්න ඕන. දැනට amount එක type කරන්න — උදා: <code>1500 dry food</code>",
    });
    return;
  }
  await tg("sendChatAction", { chat_id: chatId, action: "typing" });
  const file = await tg("getFile", { file_id: fileId });
  if (!file?.file_path) throw new Error("voice download failed");
  const audio = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${file.file_path}`);
  if (!audio.ok) throw new Error(`voice download ${audio.status}`);
  const bytes = new Uint8Array(await audio.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const b64 = btoa(bin);

  const prompt =
    "This is a voice note (Sinhala, English or mixed) recording one money entry in a personal finance app. " +
    "Return ONLY JSON: {\"type\":\"expense\"|\"income\",\"amount\":number|null,\"note\":string,\"heard\":string}. " +
    "amount = the number spoken (Sinhala number words like එක්දාස් පන්සීය = 1500, දෙදාහ = 2000, දහදාහ = 10000). " +
    "note = what it was for, short, in the words used (e.g. \"dry food\", \"bus\", \"කරන්ට් බිල\"). " +
    "type = income only for salary/received/pay/පඩිය/ලැබුණා, otherwise expense. heard = the transcript.";
  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: "audio/ogg", data: b64 } }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
    },
  );
  if (!resp.ok) {
    console.error("gemini", resp.status, await resp.text());
    await tg("sendMessage", { chat_id: chatId, text: "🎤 Voice එක තේරුම් ගන්න බැරි උනා. ආයෙ කියන්න, නැත්නම් type කරන්න." });
    return;
  }
  const out = await resp.json();
  let parsed: { type?: string; amount?: number | null; note?: string; heard?: string } = {};
  try { parsed = JSON.parse(out?.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}"); } catch { /* fall through */ }
  const amount = Number(parsed.amount);
  if (!(amount > 0)) {
    await tg("sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `🎤 ගාණ අල්ලගන්න බැරි උනා.${parsed.heard ? `\nඇහුණේ: <i>${esc(parsed.heard)}</i>` : ""}\nආයෙ කියන්න, නැත්නම් type කරන්න.`,
    });
    return;
  }
  const note = String(parsed.note ?? "").replace(/[\d+]/g, "").trim() || "voice";
  const ok = await quickEntry(chatId, `${parsed.type === "income" ? "+" : ""}${amount} ${note}`, userMsgId);
  if (!ok) await tg("sendMessage", { chat_id: chatId, text: "🎤 Entry එක හදන්න බැරි උනා — type කරලා බලන්න." });
}

// ---------- Bills (remind-only recurring) and family requests ----------

/** Insert a plain income/expense row and move the wallet balance; undo the row if the balance update fails. */
async function postSimpleTx(row: Tx): Promise<string> {
  const { data, error } = await admin.from("transactions").insert({ ...row, user_id: USER_ID }).select("id").single();
  if (error || !data) throw error ?? new Error("insert failed");
  try {
    await updateBalance(String(row.account_id), Number(row.amount) * (row.type === "income" ? 1 : -1));
  } catch (e) {
    await admin.from("transactions").delete().eq("id", data.id);
    throw e;
  }
  return String(data.id);
}

function advanceDue(iso: string, frequency: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (frequency === "daily") d.setUTCDate(d.getUTCDate() + 1);
  else if (frequency === "weekly") d.setUTCDate(d.getUTCDate() + 7);
  else if (frequency === "yearly") d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

async function dueBills(today: string): Promise<Tx[]> {
  const { data } = await admin
    .from("recurring_transactions")
    .select("*")
    .eq("user_id", USER_ID)
    .eq("is_active", true)
    .eq("remind_only", true)
    .lte("next_due", addDays(today, 3))
    .order("next_due");
  return (data ?? []) as Tx[];
}

/** ✅ Paid / ⏭ Skip on a bill reminder. */
async function onBill(chatId: number, messageId: number, action: string, id: string) {
  const { data: bill } = await admin.from("recurring_transactions").select("*").eq("id", id).eq("user_id", USER_ID).maybeSingle();
  if (!bill) {
    await show(chatId, "ඒ බිල හම්බවුණේ නැහැ.", [[{ text: "☰ Menu", callback_data: "m" }]], messageId);
    return;
  }
  const today = await todayForUser();
  if (action === "p") {
    await postSimpleTx({
      account_id: bill.account_id, type: bill.type, amount: bill.amount, currency: bill.currency,
      category: bill.category, description: bill.description, date: today, debt_id: bill.debt_id ?? null,
    });
  }
  const next = advanceDue(String(bill.next_due), String(bill.frequency));
  await admin.from("recurring_transactions").update({ next_due: next }).eq("id", id);
  await show(
    chatId,
    action === "p"
      ? `✅ <b>${esc(bill.description)}</b> ගෙව්වා — ${money(Number(bill.amount), bill.currency)} save උනා.\nඊළඟ වතාව: ${shortDate(next)}`
      : `⏭ <b>${esc(bill.description)}</b> මේ පාර skip කළා.\nඊළඟ වතාව: ${shortDate(next)}`,
    [[{ text: "☰ Menu", callback_data: "m" }]],
    messageId,
  );
}

async function requestMessage(id: string): Promise<{ text: string; rows: Button[][] } | null> {
  const { data: r } = await admin.from("expense_requests").select("*").eq("id", id).eq("owner_id", USER_ID).maybeSingle();
  if (!r) return null;
  const { data: m } = await admin.from("family_members").select("display_name, default_category, monthly_allowance, allowance_currency").eq("id", r.member_id).maybeSingle();
  const who = esc(m?.display_name ?? "Family");
  let allowance = "";
  if (m?.monthly_allowance != null) {
    // Same rule as the app: requests approved this calendar month, in the allowance currency.
    const monthStart = `${(await todayForUser()).slice(0, 7)}-01`;
    const { data: done } = await admin.from("expense_requests")
      .select("amount, currency, approved_amount, approved_currency")
      .eq("member_id", r.member_id).eq("status", "approved").gte("decided_at", monthStart);
    const cur = m.allowance_currency || "LKR";
    const used = ((done ?? []) as Tx[]).reduce((t, x) =>
      t + (x.approved_currency === cur && x.approved_amount != null ? Number(x.approved_amount) : x.currency === cur ? Number(x.amount) : 0), 0);
    const left = Number(m.monthly_allowance) - used;
    allowance = `\n💳 මේ මාසේ allowance එකේ ඉතුරු: ${money(round2(left), cur)}` + (r.currency === cur && Number(r.amount) > left ? " ⚠️ මේක ඒකට වඩා වැඩියි" : "");
  }
  const head = `🙋 <b>${who}</b> සල්ලි ඉල්ලනවා\n\n${esc(r.description)}\n<b>${money(Number(r.amount), r.currency)}</b>` +
    (r.needed_by ? `\nඕන දිනය: ${shortDate(r.needed_by)}` : "") + allowance;
  if (r.status !== "pending") {
    return { text: `${head}\n\n${r.status === "approved" ? "✅ Approve කරලා ඉවරයි" : r.status === "rejected" ? "❌ Decline කළා" : "Cancel කරලා"}`, rows: [[{ text: "☰ Menu", callback_data: "m" }]] };
  }
  const accounts = await loadAccounts();
  const rows: Button[][] = [];
  accounts.forEach((a, i) => {
    if (a.currency === r.currency) rows.push([{ text: `✅ ${a.name} එකෙන් දෙන්න`, callback_data: `rq:a:${r.id}:${i}`, style: "success" } as Button]);
  });
  rows.push([{ text: "❌ Decline", callback_data: `rq:r:${r.id}`, style: "danger" } as Button]);
  const note = rows.length === 1 ? `\n\n<i>${r.currency} wallet එකක් නැහැ — app එකෙන් approve කරන්න.</i>` : "";
  return { text: head + note + (m?.default_category ? `\nCategory: ${esc(m.default_category)}` : ""), rows };
}

async function onRequest(chatId: number, messageId: number, data: string) {
  const [, action, id, idx] = data.split(":");
  const { data: r } = await admin.from("expense_requests").select("*").eq("id", id).eq("owner_id", USER_ID).maybeSingle();
  if (!r || r.status !== "pending") {
    const v = r ? await requestMessage(id) : null;
    await show(chatId, v?.text ?? "ඒ request එක හම්බවුණේ නැහැ.", v?.rows ?? [[{ text: "☰ Menu", callback_data: "m" }]], messageId);
    return;
  }
  const now = new Date().toISOString();
  if (action === "r") {
    await admin.from("expense_requests").update({ status: "rejected", decided_at: now }).eq("id", id).eq("status", "pending");
  } else {
    const account = (await loadAccounts())[Number(idx)];
    if (!account || account.currency !== r.currency) throw new Error("wallet mismatch");
    // Claim first so the app and the bot can't both approve it.
    const { data: claimed } = await admin.from("expense_requests")
      .update({ status: "approved", decided_at: now, account_id: account.id, approved_amount: r.amount, approved_currency: account.currency })
      .eq("id", id).eq("status", "pending").select("id");
    if (claimed?.length) {
      const { data: m } = await admin.from("family_members").select("display_name, default_category").eq("id", r.member_id).maybeSingle();
      try {
        const txId = await postSimpleTx({
          account_id: account.id, type: "expense", amount: r.amount, currency: r.currency,
          category: m?.default_category || "Family", description: `${m?.display_name ?? "Family"}: ${r.description}`,
          date: await todayForUser(),
        });
        await admin.from("expense_requests").update({ transaction_id: txId }).eq("id", id);
      } catch (e) {
        await admin.from("expense_requests").update({ status: "pending", decided_at: null, account_id: null, approved_amount: null, approved_currency: null }).eq("id", id);
        throw e;
      }
    }
  }
  const v = await requestMessage(id);
  await show(chatId, v?.text ?? "හරි.", v?.rows ?? [[{ text: "☰ Menu", callback_data: "m" }]], messageId);
}

// ---------- Scheduled messages: weekly summary, monthly report, reminders ----------

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Open Pay Later tabs and unsettled Lend & Borrow people, as short lines. */
async function openItemsLines(): Promise<string[]> {
  const lines: string[] = [];
  for (const t of await loadTabs(true)) {
    const left = Math.max(0, round2(Number(t.amount) - (await tabPaid(t.id))));
    if (left > 0) lines.push(`🛒 ${esc(t.person_or_store)} — ගෙවන්න ${money(left, t.currency)}`);
  }
  for (const { contact, txs } of await loadContacts()) {
    const bal = lbBalance(txs);
    if (Math.abs(bal) >= 0.005) lines.push(`🤝 ${esc(contact.person_name)} — ${lbStatus(bal, lbCurrencyOf(txs))}`);
  }
  return lines;
}

async function hasBudgets(): Promise<boolean> {
  const { count } = await admin.from("budgets").select("id", { count: "exact", head: true }).eq("user_id", USER_ID);
  return (count ?? 0) > 0;
}

async function weeklyMessage(today: string): Promise<string> {
  const from = addDays(today, -6);
  const parts = [await reportSummary(
    `🗓 <b>සතියේ summary</b> · ${shortDate(from)} – ${shortDate(today)}`,
    from, today,
    { from: addDays(today, -13), to: addDays(today, -7), label: "කලින් සතියට" },
  )];
  if (await hasBudgets()) parts.push(await reportBudgets(today));
  const open = await openItemsLines();
  if (open.length) parts.push(`📌 <b>ඉතුරු දේවල්</b>\n${open.join("\n")}`);
  return parts.join("\n\n");
}

async function monthlyMessage(today: string): Promise<string> {
  // Sent on the 1st: report the month that just ended, compared with the one before.
  const firstThis = `${today.slice(0, 7)}-01`;
  const lastPrev = addDays(firstThis, -1);
  const firstPrev = `${lastPrev.slice(0, 7)}-01`;
  const lastBefore = addDays(firstPrev, -1);
  const firstBefore = `${lastBefore.slice(0, 7)}-01`;
  const name = MONTHS_LONG[Number(firstPrev.slice(5, 7)) - 1];
  const parts = [await reportSummary(
    `📅 <b>${name} මාසික report එක</b>`,
    firstPrev, lastPrev,
    { from: firstBefore, to: lastBefore, label: "කලින් මාසෙට" },
  )];
  parts.push(await reportBalances());
  if (today.slice(5, 7) === "01") {
    parts.push(`🎉 <b>${Number(today.slice(0, 4)) - 1} අවුරුද්දේ සාරාංශය</b> app එකේ ලෑස්තියි — Menu → Year in review.`);
  }
  return parts.join("\n\n");
}

/** Bills, debts and Pay Later tabs that are due. Null when nothing is due. */
async function dailyReminders(today: string): Promise<{ text: string; rows: Button[][] } | null> {
  const lines: string[] = [];
  const rows: Button[][] = [];
  // Remind-only bills: a heads-up 3 days before, then every day from the due date until paid or skipped.
  for (const b of await dueBills(today)) {
    const until = Math.round((Date.parse(`${b.next_due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
    if (until > 0 && until !== 3) continue;
    const when = until < 0 ? `දවස් ${-until}ක් පරක්කුයි` : until === 0 ? "අද" : "දවස් 3කින්";
    lines.push(`🧾 ${esc(b.description)} — ${money(Number(b.amount), b.currency)} · ${when}`);
    if (until <= 0) {
      const label = String(b.description).slice(0, 18);
      rows.push([
        { text: `✅ ${label} ගෙව්වා`, callback_data: `bill:p:${b.id}`, style: "success" } as Button,
        { text: "⏭ Skip", callback_data: `bill:s:${b.id}` },
      ]);
    }
  }
  const { data: debts } = await admin
    .from("debts")
    .select("name, remaining_amount, emi_amount, due_date, currency, is_hidden, interest_kind, interest_value")
    .eq("user_id", USER_ID);
  const day = Number(today.slice(8, 10));
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (const d of (debts ?? []) as Tx[]) {
    if (d.is_hidden || Number(d.remaining_amount) <= 0) continue;
    const due = Math.min(Math.max(Number(d.due_date) || 1, 1), 28);
    const until = due >= day ? due - day : daysInMonth - day + due;
    if (![0, 1, 3].includes(until)) continue;
    const interest = !d.interest_kind || !d.interest_value ? 0
      : d.interest_kind === "percentage" ? (Number(d.remaining_amount) * Number(d.interest_value)) / 100
      : Number(d.interest_value);
    const amount = Number(d.emi_amount) + interest;
    const when = until === 0 ? "අද" : until === 1 ? "හෙට" : "දවස් 3කින්";
    lines.push(`💳 ${esc(d.name)} — ${when} ගෙවන්න${amount > 0 ? ` (${money(round2(amount), d.currency)})` : ""}`);
  }
  for (const t of await loadTabs(true)) {
    if (!t.due_date) continue;
    const until = Math.round((Date.parse(`${t.due_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
    const left = Math.max(0, round2(Number(t.amount) - (await tabPaid(t.id))));
    if (left <= 0) continue;
    if ([0, 1, 3].includes(until) || (until < 0 && -until % 7 === 0)) {
      const when = until < 0 ? `දවස් ${-until}ක් පරක්කුයි` : until === 0 ? "අද" : until === 1 ? "හෙට" : "දවස් 3කින්";
      lines.push(`🛒 ${esc(t.person_or_store)} — ${money(left, t.currency)} · ${when}`);
    }
  }
  return lines.length ? { text: `⏰ <b>මතක් කිරීම</b>\n\n${lines.join("\n")}`, rows } : null;
}

// ---------- smart alerts, rate alerts, weekly backup ----------

interface Settings {
  rate_alert_enabled?: boolean; rate_alert_target?: number | null; rate_alert_last_sent?: string | null;
  spending_alerts_enabled?: boolean; backup_weekly?: boolean;
}

async function loadSettings(): Promise<Settings> {
  const { data } = await admin.from("user_settings").select("*").eq("user_id", USER_ID).maybeSingle();
  return (data ?? { spending_alerts_enabled: true, backup_weekly: true }) as Settings;
}

/** Real spending per currency and main category in [from, to]. */
async function spendingByCategory(from: string, to: string) {
  const { data, error } = await admin
    .from("transactions")
    .select("type, amount, currency, category, investment_id, debt_id, is_interest_payment")
    .eq("user_id", USER_ID)
    .gte("date", from)
    .lte("date", to);
  if (error) throw error;
  const out = new Map<string, number>(); // "ILS|Food" -> total
  for (const t of (data ?? []) as Tx[]) {
    if (flowKind(t) !== "spending") continue;
    const key = `${t.currency}|${String(t.category ?? "Other").split(" > ")[0]}`;
    out.set(key, (out.get(key) ?? 0) + Number(t.amount));
  }
  return out;
}

const ALERT_MIN: Record<string, number> = { ILS: 100, LKR: 5000, USD: 30 };

/**
 * Categories where the last 7 days cost clearly more than a usual week
 * (average of the 8 weeks before): at least 40% more and a real amount more.
 * Each category is mentioned at most once per week.
 */
async function spendingAlerts(today: string): Promise<string | null> {
  const settings = await loadSettings();
  if (settings.spending_alerts_enabled === false) return null;
  const now = await spendingByCategory(addDays(today, -6), today);
  const before = await spendingByCategory(addDays(today, -62), addDays(today, -7));
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const weekStart = addDays(today, -dow);
  const { data: sent } = await admin.from("spending_alert_log").select("category").eq("user_id", USER_ID).eq("week_start", weekStart);
  const already = new Set((sent ?? []).map((r: { category: string }) => r.category));
  const hits: { key: string; cur: string; cat: string; now: number; usual: number }[] = [];
  for (const [key, total] of now) {
    const [cur, cat] = key.split("|");
    const usual = (before.get(key) ?? 0) / 8;
    if (usual <= 0 || already.has(key)) continue;
    if (total >= usual * 1.4 && total - usual >= (ALERT_MIN[cur] ?? 100)) hits.push({ key, cur, cat, now: total, usual });
  }
  if (!hits.length) return null;
  hits.sort((a, b) => b.now / b.usual - a.now / a.usual);
  const top = hits.slice(0, 3);
  await admin.from("spending_alert_log").upsert(
    top.map((h) => ({ user_id: USER_ID, category: h.key, week_start: weekStart })),
    { onConflict: "user_id,category,week_start" },
  );
  const lines = top.map((h) =>
    `• <b>${esc(h.cat)}</b>: ${money(round2(h.now), h.cur)} — සාමාන්‍ය සතියට වඩා ${Math.round((h.now / h.usual - 1) * 100)}%ක් වැඩියි (සාමාන්‍යයෙන් ${money(round2(h.usual), h.cur)})`);
  return `👀 <b>පහුගිය දවස් 7 වියදම</b>\n\n${lines.join("\n")}`;
}

/** Fetch today's rates, keep the app's table fresh and a daily history. Returns LKR for 1 ILS. */
async function refreshRates(today: string): Promise<number | null> {
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/LKR");
    const api = await res.json();
    if (api?.result !== "success") return null;
    const rates: Record<string, number> = { LKR: 1 };
    for (const c of ["USD", "EUR", "GBP", "ILS"]) {
      const r = Number(api.rates?.[c]);
      if (r > 0) rates[c] = Math.round((1 / r) * 100) / 100;
    }
    await admin.from("exchange_rates").upsert({ base_currency: "LKR", rates, updated_at: new Date().toISOString() }, { onConflict: "base_currency" });
    if (rates.ILS) await admin.from("exchange_rate_history").upsert({ day: today, ils_lkr: rates.ILS }, { onConflict: "day" });
    return rates.ILS ?? null;
  } catch (e) {
    console.error("rates", e);
    return null;
  }
}

/** "Good time to send money home": the rate reached your target, or the best in 30 days. */
async function rateAlert(today: string): Promise<string | null> {
  const rate = await refreshRates(today);
  const s = await loadSettings();
  if (!rate || !s.rate_alert_enabled || s.rate_alert_last_sent === today) return null;
  const { data: hist } = await admin
    .from("exchange_rate_history")
    .select("day, ils_lkr")
    .gte("day", addDays(today, -30))
    .lt("day", today);
  const past = ((hist ?? []) as { ils_lkr: number }[]).map((h) => Number(h.ils_lkr));
  const best = past.length ? Math.max(...past) : 0;
  const low = past.length ? Math.min(...past) : 0;
  const target = Number(s.rate_alert_target) || 0;
  const hitTarget = target > 0 && rate >= target;
  const isBest = past.length >= 7 && rate > best;
  if (!hitTarget && !isBest) return null;
  await admin.from("user_settings").update({ rate_alert_last_sent: today }).eq("user_id", USER_ID);
  const why = hitTarget ? `ඔබ දාපු ඉලක්කය (Rs. ${target}) ට ආවා` : "දවස් 30ක හොඳම rate එක";
  const lines = [
    `💱 <b>ගෙදරට සල්ලි යවන්න හොඳ වෙලාවක්</b>`,
    ``,
    `අද ₪1 = <b>Rs. ${rate.toFixed(2)}</b> — ${why}.`,
    `₪1,000 යැව්වොත් ≈ Rs. ${Math.round(rate * 1000).toLocaleString("en-US")}`,
  ];
  if (past.length >= 7) lines.push(`දවස් 30: අඩුම Rs. ${low.toFixed(2)} · වැඩිම Rs. ${best.toFixed(2)}`);
  return lines.join("\n");
}

/** Everything that's yours, as one JSON file (the app's Settings → Backup can read the transactions as CSV too). */
const BACKUP_TABLES = [
  "accounts", "transactions", "categories", "budgets", "debts", "recurring_transactions",
  "savings_goals", "savings_goal_contributions", "investments", "investment_contributions",
  "lending_contacts", "lending_transactions", "pay_later", "pay_later_items", "pay_later_payments",
  "trips", "trip_planned_expenses", "projects", "project_phases", "assets", "salary_plans", "user_settings",
];

async function buildBackup(): Promise<{ json: string; csv: string; count: number }> {
  const tables: Record<string, unknown[]> = {};
  for (const t of BACKUP_TABLES) {
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from(t).select("*").eq("user_id", USER_ID).range(from, from + 999);
      if (error) break;
      rows.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    tables[t] = rows;
  }
  const names = new Map((tables.accounts as { id: string; name: string }[]).map((a) => [a.id, a.name]));
  const q = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const txs = (tables.transactions as Tx[]).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const csv = [
    "date,type,amount,currency,category,description,wallet,to_wallet",
    ...txs.map((t) => [t.date, t.type, t.amount, t.currency, t.category, t.description,
      names.get(String(t.account_id)) ?? "", t.to_account_id ? names.get(String(t.to_account_id)) ?? "" : ""].map(q).join(",")),
  ].join("\n");
  const json = JSON.stringify({ app: "WealthFlow", version: 1, exported_at: new Date().toISOString(), tables }, null, 1);
  return { json, csv, count: txs.length };
}

async function sendFile(chatId: number, name: string, content: string, caption?: string) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  if (caption) { form.append("caption", caption); form.append("parse_mode", "HTML"); }
  form.append("document", new Blob([content], { type: name.endsWith(".csv") ? "text/csv" : "application/json" }), name);
  const resp = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: form });
  if (!resp.ok) console.error("sendDocument", resp.status, await resp.text());
  return resp.ok;
}

async function sendBackup(chatId: number, today: string): Promise<boolean> {
  const b = await buildBackup();
  const ok1 = await sendFile(chatId, `wealthflow-backup-${today}.json`, b.json,
    `🗄 <b>සතියේ backup</b> · transactions ${b.count}\nමේ file දෙක Telegram එකේ ආරක්ෂිතව තියෙනවා.`);
  const ok2 = await sendFile(chatId, `wealthflow-transactions-${today}.csv`, b.csv);
  return ok1 && ok2;
}

/** Runs one scheduled job and sends the result to the owner's chat. */
async function runJob(job: string, payload: Record<string, unknown> = {}): Promise<string> {
  const chatId = Number(ALLOWED_CHATS[0]);
  if (!chatId) return "no chat";
  const today = await todayForUser();
  let text: string | null = null;
  let rows: Button[][] = [];
  if (job === "weekly") text = await weeklyMessage(today);
  else if (job === "alerts") text = await spendingAlerts(today);
  else if (job === "rates") text = await rateAlert(today);
  else if (job === "backup") return (await sendBackup(chatId, today)) ? "sent" : "failed";
  else if (job === "monthly") text = await monthlyMessage(today);
  else if (job === "daily") {
    const d = await dailyReminders(today);
    if (d) { text = d.text; rows = d.rows; }
  } else if (job === "request") {
    const v = await requestMessage(String(payload.id ?? ""));
    if (v) { text = v.text; rows = v.rows; }
  } else return "unknown job";
  if (!text) return "nothing to send";
  await tg("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [...rows, [{ text: "☰ Menu", callback_data: "m" }]] },
  });
  if (job === "weekly" && (await loadSettings()).backup_weekly !== false) await sendBackup(chatId, today);
  return "sent";
}

async function lastTransaction(): Promise<Tx | null> {
  const { data, error } = await admin
    .from("transactions")
    .select("*")
    .eq("user_id", USER_ID)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  return ((data ?? []) as Tx[])[0] ?? null;
}

/**
 * Delete the most recent transaction and put the wallet balance(s) back —
 * the reverse of what saving did. The row is removed first, and only the call
 * that actually removed it reverses the balances, so a double tap cannot
 * reverse twice. If a balance update fails the row is restored.
 */
async function undoTransaction(tx: Tx): Promise<boolean> {
  const { data, error } = await admin.from("transactions").delete().eq("id", tx.id).select("id");
  if (error) throw error;
  if (!data || (data as Tx[]).length === 0) return false; // already removed

  const amount = Number(tx.amount);
  const sign = tx.type === "income" ? -1 : 1;
  const restore = async () => {
    const { error: e } = await admin.from("transactions").insert(tx);
    if (e) console.error("could not restore transaction", tx.id, e);
  };
  try {
    await updateBalance(tx.account_id, amount * sign);
  } catch (e) {
    await restore();
    throw e;
  }
  if (tx.type === "transfer" && tx.to_account_id) {
    const credit = amount * (Number(tx.exchange_rate) || 1) - (Number(tx.transfer_charge) || 0);
    try {
      await updateBalance(tx.to_account_id, -credit);
    } catch (e) {
      try { await updateBalance(tx.account_id, -amount * sign); } catch (e2) { console.error("undo failed", e2); }
      await restore();
      throw e;
    }
  }
  return true;
}

// ---------- Pay Later ----------

type Tab = { id: string; person_or_store: string; currency: string; amount: number; is_paid: boolean; due_date: string | null };

const sumAmounts = (rows: Tx[] | null) => round2((rows ?? []).reduce((n, r) => n + Number(r.amount), 0));

async function loadTabs(onlyUnpaid: boolean): Promise<Tab[]> {
  let q = admin
    .from("pay_later")
    .select("id, person_or_store, currency, amount, is_paid, due_date, created_at")
    .eq("user_id", USER_ID);
  if (onlyUnpaid) q = q.eq("is_paid", false);
  const { data, error } = await q.order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Tab[];
}

async function findTab(prefix: string): Promise<Tab | null> {
  return (await loadTabs(false)).find((t) => t.id.startsWith(prefix)) ?? null;
}

async function tabPaid(tabId: string): Promise<number> {
  const { data, error } = await admin.from("pay_later_payments").select("amount").eq("pay_later_id", tabId);
  if (error) throw error;
  return sumAmounts(data as Tx[]);
}

const PL_BACK: Button[][] = [[{ text: BTN_PAYLATER, callback_data: "m:pl" }, { text: BTN_MENU, callback_data: "m" }]];

async function payLaterList(): Promise<{ text: string; rows: Button[][] }> {
  const tabs = await loadTabs(true);
  const rows: Button[][] = [];
  const totals = new Map<string, number>();
  for (const t of tabs) {
    const remaining = Math.max(0, round2(Number(t.amount) - (await tabPaid(t.id))));
    totals.set(t.currency, (totals.get(t.currency) ?? 0) + remaining);
    rows.push([{ text: `${t.person_or_store} — ${money(remaining, t.currency)}`, callback_data: `pl:${t.id.slice(0, 8)}` }]);
  }
  rows.push([{ text: "➕ New tab", callback_data: "pl:new" }], ...BACK);
  const totalLines = [...totals].map(([c, n]) => `ගෙවන්න තියෙන මුළු ගණන ${c}: <b>${money(round2(n), c)}</b>`);
  const body = tabs.length
    ? `${totalLines.join("\n")}\n\nTab එකක් තෝරන්න:`
    : "ගෙවන්න තියෙන tab එකක්වත් නැහැ ✅";
  return { text: `<b>${BTN_PAYLATER}</b>\n\n${body}`, rows };
}

async function payLaterTab(tab: Tab): Promise<{ text: string; rows: Button[][] }> {
  const paid = await tabPaid(tab.id);
  const total = round2(Number(tab.amount));
  const remaining = Math.max(0, round2(total - paid));
  const { data: items, error } = await admin
    .from("pay_later_items")
    .select("description, amount, category, purchased_at, created_at")
    .eq("pay_later_id", tab.id)
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw error;
  const itemLines = ((items ?? []) as Tx[]).map((i) =>
    `${shortDate(i.purchased_at)} · ${money(Number(i.amount))} · ${esc(i.category)}` +
    (i.description ? ` — ${esc(String(i.description).slice(0, 40))}` : ""));
  const id8 = tab.id.slice(0, 8);
  const actions: Button[] = [{ text: "➕ Purchase", callback_data: `pp:${id8}` }];
  if (remaining > 0) actions.push({ text: "💵 Pay", callback_data: `py:${id8}` });
  return {
    text:
      `🛒 <b>${esc(tab.person_or_store)}</b>${tab.is_paid ? " (settled)" : ""}\n\n` +
      `Total: ${money(total, tab.currency)}\nPaid: ${money(paid, tab.currency)}\n` +
      `Remaining: <b>${money(remaining, tab.currency)}</b>` +
      (tab.due_date ? `\nDue: ${shortDate(tab.due_date)}` : "") +
      (itemLines.length ? `\n\nඅන්තිම purchases:\n${itemLines.join("\n")}` : "\n\nතවම purchases නැහැ."),
    rows: [actions, ...PL_BACK],
  };
}

async function createTab(st: State): Promise<Tab> {
  const { data, error } = await admin
    .from("pay_later")
    .insert({ user_id: USER_ID, person_or_store: st.plName, currency: st.currency, amount: 0, description: "" })
    .select("id, person_or_store, currency, amount, is_paid, due_date")
    .single();
  if (error || !data) throw error ?? new Error("insert failed");
  return data as Tab;
}

/** Add a purchase to a tab and refresh the tab total — no wallet is touched, same as the app. */
async function addPurchase(st: State): Promise<void> {
  if (!st.tabId || st.amount == null) throw new Error("incomplete purchase");
  const { error } = await admin.from("pay_later_items").insert({
    pay_later_id: st.tabId,
    user_id: USER_ID,
    description: st.description ?? "",
    amount: round2(st.amount),
    category: st.category ?? "Other",
    purchased_at: await todayForUser(),
  });
  if (error) throw error;
  const { data: items, error: e2 } = await admin.from("pay_later_items").select("amount").eq("pay_later_id", st.tabId);
  if (e2) throw e2;
  const { error: e3 } = await admin.from("pay_later").update({ amount: sumAmounts(items as Tx[]) }).eq("id", st.tabId);
  if (e3) throw e3;
}

/**
 * Record a payment on a tab — the app's rules: when a wallet is chosen the
 * payment becomes one expense per category it pays off (oldest purchases
 * first), the wallet is debited once for the whole payment, and the tab is
 * marked settled when payments cover its total. Anything written before a
 * failure is removed again.
 */
async function addPayment(st: State): Promise<void> {
  if (!st.tabId || st.amount == null) throw new Error("incomplete payment");
  const amount = round2(st.amount);
  const today = await todayForUser();
  const paidBefore = await tabPaid(st.tabId);

  const { data: pay, error } = await admin
    .from("pay_later_payments")
    .insert({ pay_later_id: st.tabId, user_id: USER_ID, amount, note: st.description ?? "", paid_at: today })
    .select("id")
    .single();
  if (error || !pay) throw error ?? new Error("insert failed");

  if (st.accountId) {
    const txIds: string[] = [];
    try {
      const { data: items, error: e1 } = await admin
        .from("pay_later_items")
        .select("amount, category, created_at")
        .eq("pay_later_id", st.tabId)
        .order("created_at", { ascending: true });
      if (e1) throw e1;

      const rangeStart = paidBefore;
      const rangeEnd = paidBefore + amount;
      const byCategory = new Map<string, number>();
      let cursor = 0;
      for (const item of (items ?? []) as Tx[]) {
        const itemStart = cursor;
        const itemEnd = cursor + Number(item.amount);
        cursor = itemEnd;
        const overlap = Math.min(itemEnd, rangeEnd) - Math.max(itemStart, rangeStart);
        if (overlap > 0) byCategory.set(item.category, (byCategory.get(item.category) ?? 0) + overlap);
      }
      const allocated = [...byCategory.values()].reduce((n, v) => n + v, 0);
      if (amount - allocated > 0.004) {
        byCategory.set("Pay Later", (byCategory.get("Pay Later") ?? 0) + (amount - allocated));
      }

      const description = `Pay Later: ${st.plName ?? ""}${st.description ? ` - ${st.description}` : ""}`;
      for (const [category, part] of byCategory) {
        if (part <= 0) continue;
        const { data: tx, error: e2 } = await admin
          .from("transactions")
          .insert({
            user_id: USER_ID,
            account_id: st.accountId,
            type: "expense",
            amount: round2(part),
            currency: st.currency ?? "LKR",
            category,
            description,
            date: today,
          })
          .select("id")
          .single();
        if (e2 || !tx) throw e2 ?? new Error("insert failed");
        txIds.push(tx.id as string);
      }
      await updateBalance(st.accountId, -amount);
    } catch (e) {
      for (const id of txIds) await admin.from("transactions").delete().eq("id", id);
      await admin.from("pay_later_payments").delete().eq("id", pay.id);
      throw e;
    }
  }

  const { data: tab } = await admin.from("pay_later").select("amount").eq("id", st.tabId).maybeSingle();
  const total = Number(tab?.amount ?? 0);
  if (total > 0 && (await tabPaid(st.tabId)) >= total) {
    await admin.from("pay_later").update({ is_paid: true, paid_at: new Date().toISOString() }).eq("id", st.tabId);
  }
}

async function startPayLater(chatId: number, messageId: number, type: "pl_new" | "pl_buy" | "pl_pay", tab?: Tab) {
  const accounts = await loadAccounts();
  const st: State = { step: "pl_name", type };
  if (tab) {
    st.tabId = tab.id;
    st.plName = tab.person_or_store;
    st.currency = tab.currency;
    if (type === "pl_pay") st.remaining = Math.max(0, round2(Number(tab.amount) - (await tabPaid(tab.id))));
  }
  const cats = type === "pl_buy" ? await loadCategories() : [];
  settle(st, accounts);
  await saveSession(chatId, st);
  const v = view(st, accounts, cats);
  await show(chatId, v.text, v.rows, messageId);
}

// ---------- Lend & Borrow ----------

type Contact = { id: string; person_name: string };
type LbTx = { type: LbAction; amount: number; currency: string; base_amount: number | null; description: string; date: string; created_at: string };

const LB_BACK: Button[][] = [[{ text: BTN_LEND, callback_data: "m:lb" }, { text: BTN_MENU, callback_data: "m" }]];

/** Same rules as the app: positive = they owe me, negative = I owe them, in the person's currency. */
function lbBalance(txs: LbTx[]): number {
  return round2(txs.reduce((sum, t) => {
    const a = Number(t.base_amount ?? t.amount);
    return t.type === "lent" || t.type === "repaid_by_me" ? sum + a : sum - a;
  }, 0));
}
/** The currency of the person's first lent/borrowed entry (null for a fresh person). */
function lbCurrencyOf(txs: LbTx[]): string | null {
  const firstFirst = [...txs].sort((a, b) => (a.date + a.created_at).localeCompare(b.date + b.created_at));
  return firstFirst.find((t) => t.type === "lent" || t.type === "borrowed")?.currency ?? null;
}
const lbStatus = (bal: number, cur: string | null) =>
  Math.abs(bal) < 0.005 ? "settled ✅"
    : bal > 0 ? `එයා මට ණය ${money(bal, cur ?? undefined)}`
    : `මම එයාට ණය ${money(-bal, cur ?? undefined)}`;

async function loadContacts(): Promise<{ contact: Contact; txs: LbTx[] }[]> {
  const { data: contacts, error } = await admin
    .from("lending_contacts")
    .select("id, person_name, created_at")
    .eq("user_id", USER_ID)
    .order("created_at", { ascending: false });
  if (error) throw error;
  const { data: txs, error: e2 } = await admin
    .from("lending_transactions")
    .select("contact_id, type, amount, currency, base_amount, description, date, created_at")
    .eq("user_id", USER_ID)
    .order("date", { ascending: false })
    .order("created_at", { ascending: false });
  if (e2) throw e2;
  return ((contacts ?? []) as Contact[]).map((c) => ({
    contact: c,
    txs: ((txs ?? []) as Tx[]).filter((t) => t.contact_id === c.id) as LbTx[],
  }));
}

async function lendList(): Promise<{ text: string; rows: Button[][] }> {
  const all = await loadContacts();
  const rows: Button[][] = [];
  const owedToMe = new Map<string, number>();
  const iOwe = new Map<string, number>();
  for (const { contact, txs } of all) {
    const bal = lbBalance(txs);
    const cur = lbCurrencyOf(txs);
    if (cur && bal > 0) owedToMe.set(cur, (owedToMe.get(cur) ?? 0) + bal);
    if (cur && bal < 0) iOwe.set(cur, (iOwe.get(cur) ?? 0) - bal);
    const tag = Math.abs(bal) < 0.005 ? "✅" : bal > 0 ? `+${money(bal, cur ?? undefined)}` : `−${money(-bal, cur ?? undefined)}`;
    rows.push([{ text: `${contact.person_name} · ${tag}`, callback_data: `lp:${contact.id.slice(0, 8)}` }]);
  }
  rows.push([{ text: "➕ New person", callback_data: "lp:new" }], ...BACK);
  const lines = [
    ...[...owedToMe].map(([c, n]) => `මට ලැබෙන්න තියෙන්නේ (${c}): <b>${money(round2(n), c)}</b>`),
    ...[...iOwe].map(([c, n]) => `මම දෙන්න තියෙන්නේ (${c}): <b>${money(round2(n), c)}</b>`),
  ];
  const body = all.length
    ? `${lines.length ? lines.join("\n") : "ඔක්කොම settled ✅"}\n\n+ = එයා මට ණය · − = මම එයාට ණය\nකෙනෙක් තෝරන්න:`
    : "තවම කවුරුවත් නැහැ.";
  return { text: `<b>${BTN_LEND}</b>\n\n${body}`, rows };
}

async function lendPerson(id8: string): Promise<{ text: string; rows: Button[][] } | null> {
  const hit = (await loadContacts()).find((x) => x.contact.id.startsWith(id8));
  if (!hit) return null;
  const { contact, txs } = hit;
  const bal = lbBalance(txs);
  const cur = lbCurrencyOf(txs);
  const lines = txs.slice(0, 6).map((t) => {
    const label = { lent: "📤 Lent", borrowed: "📥 Borrowed", repaid_to_me: "✅ Repaid to me", repaid_by_me: "💵 I repaid" }[t.type];
    return `${shortDate(t.date)} · ${label} ${money(Number(t.amount), t.currency)}` +
      (t.description ? ` — ${esc(String(t.description).slice(0, 35))}` : "");
  });
  const id = contact.id.slice(0, 8);
  return {
    text:
      `🤝 <b>${esc(contact.person_name)}</b>\n\n${lbStatus(bal, cur)}` +
      (lines.length ? `\n\nඅන්තිම ගනුදෙනු:\n${lines.join("\n")}` : "\n\nතවම ගනුදෙනු නැහැ."),
    rows: [
      [{ text: LB_LABEL.lent, callback_data: `la:${id}:l` }, { text: LB_LABEL.borrowed, callback_data: `la:${id}:b` }],
      [{ text: LB_LABEL.repaid_to_me, callback_data: `la:${id}:t` }, { text: LB_LABEL.repaid_by_me, callback_data: `la:${id}:m` }],
      ...LB_BACK,
    ],
  };
}

async function startLend(chatId: number, messageId: number, id8: string, code: string) {
  const action = ({ l: "lent", b: "borrowed", t: "repaid_to_me", m: "repaid_by_me" } as Record<string, LbAction>)[code];
  const hit = (await loadContacts()).find((x) => x.contact.id.startsWith(id8));
  if (!action || !hit) return show(chatId, "ඒ කෙනාව හොයාගන්න බැරි උනා.", LB_BACK, messageId);
  const bal = lbBalance(hit.txs);
  const owed = action === "repaid_to_me" ? bal : action === "repaid_by_me" ? -bal : 0;
  const st: State = {
    step: "lb_wallet",
    type: "lb_tx",
    contactId: hit.contact.id,
    lbName: hit.contact.person_name,
    lbAction: action,
    lbCurrency: lbCurrencyOf(hit.txs),
    lbOwed: owed > 0.004 ? round2(owed) : undefined,
  };
  const accounts = await loadAccounts();
  settle(st, accounts);
  await saveSession(chatId, st);
  const v = view(st, accounts, []);
  await show(chatId, v.text, v.rows, messageId);
}

async function createContact(st: State): Promise<string> {
  const { data, error } = await admin
    .from("lending_contacts")
    .insert({ user_id: USER_ID, person_name: st.lbName, notes: "" })
    .select("id")
    .single();
  if (error || !data) throw error ?? new Error("insert failed");
  return data.id as string;
}

/**
 * Record a lend/borrow entry the way the app does: the lending row, and when a
 * wallet is chosen, its balance change plus a "Lend & Borrow" transaction in
 * the main ledger. Anything written before a failure is removed again.
 */
async function addLending(st: State, accounts: Account[]): Promise<void> {
  if (!st.contactId || !st.lbAction || st.amount == null) throw new Error("incomplete entry");
  const wallet = accounts.find((a) => a.id === st.accountId);
  const currency = wallet?.currency ?? st.currency ?? st.lbCurrency ?? "LKR";
  const amount = round2(st.amount);
  const cross = st.lbCurrency != null && currency !== st.lbCurrency && st.base != null;
  const date = await todayForUser();

  const { data: row, error } = await admin
    .from("lending_transactions")
    .insert({
      user_id: USER_ID,
      contact_id: st.contactId,
      type: st.lbAction,
      amount,
      currency,
      exchange_rate: cross ? st.base! / amount : null,
      base_amount: cross ? round2(st.base!) : null,
      description: st.description ?? "",
      date,
      account_id: wallet?.id ?? null,
    })
    .select("id")
    .single();
  if (error || !row) throw error ?? new Error("insert failed");
  if (!wallet) return;

  const out = st.lbAction === "lent" || st.lbAction === "repaid_by_me";
  const label = { lent: "Lent", borrowed: "Borrowed", repaid_to_me: "Repaid to me", repaid_by_me: "I repaid" }[st.lbAction];
  let txId: string | null = null;
  try {
    const { data: tx, error: e2 } = await admin
      .from("transactions")
      .insert({
        user_id: USER_ID,
        account_id: wallet.id,
        type: out ? "expense" : "income",
        amount,
        currency,
        category: "Lend & Borrow",
        description: [label, st.lbName, st.description].filter(Boolean).join(" — "),
        date,
      })
      .select("id")
      .single();
    if (e2 || !tx) throw e2 ?? new Error("insert failed");
    txId = tx.id as string;
    await updateBalance(wallet.id, out ? -amount : amount);
  } catch (e) {
    if (txId) await admin.from("transactions").delete().eq("id", txId);
    await admin.from("lending_transactions").delete().eq("id", row.id);
    throw e;
  }
}

async function onMenu(chatId: number, messageId: number, data: string) {
  if (data === "m") return show(chatId, MENU_TEXT, MENU_ROWS, messageId);
  if (data === "m:tr") return startEntry(chatId, "transfer", messageId);

  try {
    if (data === "m:pl") {
      const v = await payLaterList();
      return await show(chatId, v.text, v.rows, messageId);
    }
    if (data === "pl:new") return await startPayLater(chatId, messageId, "pl_new");
    if (data === "m:lb") {
      const v = await lendList();
      return await show(chatId, v.text, v.rows, messageId);
    }
    if (data === "lp:new") {
      const st: State = { step: "lb_name", type: "lb_new" };
      await saveSession(chatId, st);
      const v = view(st, [], []);
      return await show(chatId, v.text, v.rows, messageId);
    }
    if (data.startsWith("lp:")) {
      const v = await lendPerson(data.slice(3));
      if (!v) return await show(chatId, "ඒ කෙනාව හොයාගන්න බැරි උනා.", LB_BACK, messageId);
      return await show(chatId, v.text, v.rows, messageId);
    }
    if (data.startsWith("la:")) {
      const [, id8, code] = data.split(":");
      return await startLend(chatId, messageId, id8, code);
    }
    if (data.startsWith("pl:") || data.startsWith("pp:") || data.startsWith("py:")) {
      const tab = await findTab(data.slice(3));
      if (!tab) return await show(chatId, "ඒ tab එක හොයාගන්න බැරි උනා.", PL_BACK, messageId);
      if (data.startsWith("pp:")) return await startPayLater(chatId, messageId, "pl_buy", tab);
      if (data.startsWith("py:")) return await startPayLater(chatId, messageId, "pl_pay", tab);
      const v = await payLaterTab(tab);
      return await show(chatId, v.text, v.rows, messageId);
    }
    if (data === "m:bal") return await show(chatId, await reportBalances(), BACK, messageId);
    if (data === "m:rec") return await show(chatId, await reportRecent(), BACK, messageId);
    if (data === "m:dr") return await show(chatId, await reportDrafts(), BACK, messageId);

    const today = await todayForUser();
    if (data === "m:day") {
      return await show(chatId, await reportSummary(`📊 <b>Today</b> (${shortDate(today)})`, today, today), BACK, messageId);
    }
    if (data === "m:mon") {
      const title = `📅 <b>This month</b> (1 – ${shortDate(today)})`;
      return await show(chatId, await reportSummary(title, `${today.slice(0, 7)}-01`, today), BACK, messageId);
    }
    if (data === "m:bud") return await show(chatId, await reportBudgets(today), BACK, messageId);

    if (data === "m:undo") {
      const tx = await lastTransaction();
      if (!tx) return await show(chatId, "↩️ <b>Undo last</b>\n\nගනුදෙනු නැහැ.", BACK, messageId);
      const line = txLine(tx, await accountNames());
      if (tx.category === "Lend & Borrow") {
        return await show(
          chatId,
          `↩️ <b>Undo last</b>\n\n${line}\n\nමේක Lend & Borrow ගනුදෙනුවක්. App එකේ Lend & Borrow එකෙන් ඒක delete කරන්න.`,
          BACK,
          messageId,
        );
      }
      if (String(tx.description ?? "").startsWith("Pay Later")) {
        return await show(
          chatId,
          `↩️ <b>Undo last</b>\n\n${line}\n\nමේක Pay Later payment එකක කොටසක්. App එකේ Pay Later එකෙන් ඒ payment එක delete කරන්න.`,
          BACK,
          messageId,
        );
      }
      if (tx.debt_id || tx.investment_id) {
        return await show(
          chatId,
          `↩️ <b>Undo last</b>\n\n${line}\n\nමේක debt/investment එකකට සම්බන්ධයි, ඒ නිසා මෙතනින් undo කරන්න බැහැ. App එකෙන් කරන්න.`,
          BACK,
          messageId,
        );
      }
      return await show(
        chatId,
        `↩️ <b>Undo last</b>\n\n${line}\n\nමේ transaction එක delete කරලා balance එක ආපහු හදන්නද?`,
        [[{ text: "🗑 Delete කරන්න", callback_data: `u:${String(tx.id).slice(0, 8)}`, style: "danger" }], ...BACK],
        messageId,
      );
    }

    if (data.startsWith("u:")) {
      const tx = await lastTransaction();
      // Only ever undo the one that was shown; if something newer exists, stop.
      if (
        !tx || !String(tx.id).startsWith(data.slice(2)) || tx.debt_id || tx.investment_id ||
        String(tx.description ?? "").startsWith("Pay Later") || tx.category === "Lend & Borrow"
      ) {
        return await show(chatId, "↩️ ඒ transaction එක දැන් අන්තිම එක නෙවෙයි, නැත්නම් දැනටමත් delete වෙලා. කිසිම දෙයක් වෙනස් කළේ නැහැ.", BACK, messageId);
      }
      const line = txLine(tx, await accountNames());
      const done = await undoTransaction(tx);
      return await show(
        chatId,
        done ? `✅ <b>Delete උනා</b>, balance එක ආපහු හැදුවා.\n\n${line}` : "↩️ ඒක දැනටමත් delete වෙලා.",
        BACK,
        messageId,
      );
    }
  } catch (e) {
    console.error("menu", data, e);
    await show(chatId, "⚠️ ඒක කරන්න බැරි උනා. ආයෙ උත්සාහ කරන්න.", BACK, messageId);
  }
}

// ---------- update handling ----------

const WELCOME =
  "👋 <b>WealthFlow bot</b>\n\nයට තියෙන බොත්තම් වලින් පටන් ගන්න: " +
  "Expense, Income.\nTransfer, balances, reports, budgets, undo වගේ ඒවා <b>Menu</b> එකේ.\n\n" +
  "⚡ <b>ඉක්මන් ක්‍රමය:</b> කෙලින්ම type කරන්න — <code>1500 dry food</code> හෝ <code>+50000 salary</code>. " +
  "Wallet එකයි category එකයි bot එක තෝරලා, Save කරන්න එක tap එකයි.";

// ---------- quick entry helpers ----------

type RecentTx = { account_id: string; category: string; description: string | null; amount?: number };

async function loadRecent(type: "expense" | "income"): Promise<RecentTx[]> {
  const { data, error } = await admin
    .from("transactions")
    .select("account_id, category, description, amount, created_at")
    .eq("user_id", USER_ID)
    .eq("type", type)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as RecentTx[];
}

/** Up to 3 amounts recently used with this category, newest first. */
function amountHints(recent: (RecentTx & { amount?: number })[], category?: string): number[] {
  if (!category) return [];
  const out: number[] = [];
  for (const t of recent) {
    if (t.category !== category || t.amount == null) continue;
    const a = Number(t.amount);
    if (a > 0 && !out.includes(a)) out.push(a);
    if (out.length === 3) break;
  }
  return out;
}

/** Fill the amount buttons when the next question is the amount. */
async function refreshHints(st: State) {
  if (st.step !== "amount" || (st.type !== "expense" && st.type !== "income")) return;
  st.hints = amountHints(await loadRecent(st.type), st.category);
}

/** The most-used categories among recent entries (up to 4), for the ⭐ row. */
function topCategories(recent: RecentTx[], cats: Category[], kind: string): string[] {
  const valid = new Set<string>();
  for (const c of cats) {
    if (c.kind !== kind && c.kind !== "both") continue;
    if (!c.parent_id) valid.add(c.name);
    else {
      const p = cats.find((x) => x.id === c.parent_id);
      if (p) valid.add(`${p.name} > ${c.name}`);
    }
  }
  const count = new Map<string, number>();
  recent.slice(0, 120).forEach((t) => {
    if (valid.has(t.category)) count.set(t.category, (count.get(t.category) ?? 0) + 1);
  });
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c]) => c);
}

const norm = (s: string) => s.toLowerCase().normalize("NFKC").trim();

/**
 * Guess the category for a typed note: a word that names a subcategory or
 * category first ("dry", "water bill"), then the category most often used for
 * earlier entries whose note shares a word with this one ("keells").
 */
function guessCategory(note: string, cats: Category[], kind: string, recent: RecentTx[]): string | undefined {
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

/** "1,500.50 keells" -> { amount: 1500.5, note: "keells" }; null when there is no amount. */
function splitAmountNote(text: string): { amount: number; note: string } | null {
  const m = text.match(/(\d[\d,]*(?:\.\d{1,2})?)/);
  if (!m) return null;
  const amount = Number(m[1].replace(/,/g, ""));
  if (!isFinite(amount) || amount <= 0) return null;
  const note = text
    .replace(m[0], " ")
    .replace(/\b(lkr|rs\.?|ils|nis|usd)\b/gi, " ")
    .replace(/^[\s+-]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  return { amount, note };
}

const INCOME_HINT = /^\s*\+|\b(salary|income|received|refund|bonus|advance|ot|cashback)\b|පඩිය|ලැබුණා/i;

/** Typed "1500 dry food" with nothing in progress: build the whole entry and show one card. */
async function quickEntry(chatId: number, text: string, userMsgId?: number) {
  const parsed = splitAmountNote(text);
  if (!parsed) return false;
  const accounts = await loadAccounts();
  if (!accounts.length) return false;
  const type: "expense" | "income" = INCOME_HINT.test(text) ? "income" : "expense";
  const [cats, recent] = await Promise.all([loadCategories(), loadRecent(type)]);
  const lastWallet = recent.find((t) => accounts.some((a) => a.id === t.account_id))?.account_id;
  const st: State = {
    step: "confirm",
    type,
    quick: true,
    amount: parsed.amount,
    description: parsed.note,
    accountId: lastWallet ?? (accounts.length === 1 ? accounts[0].id : undefined),
    category: guessCategory(parsed.note, cats, type, recent),
    recent: topCategories(recent, cats, type),
  };
  settle(st, accounts);
  const prev = await loadSession(chatId);
  if (prev?.msgId) await drop(chatId, prev.msgId);
  const v = view(st, accounts, cats);
  st.msgId = await show(chatId, v.text, v.rows);
  if (st.msgId) await drop(chatId, userMsgId);
  await saveSession(chatId, st);
  return true;
}

async function startEntry(chatId: number, type: TxType, messageId?: number) {
  const accounts = await loadAccounts();
  if (accounts.length === 0) {
    await sendMenu(chatId, "WealthFlow එකේ තවම wallet එකක් නැහැ. මුලින් app එකේ Accounts වල එකක් හදන්න.");
    return;
  }
  if (type === "transfer" && accounts.length < 2) {
    await sendMenu(chatId, "Transfer එකකට wallet දෙකක්වත් ඕන.");
    return;
  }
  const cats = type === "transfer" ? [] : await loadCategories();
  const st: State = { step: "wallet", type };
  if (type !== "transfer") {
    const recent = await loadRecent(type);
    st.recent = topCategories(recent, cats, type);
    // Short flow: start with the wallet used last for this kind of entry
    // (changeable from the category screen and the card); the note is optional.
    st.quick = true;
    const last = recent.find((t) => accounts.some((a) => a.id === t.account_id))?.account_id;
    if (last) {
      st.accountId = last;
      accounts.sort((a, b) => (a.id === last ? -1 : b.id === last ? 1 : 0));
    }
  }
  settle(st, accounts);
  // One entry, one message: an unfinished entry's panel is replaced.
  const prev = messageId ? null : await loadSession(chatId);
  if (prev?.msgId) await drop(chatId, prev.msgId);
  const v = view(st, accounts, cats);
  st.msgId = await show(chatId, v.text, v.rows, messageId);
  await saveSession(chatId, st);
}

async function onText(chatId: number, text: string, userMsgId?: number) {
  const t = text.trim();
  const cmd = t.split(/\s+/)[0].toLowerCase().replace(/@\w+$/, "");

  if (cmd === "/start" || cmd === "/help") {
    await clearSession(chatId);
    await sendMenu(chatId, WELCOME);
    return;
  }
  if (cmd === "/cancel") {
    await clearSession(chatId);
    await sendMenu(chatId, "අත්හැරියා ✅");
    return;
  }
  if (t === BTN_EXPENSE || cmd === "/expense") { await drop(chatId, userMsgId); return startEntry(chatId, "expense"); }
  if (t === BTN_INCOME || cmd === "/income") { await drop(chatId, userMsgId); return startEntry(chatId, "income"); }
  if (t === BTN_TRANSFER || cmd === "/transfer") return startEntry(chatId, "transfer");
  if (t === BTN_MENU || cmd === "/menu") return show(chatId, MENU_TEXT, MENU_ROWS);

  // Otherwise the text is an answer to "type the amount" / "type a note".
  const st = await loadSession(chatId);
  if (!st || !["amount", "received", "note", "newcat_name", "pl_name", "lb_name", "lb_base"].includes(st.step)) {
    if (!t.startsWith("/") && (await quickEntry(chatId, t, userMsgId))) return;
    await sendMenu(
      chatId,
      "යට බොත්තමකින් පටන් ගන්න (Expense, Income, Menu), නැත්නම් කෙලින්ම type කරන්න: <code>1500 dry food</code>",
    );
    return;
  }

  const cats = st.type === "transfer" ? [] : await loadCategories();

  if (st.step === "note") {
    st.description = t.slice(0, 200);
    delete st.wantNote;
  } else if (st.step === "pl_name") {
    if (t.startsWith("/")) return;
    st.plName = t.replace(/\s+/g, " ").slice(0, 60);
  } else if (st.step === "lb_name") {
    if (t.startsWith("/")) return;
    st.lbName = t.replace(/\s+/g, " ").slice(0, 60);
  } else if (st.step === "newcat_name") {
    const name = t.replace(/\s+/g, " ").trim();
    if (!name || name.startsWith("/") || name.includes(">")) {
      await tg("sendMessage", {
        chat_id: chatId,
        text: "ඒ නම පාවිච්චි කරන්න බැහැ. '>' හෝ '/' නැති කෙටි නමක් එවන්න, උදා: Fuel",
      });
      return;
    }
    try {
      st.category = await addCategory(st, name, cats);
      delete st.newParentId;
      st.step = "category";
    } catch (e) {
      console.error("addCategory", e);
      await tg("sendMessage", {
        chat_id: chatId,
        text: "⚠️ Category එක හදන්න බැරි උනා. ආයෙ නම එවන්න, නැත්නම් Back එබුවා.",
      });
      return;
    }
  } else {
    const n = parseAmount(t);
    if (n == null) {
      await tg("sendMessage", {
        chat_id: chatId,
        text: "ඒක මුදලක් විදියට කියවන්න බැරි උනා. ඉලක්කම් විතරක් එවන්න, උදා: 1500",
      });
      return;
    }
    if (st.type === "pl_pay" && st.remaining != null && n > st.remaining + 0.004) {
      await tg("sendMessage", {
        chat_id: chatId,
        text: `ඒක ඉතිරියට වඩා වැඩියි. ගෙවන්න තියෙන්නේ ${money(st.remaining, st.currency)} විතරයි. ආයෙ මුදල එවන්න.`,
      });
      return;
    }
    delete st.typed;
    if (st.step === "amount") {
      st.amount = n;
      // "1500 keells" answers the note question too.
      const extra = splitAmountNote(t)?.note;
      if (extra && st.description == null) st.description = extra.slice(0, 200);
    } else if (st.step === "lb_base") st.base = n;
    else st.received = n;
  }

  const accounts = await loadAccounts();
  settle(st, accounts);
  await refreshHints(st);
  const v = view(st, accounts, cats);
  // Answer typed into the chat: update the entry's own message and remove the typed one.
  st.msgId = await show(chatId, v.text, v.rows, st.msgId);
  if (st.msgId) await drop(chatId, userMsgId);
  await saveSession(chatId, st);
}

async function onCallback(chatId: number, messageId: number, data: string) {
  if (data === "x") {
    await clearSession(chatId);
    await tg("editMessageText", { chat_id: chatId, message_id: messageId, text: "❌ අත්හැරියා." });
    return;
  }
  if (data === "go:e" || data === "go:i") {
    await startEntry(chatId, data === "go:e" ? "expense" : "income", messageId);
    return;
  }
  if (data.startsWith("bill:")) {
    const [, action, id] = data.split(":");
    await onBill(chatId, messageId, action, id);
    return;
  }
  if (data.startsWith("rq:")) {
    await onRequest(chatId, messageId, data);
    return;
  }
  // Menu screens and undo do not belong to an entry in progress.
  if (
    data === "m" || data.startsWith("m:") || data.startsWith("u:") ||
    data.startsWith("pl:") || data.startsWith("pp:") || data.startsWith("py:") ||
    data.startsWith("lp:") || data.startsWith("la:")
  ) {
    await onMenu(chatId, messageId, data);
    return;
  }

  const st = await loadSession(chatId);
  if (!st) {
    await tg("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: "මේ entry එක කල් ඉකුත් වෙලා හෝ දැනටමත් save වෙලා. යට බොත්තමකින් අලුතින් පටන් ගන්න.",
    });
    return;
  }

  // Number pad: digits only update the screen; OK sets the amount.
  if (data.startsWith("kp:") && ["amount", "received", "lb_base"].includes(st.step)) {
    const key = data.slice(3);
    let typed = st.typed ?? "";
    if (key === "del") typed = typed.slice(0, -1);
    else if (key === ".") { if (!typed.includes(".")) typed = (typed || "0") + "."; }
    else if (key !== "ok") {
      const dec = typed.split(".")[1];
      if ((dec && dec.length >= 2) || typed.replace(".", "").length >= 12) return;
      typed = typed === "" || typed === "0" ? key.replace(/^0+/, "") || "0" : typed + key;
    }
    if (key !== "ok") {
      st.typed = typed;
      await saveSession(chatId, st);
      const accs = await loadAccounts();
      const v = view(st, accs, []);
      await show(chatId, v.text, v.rows, messageId);
      return;
    }
  }

  const accounts = await loadAccounts();
  const cats = st.type === "transfer" ? [] : await loadCategories();

  if (data === "ok") {
    if (st.step !== "confirm") return;
    // Clear first so a double tap cannot save the same transaction twice.
    await clearSession(chatId);
    const summary = view({ ...st, step: "confirm" }, accounts, cats).text.replace(/\n\nSave කරන්නද\?$/, "");
    try {
      if (st.type === "pl_new") st.tabId = (await createTab(st)).id;
      else if (st.type === "pl_buy") await addPurchase(st);
      else if (st.type === "pl_pay") await addPayment(st);
      else if (st.type === "lb_new") st.contactId = await createContact(st);
      else if (st.type === "lb_tx") await addLending(st, accounts);
      else await postTransaction(st, accounts);
    } catch (e) {
      console.error("postTransaction", e);
      await tg("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: "⚠️ Save කරන්න බැරි උනා, කිසිම දෙයක් වෙනස් වෙලා නැහැ. ආයෙ උත්සාහ කරන්න.",
      });
      return;
    }
    if (st.contactId) {
      // Lend & Borrow: show the person (with their action buttons) under the receipt.
      const v = await lendPerson(st.contactId.slice(0, 8));
      await show(chatId, `✅ <b>Save උනා</b>\n\n${summary}`, [], messageId);
      if (v) await show(chatId, v.text, v.rows);
      return;
    }
    if (st.tabId) {
      // Pay Later: offer a way straight back to the tab.
      await show(
        chatId,
        `✅ <b>Save උනා</b>\n\n${summary}`,
        [[{ text: "🛒 Tab එක බලන්න", callback_data: `pl:${st.tabId.slice(0, 8)}` }], ...PL_BACK],
        messageId,
      );
      return;
    }
    // Keep going in the same message: start the next entry from here.
    await show(chatId, `✅ <b>Save උනා</b>\n\n${summary}`, [[
      { text: "💸 තව Expense", callback_data: "go:e", style: "primary" },
      { text: "💰 Income", callback_data: "go:i" },
      { text: "☰ Menu", callback_data: "m" },
    ]], messageId);
    return;
  }

  // Each button only counts on the step it belongs to, so an old message's
  // buttons cannot change a later step.
  if (data.startsWith("a:") && st.step === "wallet") {
    const acc = accounts.find((a) => a.id.startsWith(data.slice(2)));
    if (acc) st.accountId = acc.id;
  } else if (data.startsWith("d:") && st.step === "to") {
    const acc = accounts.find((a) => a.id.startsWith(data.slice(2)) && a.id !== st.accountId);
    if (acc) st.toAccountId = acc.id;
  } else if (data.startsWith("k:") && st.step === "category") {
    const parent = cats.find((c) => !c.parent_id && c.id.startsWith(data.slice(2)));
    if (!parent) return;
    if (cats.some((c) => c.parent_id === parent.id)) st.browse = parent.id; // open its subcategories
    else st.category = parent.name;
  } else if (data === "g" && st.step === "category" && st.browse) {
    const parent = cats.find((c) => c.id === st.browse);
    if (!parent) return;
    st.category = parent.name;
    delete st.browse;
  } else if (data === "bk" && st.step === "category" && st.browse) {
    delete st.browse;
  } else if (data.startsWith("s:") && st.step === "category") {
    const child = cats.find((c) => c.parent_id && c.id.startsWith(data.slice(2)));
    const parent = child ? cats.find((c) => c.id === child.parent_id) : undefined;
    if (child && parent) { st.category = `${parent.name} > ${child.name}`; delete st.browse; }
  } else if (data.startsWith("f:") && st.step === "category") {
    st.category = data.slice(2);
  } else if (data === "nc" && st.step === "category") {
    st.step = "newcat_where";
  } else if (data.startsWith("np:") && st.step === "newcat_where") {
    const p = data.slice(3);
    const parent = p ? cats.find((c) => !c.parent_id && c.id.startsWith(p)) : undefined;
    if (p && !parent) return;
    st.newParentId = parent?.id ?? "";
    st.step = "newcat_name";
  } else if (data === "bk" && st.step === "newcat_where") {
    st.step = "category";
  } else if (data === "bk" && st.step === "newcat_name") {
    delete st.newParentId;
    st.step = "newcat_where";
  } else if (data.startsWith("pc:") && st.step === "pl_cur") {
    const cur = data.slice(3);
    if (!accounts.some((a) => a.currency === cur)) return;
    st.currency = cur;
  } else if (data === "pf" && st.step === "amount" && st.type === "pl_pay" && (st.remaining ?? 0) > 0) {
    st.amount = st.remaining;
  } else if (data === "w:none" && st.step === "pl_wallet") {
    st.noWallet = true;
  } else if (data.startsWith("w:") && st.step === "pl_wallet") {
    const acc = accounts.find((a) => a.id.startsWith(data.slice(2)) && a.currency === st.currency);
    if (!acc) return;
    st.accountId = acc.id;
  } else if (data.startsWith("r:") && st.step === "category") {
    const c = st.recent?.[Number(data.slice(2))];
    if (!c) return;
    st.category = c;
  } else if (data === "ct" && st.step === "confirm" && st.quick && (st.type === "expense" || st.type === "income")) {
    st.type = st.type === "expense" ? "income" : "expense";
    const recent = await loadRecent(st.type);
    st.recent = topCategories(recent, cats, st.type);
    st.category = guessCategory(st.description ?? "", cats, st.type, recent);
  } else if (data === "cw" && (st.step === "confirm" || st.step === "category") && st.quick) {
    delete st.accountId;
  } else if (data === "cc" && st.step === "confirm" && st.quick) {
    delete st.category;
    st.step = "category";
  } else if (data === "lw:none" && st.step === "lb_wallet") {
    st.noWallet = true;
  } else if (data.startsWith("lw:") && st.step === "lb_wallet") {
    const acc = accounts.find((a) => a.id.startsWith(data.slice(3)));
    if (!acc) return;
    st.accountId = acc.id;
    st.currency = acc.currency;
  } else if (data.startsWith("lc:") && st.step === "lb_cur") {
    const cur = data.slice(3);
    if (!accounts.some((a) => a.currency === cur)) return;
    st.currency = cur;
  } else if (data === "lf" && st.step === "amount" && st.type === "lb_tx" && (st.lbOwed ?? 0) > 0) {
    st.amount = st.lbOwed;
  } else if (data === "n" && st.step === "note") {
    if (st.wantNote) delete st.wantNote; // back to the card, note unchanged
    else st.description = "";
  } else if (data === "cn" && st.step === "confirm" && st.quick) {
    st.wantNote = true;
  } else if (data === "kp:ok" && ["amount", "received", "lb_base"].includes(st.step)) {
    const n = Number(st.typed);
    if (!isFinite(n) || n <= 0) return;
    if (st.type === "pl_pay" && st.step === "amount" && st.remaining != null && n > st.remaining + 0.004) {
      st.typed = "";
      await saveSession(chatId, st);
      const v = view(st, accounts, cats);
      await show(chatId, `${v.text}\n\n⚠️ ඉතිරිය ${money(st.remaining, st.currency)} විතරයි.`, v.rows, messageId);
      return;
    }
    if (st.step === "amount") st.amount = round2(n);
    else if (st.step === "lb_base") st.base = round2(n);
    else st.received = round2(n);
    delete st.typed;
  } else if (data.startsWith("am:") && st.step === "amount") {
    const h = st.hints?.[Number(data.slice(3))];
    if (h == null) return;
    st.amount = h;
  } else {
    return; // a button from an earlier step — ignore it
  }

  settle(st, accounts);
  await refreshHints(st);
  st.msgId = messageId;
  await saveSession(chatId, st);
  const v = view(st, accounts, cats);
  await show(chatId, v.text, v.rows, messageId);
}

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw Telegram update
async function handle(update: any) {
  const msg = update.message;
  const cb = update.callback_query;
  const chat = msg?.chat ?? cb?.message?.chat;
  if (!chat || chat.type !== "private") return;
  const chatId: number = chat.id;

  if (!ALLOWED_CHATS.includes(String(chatId))) {
    if (cb) await tg("answerCallbackQuery", { callback_query_id: cb.id });
    if (msg) {
      await tg("sendMessage", {
        chat_id: chatId,
        parse_mode: "HTML",
        text:
          "🚫 මේ bot එක පෞද්ගලිකයි.\nඔබේ chat id: <code>" + chatId +
          "</code>\n(මේ අංකය TELEGRAM_ALLOWED_CHAT_ID secret එකට දාන්න.)",
      });
    }
    return;
  }

  if (cb) {
    await tg("answerCallbackQuery", { callback_query_id: cb.id });
    if (cb.message?.message_id && typeof cb.data === "string") {
      await onCallback(chatId, cb.message.message_id, cb.data);
    }
    return;
  }

  if (msg?.voice?.file_id) {
    await onVoice(chatId, String(msg.voice.file_id), msg.message_id);
    return;
  }

  if (msg && typeof msg.text === "string") {
    if (msg.text.trim().toLowerCase().startsWith("/id")) {
      await tg("sendMessage", {
        chat_id: chatId, parse_mode: "HTML", text: `chat id: <code>${chatId}</code>`,
      });
      return;
    }
    await onText(chatId, msg.text, msg.message_id);
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");

  // Scheduled jobs (pg_cron) authenticate with the shared secret kept in Supabase Vault.
  const cronHeader = req.headers.get("x-cron-secret");
  if (cronHeader !== null) {
    const { data: cronSecret } = await admin.rpc("app_secret", { _name: "wf_cron_secret" });
    if (!cronSecret || !safeEqual(cronHeader, String(cronSecret))) return new Response("unauthorized", { status: 401 });
    let job = "";
    let payload: Record<string, unknown> = {};
    try { payload = (await req.json()) ?? {}; job = String(payload.job ?? ""); } catch { /* empty body */ }
    try {
      return new Response(JSON.stringify({ job, result: await runJob(job, payload) }), { headers: { "Content-Type": "application/json" } });
    } catch (e) {
      console.error("telegram-bot job error", job, e);
      return new Response(JSON.stringify({ job, error: String(e) }), { status: 500 });
    }
  }

  if (!BOT_TOKEN || !WEBHOOK_SECRET || !USER_ID) {
    console.error("telegram-bot is missing required secrets");
    return new Response("not configured", { status: 500 });
  }
  const secret = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!safeEqual(secret, WEBHOOK_SECRET)) return new Response("unauthorized", { status: 401 });

  let update;
  try { update = await req.json(); } catch { return new Response("ok"); }

  try {
    await handle(update);
  } catch (e) {
    console.error("telegram-bot error", e);
  }
  return new Response("ok"); // always 200 so Telegram does not keep retrying
});
