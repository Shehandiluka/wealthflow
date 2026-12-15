import { useState } from "react";
import { Hammer } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useProjects, useLinkTransaction } from "@/hooks/useProjects";
import type { Transaction } from "@/hooks/useTransactions";

/** In a transaction's details: put it under a project (and phase), or take it out. */
export function ProjectPicker({ tx }: { tx: Transaction }) {
  const { data } = useProjects();
  const link = useLinkTransaction();
  const projects = (data?.projects ?? []).filter((p) => p.status !== "done" || p.id === tx.project_id);
  // Kept locally: the details sheet holds a snapshot of the transaction.
  const [value, setValue] = useState(tx.project_id ? (tx.project_phase_id ? `${tx.project_id}:${tx.project_phase_id}` : `${tx.project_id}:`) : "none");

  if (!projects.length) return null;
  return (
    <div className="flex items-center gap-3 py-2.5">
      <Hammer className="h-4 w-4 text-muted-foreground shrink-0" />
      <Select
        value={value}
        onValueChange={(v) => {
          setValue(v);
          if (v === "none") link.mutate({ id: tx.id, project_id: null, project_phase_id: null });
          else {
            const [p, ph] = v.split(":");
            link.mutate({ id: tx.id, project_id: p, project_phase_id: ph || null });
          }
        }}
      >
        <SelectTrigger className="bg-secondary h-10"><SelectValue placeholder="Add to a project" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">Not part of a project</SelectItem>
          {projects.map((p) => [
            <SelectItem key={p.id} value={`${p.id}:`}>{p.name}</SelectItem>,
            ...(data?.phases ?? []).filter((ph) => ph.project_id === p.id).map((ph) => (
              <SelectItem key={ph.id} value={`${p.id}:${ph.id}`}>&nbsp;&nbsp;↳ {ph.name}</SelectItem>
            )),
          ])}
        </SelectContent>
      </Select>
      {link.isPending && <span className="text-[11px] text-muted-foreground">saving…</span>}
    </div>
  );
}
