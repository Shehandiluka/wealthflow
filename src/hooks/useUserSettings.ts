import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Tables, TablesUpdate } from "@/integrations/supabase/types";

export type UserSettings = Tables<"user_settings">;

export const DEFAULT_SETTINGS: Omit<UserSettings, "user_id" | "updated_at"> = {
  roundup_enabled: false,
  roundup_step: 10,
  roundup_goal_id: null,
  rate_alert_enabled: false,
  rate_alert_target: null,
  rate_alert_last_sent: null,
  spending_alerts_enabled: true,
  backup_weekly: true,
};

export function useUserSettings() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["user_settings", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("user_settings").select("*").eq("user_id", user!.id).maybeSingle();
      if (error) throw error;
      return (data ?? { ...DEFAULT_SETTINGS, user_id: user!.id, updated_at: "" }) as UserSettings;
    },
  });
}

export function useSaveUserSettings() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (patch: Omit<TablesUpdate<"user_settings">, "user_id">) => {
      const { error } = await supabase
        .from("user_settings")
        .upsert({ ...patch, user_id: user!.id, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
      if (error) throw error;
    },
    onMutate: async (patch) => {
      const key = ["user_settings", user?.id];
      const prev = qc.getQueryData<UserSettings>(key);
      if (prev) qc.setQueryData(key, { ...prev, ...patch });
      return { prev };
    },
    onError: (_e, _p, ctx) => {
      if (ctx?.prev) qc.setQueryData(["user_settings", user?.id], ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["user_settings"] }),
  });
}
