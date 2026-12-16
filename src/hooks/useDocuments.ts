import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Capacitor } from "@capacitor/core";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Tables } from "@/integrations/supabase/types";

export type Doc = Tables<"documents">;
export type DocLink = { transaction_id?: string; project_id?: string; asset_id?: string; debt_id?: string };

const BUCKET = "documents";
export const MAX_DOC_BYTES = 20 * 1024 * 1024;

/** All documents, or only those attached to one transaction / project / asset / loan. */
export function useDocuments(link?: DocLink) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["documents", user?.id, link ?? null],
    enabled: !!user,
    queryFn: async () => {
      let q = supabase.from("documents").select("*").eq("user_id", user!.id);
      if (link?.transaction_id) q = q.eq("transaction_id", link.transaction_id);
      if (link?.project_id) q = q.eq("project_id", link.project_id);
      if (link?.asset_id) q = q.eq("asset_id", link.asset_id);
      if (link?.debt_id) q = q.eq("debt_id", link.debt_id);
      const { data, error } = await q.order("created_at", { ascending: false });
      if (error) throw error;
      return data as Doc[];
    },
  });
}

export function useUploadDocument() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async ({ file, name, link, notes }: { file: File; name?: string; link?: DocLink; notes?: string }) => {
      if (file.size > MAX_DOC_BYTES) throw new Error("File is larger than 20 MB");
      const safe = file.name.replace(/[^\w.-]+/g, "_").slice(-80);
      const path = `${user!.id}/${crypto.randomUUID()}-${safe}`;
      const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
      if (up.error) throw up.error;
      const { error } = await supabase.from("documents").insert({
        user_id: user!.id,
        name: (name || file.name).slice(0, 120),
        storage_path: path,
        mime_type: file.type || null,
        size_bytes: file.size,
        notes: notes || null,
        ...link,
      });
      if (error) {
        await supabase.storage.from(BUCKET).remove([path]);
        throw error;
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["documents"] }),
  });
}

export function useDeleteDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (doc: Doc) => {
      await supabase.storage.from(BUCKET).remove([doc.storage_path]);
      const { error } = await supabase.from("documents").delete().eq("id", doc.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["documents"] }),
  });
}

/** A short-lived private link to open the file. */
export async function openDocument(doc: Doc) {
  // Browsers block a new tab opened after an await, so open it first.
  const native = Capacitor.isNativePlatform();
  const tab = native ? null : window.open("", "_blank");
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(doc.storage_path, 300);
  if (error || !data) {
    tab?.close();
    throw error ?? new Error("Couldn't open the file");
  }
  if (tab) tab.location.href = data.signedUrl;
  else window.open(data.signedUrl, "_blank");
}
