import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Tables, TablesInsert } from "@/integrations/supabase/types";

export type Asset = Tables<"assets">;
export const ASSET_KINDS = [
  { value: "land", label: "Land", emoji: "🌳" },
  { value: "house", label: "House", emoji: "🏠" },
  { value: "vehicle", label: "Vehicle", emoji: "🏍️" },
  { value: "gold", label: "Gold & jewellery", emoji: "💍" },
  { value: "other", label: "Other", emoji: "📦" },
] as const;

export function useAssets() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["assets", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("assets").select("*").eq("user_id", user!.id).order("created_at");
      if (error) throw error;
      return data as Asset[];
    },
  });
}

export function useSaveAsset() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (a: Omit<TablesInsert<"assets">, "user_id"> & { id?: string }) => {
      const row = { ...a, user_id: user!.id, updated_at: new Date().toISOString() };
      const { error } = a.id
        ? await supabase.from("assets").update(row).eq("id", a.id)
        : await supabase.from("assets").insert(row);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["assets"] }),
  });
}

export function useDeleteAsset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("assets").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["assets"] }),
  });
}
