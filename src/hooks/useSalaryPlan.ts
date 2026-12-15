import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Json } from "@/integrations/supabase/types";

export type PlanStepKind = "transfer" | "goal" | "debt" | "expense";

export interface PlanStep {
  id: string;
  label: string;
  kind: PlanStepKind;
  /** Wallet the money comes out of; empty → the plan's salary wallet. */
  from_account_id?: string;
  /** "percent" = % of the salary amount (only for steps paid from the salary wallet). */
  mode: "fixed" | "percent";
  amount: number;
  to_account_id?: string; // transfer
  goal_id?: string; // goal
  debt_id?: string; // debt (principal payment)
  category?: string; // expense
}

export interface SalaryPlan {
  id: string;
  name: string;
  source_account_id: string | null;
  steps: PlanStep[];
  last_run_at: string | null;
}

export function useSalaryPlan() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["salary-plan", user?.id],
    enabled: !!user,
    queryFn: async (): Promise<SalaryPlan | null> => {
      const { data, error } = await supabase
        .from("salary_plans")
        .select("*")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return { ...data, steps: (Array.isArray(data.steps) ? data.steps : []) as unknown as PlanStep[] };
    },
  });
}

export function useSaveSalaryPlan() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (plan: { id?: string; name: string; source_account_id: string | null; steps: PlanStep[]; last_run_at?: string | null }) => {
      const row = {
        user_id: user!.id,
        name: plan.name,
        source_account_id: plan.source_account_id,
        steps: plan.steps as unknown as Json,
        updated_at: new Date().toISOString(),
        ...(plan.last_run_at !== undefined ? { last_run_at: plan.last_run_at } : {}),
      };
      const q = plan.id
        ? supabase.from("salary_plans").update(row).eq("id", plan.id)
        : supabase.from("salary_plans").insert(row);
      const { error } = await q;
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["salary-plan"] }),
  });
}

/** Amount for a step, given the salary that came in. */
export function stepAmount(step: PlanStep, salary: number): number {
  const raw = step.mode === "percent" ? (salary * step.amount) / 100 : step.amount;
  return Math.round(raw * 100) / 100;
}
