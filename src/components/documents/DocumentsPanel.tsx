import { useRef } from "react";
import { FileText, Image as ImageIcon, Paperclip, Trash2, Loader2 } from "lucide-react";
import { useDocuments, useUploadDocument, useDeleteDocument, openDocument, type Doc, type DocLink } from "@/hooks/useDocuments";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const size = (b: number | null) => (!b ? "" : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function DocRow({ doc, onDelete, extra }: { doc: Doc; onDelete?: () => void; extra?: string }) {
  const { toast } = useToast();
  const isImage = doc.mime_type?.startsWith("image/");
  const Icon = isImage ? ImageIcon : FileText;
  return (
    <div className="flex items-center gap-3 py-2">
      <button
        className="flex items-center gap-3 min-w-0 flex-1 text-left"
        onClick={() => openDocument(doc).catch((e) => toast({ title: "Couldn't open", description: String(e?.message ?? e), variant: "destructive" }))}
      >
        <span className="h-9 w-9 rounded-lg bg-secondary flex items-center justify-center shrink-0">
          <Icon className="h-4 w-4 text-primary" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-medium truncate">{doc.name}</span>
          <span className="block text-[11px] text-muted-foreground truncate">
            {[new Date(doc.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }), size(doc.size_bytes), extra].filter(Boolean).join(" · ")}
          </span>
        </span>
      </button>
      {onDelete && (
        <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-muted-foreground" aria-label="Delete file" onClick={onDelete}>
          <Trash2 className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

/** Files attached to one transaction, project, asset or loan, with an "Attach" button. */
export function DocumentsPanel({ link, compact, className }: { link: DocLink; compact?: boolean; className?: string }) {
  const { data: docs = [] } = useDocuments(link);
  const upload = useUploadDocument();
  const del = useDeleteDocument();
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);

  const onFiles = async (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      try {
        await upload.mutateAsync({ file, link });
      } catch (e) {
        toast({ title: "Upload failed", description: String((e as Error).message), variant: "destructive" });
      }
    }
    if (input.current) input.current.value = "";
  };

  return (
    <div className={cn("space-y-1", className)}>
      <div className="flex items-center justify-between">
        <p className={cn("font-medium text-muted-foreground", compact ? "text-xs" : "text-sm")}>Documents{docs.length ? ` (${docs.length})` : ""}</p>
        <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 text-primary" disabled={upload.isPending} onClick={() => input.current?.click()}>
          {upload.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}
          Attach
        </Button>
        <input ref={input} type="file" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx" className="hidden" onChange={(e) => void onFiles(e.target.files)} />
      </div>
      {docs.map((d) => (
        <DocRow key={d.id} doc={d} onDelete={() => { if (confirm(`Delete "${d.name}"?`)) del.mutate(d); }} />
      ))}
      {!docs.length && !compact && <p className="text-xs text-muted-foreground">Deeds, receipts, warranties, loan papers — photos or PDFs.</p>}
    </div>
  );
}
