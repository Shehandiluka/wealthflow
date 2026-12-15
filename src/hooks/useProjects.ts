import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Tables } from "@/integrations/supabase/types";

export type Project = Tables<"projects">;
export type ProjectPhase = Tables<"project_phases">;

export function useProjects() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["projects", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const [p, ph] = await Promise.all([
        supabase.from("projects").select("*").order("created_at", { ascending: false }),
        supabase.from("project_phases").select("*").order("sort_order").order("created_at"),
      ]);
      if (p.error) throw p.error;
      if (ph.error) throw ph.error;
      return { projects: p.data ?? [], phases: ph.data ?? [] };
    },
  });
}

const useDone = () => {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["projects"] });
    qc.invalidateQueries({ queryKey: ["transactions"] });
  };
};

export function useSaveProject() {
  const done = useDone();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (p: Partial<Project> & { name: string }) => {
      const row = { ...p, user_id: user!.id, updated_at: new Date().toISOString() };
      const { data, error } = p.id
        ? await supabase.from("projects").update(row).eq("id", p.id).select().single()
        : await supabase.from("projects").insert(row).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: done,
  });
}

export function useDeleteProject() {
  const done = useDone();
  return useMutation({
    mutationFn: async (id: string) => {
      // Linked expenses stay; they just lose the project link (on delete set null).
      const { error } = await supabase.from("projects").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useSavePhase() {
  const done = useDone();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (ph: Partial<ProjectPhase> & { name: string; project_id: string }) => {
      const row = { ...ph, user_id: user!.id };
      const { error } = ph.id
        ? await supabase.from("project_phases").update(row).eq("id", ph.id)
        : await supabase.from("project_phases").insert(row);
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useDeletePhase() {
  const done = useDone();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("project_phases").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: done,
  });
}

/** Link (or unlink) an existing transaction to a project / phase. Balances don't change. */
export function useLinkTransaction() {
  const done = useDone();
  return useMutation({
    mutationFn: async ({ id, project_id, project_phase_id }: { id: string; project_id: string | null; project_phase_id: string | null }) => {
      const { error } = await supabase.from("transactions").update({ project_id, project_phase_id }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: done,
  });
}
