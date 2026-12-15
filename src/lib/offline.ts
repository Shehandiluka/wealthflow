// Offline queue for new transactions.
// When the phone has no signal, a new transaction is kept in localStorage and
// pushed to Supabase (with its balance effect) as soon as the app is online.
// Only *new* transactions are queued; edits/deletes still need a connection.

import type { TablesInsert } from "@/integrations/supabase/types";

export const OFFLINE_QUEUE_KEY = "wf-offline-queue";
export const QUERY_CACHE_KEY = "wf-cache";
const EVENT = "wf-offline-queue-changed";

export type QueuedTransaction = TablesInsert<"transactions"> & { id: string; user_id: string };

export function readQueue(userId?: string): QueuedTransaction[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    const list = raw ? (JSON.parse(raw) as QueuedTransaction[]) : [];
    return Array.isArray(list) ? list.filter((q) => !userId || q.user_id === userId) : [];
  } catch {
    return [];
  }
}

function writeQueue(list: QueuedTransaction[]) {
  try {
    if (list.length) localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(list));
    else localStorage.removeItem(OFFLINE_QUEUE_KEY);
  } catch {
    /* storage full / private mode — nothing we can do */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function enqueue(tx: QueuedTransaction) {
  writeQueue([...readQueue().filter((q) => q.id !== tx.id), tx]);
}

export function dequeue(id: string) {
  writeQueue(readQueue().filter((q) => q.id !== id));
}

export function onQueueChange(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function isOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** True when an error came from the network rather than from the database. */
export function isNetworkError(err: unknown): boolean {
  if (isOffline()) return true;
  const msg = String((err as { message?: string })?.message ?? err ?? "").toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("network") ||
    msg.includes("load failed") ||
    msg.includes("fetch failed") ||
    msg.includes("timeout")
  );
}

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}
