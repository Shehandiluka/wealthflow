import { useMemo, useRef, useState } from "react";
import { FolderLock, Paperclip, Loader2, Search } from "lucide-react";
import { useDocuments, useUploadDocument, useDeleteDocument, type Doc } from "@/hooks/useDocuments";
import { useAssets } from "@/hooks/useAssets";
import { useProjects } from "@/hooks/useProjects";
import { useDebts } from "@/hooks/useDebts";
import { useTransactions } from "@/hooks/useTransactions";
import { DocRow } from "@/components/documents/DocumentsPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleSelect } from "@/components/ui/toggle-select";
import { useToast } from "@/hooks/use-toast";

type Filter = "all" | "assets" | "projects" | "loans" | "transactions" | "other";

/** Every file you've kept: deeds, loan papers, warranties, bills. Private to you. */
export default function DocumentsPage() {
  const { data: docs = [], isLoading } = useDocuments();
  const { data: assets = [] } = useAssets();
  const { data: projects } = useProjects();
  const { data: debts = [] } = useDebts();
  const { data: txs = [] } = useTransactions();
  const upload = useUploadDocument();
  const del = useDeleteDocument();
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");

  const where = useMemo(() => {
    const a = new Map(assets.map((x) => [x.id, x.name]));
    const p = new Map((projects?.projects ?? []).map((x) => [x.id, x.name]));
    const d = new Map(debts.map((x) => [x.id, x.name]));
    const t = new Map(txs.map((x) => [x.id, `${x.description || x.category} (${x.date})`]));
    return (doc: Doc) =>
      doc.asset_id ? a.get(doc.asset_id) :
      doc.project_id ? p.get(doc.project_id) :
      doc.debt_id ? d.get(doc.debt_id) :
      doc.transaction_id ? t.get(doc.transaction_id) : undefined;
  }, [assets, projects, debts, txs]);

  const kind = (d: Doc): Filter =>
    d.asset_id ? "assets" : d.project_id ? "projects" : d.debt_id ? "loans" : d.transaction_id ? "transactions" : "other";
  const shown = docs.filter((d) => (filter === "all" || kind(d) === filter) &&
    (!q || `${d.name} ${where(d) ?? ""} ${d.notes ?? ""}`.toLowerCase().includes(q.toLowerCase())));

  const onFiles = async (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      try {
        await upload.mutateAsync({ file });
      } catch (e) {
        toast({ title: "Upload failed", description: String((e as Error).message), variant: "destructive" });
      }
    }
    if (input.current) input.current.value = "";
  };

  return (
    <div className="p-4 md:p-6 lg:p-8 max-w-3xl mx-auto space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-semibold tracking-tight">Documents</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Deeds, loan papers, warranties, bills — only you can open them</p>
        </div>
        <Button onClick={() => input.current?.click()} disabled={upload.isPending} className="gap-1.5 shrink-0">
          {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />} Upload
        </Button>
        <input ref={input} type="file" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx" className="hidden" onChange={(e) => void onFiles(e.target.files)} />
      </div>

      <p className="text-xs text-muted-foreground">
        Tip: open a transaction, project, asset or loan to attach a file straight to it.
      </p>

      {docs.length > 0 && (
        <>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files" className="pl-9 bg-secondary" />
          </div>
          <div className="overflow-x-auto no-scrollbar -mx-4 px-4">
            <ToggleSelect
              value={filter}
              onValueChange={(v) => setFilter(v as Filter)}
              options={[
                { value: "all", label: "All" },
                { value: "assets", label: "Assets" },
                { value: "projects", label: "Projects" },
                { value: "loans", label: "Loans" },
                { value: "transactions", label: "Transactions" },
                { value: "other", label: "Other" },
              ]}
            />
          </div>
        </>
      )}

      {isLoading ? null : docs.length === 0 ? (
        <div className="glass-card p-8 text-center text-muted-foreground">
          <FolderLock className="h-10 w-10 mx-auto mb-3 opacity-50" />
          <p>No documents yet.</p>
          <p className="text-xs mt-1">Upload photos or PDFs of anything you want to keep safe.</p>
        </div>
      ) : (
        <div className="glass-card px-4 py-2 divide-y divide-border">
          {shown.map((d) => (
            <DocRow key={d.id} doc={d} extra={where(d)} onDelete={() => { if (confirm(`Delete "${d.name}"?`)) del.mutate(d); }} />
          ))}
          {!shown.length && <p className="text-xs text-muted-foreground py-4 text-center">Nothing matches.</p>}
        </div>
      )}
    </div>
  );
}
