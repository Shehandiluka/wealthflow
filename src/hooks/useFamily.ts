import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Tables } from "@/integrations/supabase/types";
import { applyTransactionBalance, type Transaction } from "@/hooks/useTransactions";
import { toLocalISODate } from "@/lib/utils";

export type FamilyMember = Tables<"family_members">;
export type ExpenseRequest = Tables<"expense_requests">;

/** Invites I sent (I'm the owner) and memberships I have (someone invited me). */
export function useFamily() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["family", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("family_members").select("*").order("created_at");
      if (error) throw error;
      const rows = data ?? [];
      return {
        members: rows.filter((r) => r.owner_id === user!.id),
        memberships: rows.filter((r) => r.member_user_id === user!.id && r.owner_id !== user!.id),
      };
    },
  });
}

export function useRequests() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["expense-requests", user?.id],
    enabled: !!user,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("expense_requests").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      const rows = data ?? [];
      return {
        incoming: rows.filter((r) => r.owner_id === user!.id),
        mine: rows.filter((r) => r.requester_id === user!.id && r.owner_id !== user!.id),
      };
    },
  });
}

const useInvalidate = () => {
  const qc = useQueryClient();
  return () => {
    for (const k of ["family", "expense-requests", "transactions", "accounts"]) qc.invalidateQueries({ queryKey: [k] });
  };
};

export function useInviteMember() {
  const done = useInvalidate();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (m: { member_email: string; display_name: string; default_category: string; owner_name: string }) => {
      const { error } = await supabase.from("family_members").insert({ ...m, member_email: m.member_email.trim().toLowerCase(), owner_id: user!.id });
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useUpdateMember() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async ({ id, ...patch }: { id: string; display_name?: string; default_category?: string; monthly_allowance?: number | null; allowance_currency?: string }) => {
      const { error } = await supabase.from("family_members").update(patch).eq("id", id);
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useRemoveMember() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("family_members").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useCreateRequest() {
  const done = useInvalidate();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (r: { membership: FamilyMember; amount: number; currency: string; description: string; needed_by: string | null }) => {
      const { error } = await supabase.from("expense_requests").insert({
        owner_id: r.membership.owner_id,
        member_id: r.membership.id,
        requester_id: user!.id,
        amount: r.amount,
        currency: r.currency,
        description: r.description,
        needed_by: r.needed_by,
      });
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useCancelRequest() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("expense_requests").update({ status: "cancelled" }).eq("id", id).eq("status", "pending");
      if (error) throw error;
    },
    onSuccess: done,
  });
}

/**
 * Approve: the money leaves my wallet as a normal expense (same balance rules
 * as any entry) and the request is marked approved with a link to it. The
 * request is claimed first so it can't be approved twice (app + Telegram).
 */
export function useApproveRequest() {
  const done = useInvalidate();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (a: { request: ExpenseRequest; member: FamilyMember | undefined; accountId: string; currency: string; amount: number; category: string; note: string }) => {
      const now = new Date().toISOString();
      const { data: claimed, error: e1 } = await supabase
        .from("expense_requests")
        .update({ status: "approved", decided_at: now, account_id: a.accountId, approved_amount: a.amount, approved_currency: a.currency, owner_note: a.note })
        .eq("id", a.request.id)
        .eq("status", "pending")
        .select();
      if (e1) throw e1;
      if (!claimed?.length) throw new Error("This request was already handled.");
      try {
        const { data: tx, error } = await supabase
          .from("transactions")
          .insert({
            user_id: user!.id,
            account_id: a.accountId,
            type: "expense",
            amount: a.amount,
            currency: a.currency,
            category: a.category,
            description: `${a.member?.display_name ?? "Family"}: ${a.request.description}`,
            date: toLocalISODate(new Date()),
          })
          .select()
          .single();
        if (error) throw error;
        await applyTransactionBalance(tx as Transaction);
        await supabase.from("expense_requests").update({ transaction_id: tx.id }).eq("id", a.request.id);
      } catch (err) {
        await supabase.from("expense_requests").update({ status: "pending", decided_at: null, account_id: null, approved_amount: null, approved_currency: null }).eq("id", a.request.id);
        throw err;
      }
    },
    onSuccess: done,
  });
}

export function useRejectRequest() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async ({ id, note }: { id: string; note: string }) => {
      const { error } = await supabase
        .from("expense_requests")
        .update({ status: "rejected", decided_at: new Date().toISOString(), owner_note: note })
        .eq("id", id)
        .eq("status", "pending");
      if (error) throw error;
    },
    onSuccess: done,
  });
}

/** Link any invites sent to my sign-in email to my account (runs once after sign-in). */
export async function claimFamilyInvites() {
  const { data } = await supabase.rpc("claim_family_invites");
  return Number(data ?? 0);
}

/**
 * How much of a member's monthly allowance is used: requests approved this
 * calendar month, counted in the allowance currency.
 */
export function allowanceStatus(member: FamilyMember, requests: ExpenseRequest[], now = new Date()) {
  const limit = member.monthly_allowance == null ? null : Number(member.monthly_allowance);
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const cur = member.allowance_currency || "LKR";
  let used = 0;
  for (const r of requests) {
    if (r.member_id !== member.id || r.status !== "approved" || !r.decided_at) continue;
    const d = new Date(r.decided_at);
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    if (m !== month) continue;
    if (r.approved_currency === cur && r.approved_amount != null) used += Number(r.approved_amount);
    else if (r.currency === cur) used += Number(r.amount);
  }
  return { limit, used: Math.round(used * 100) / 100, left: limit == null ? null : Math.round((limit - used) * 100) / 100, currency: cur };
}
