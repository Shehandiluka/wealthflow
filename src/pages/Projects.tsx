import { useMemo, useState } from "react";
import { DocumentsPanel } from "@/components/documents/DocumentsPanel";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Hammer, Loader2, Pencil, Plus, Trash2, Unlink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleSelect } from "@/components/ui/toggle-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader, ResponsiveDialogTitle } from "@/components/ui/responsive-dialog";
import { CategorySelect } from "@/components/CategorySelect";
import { useProjects, useSaveProject, useDeleteProject, useSavePhase, useDeletePhase, useLinkTransaction, type Project, type ProjectPhase } from "@/hooks/useProjects";
import { useTransactions, useCreateTransaction, type Transaction } from "@/hooks/useTransactions";
import { useAccounts } from "@/hooks/useAccounts";
import { useExchangeRates } from "@/hooks/useExchangeRates";
import { useToast } from "@/hooks/use-toast";
import { formatCurrency, Currency, EXCHANGE_RATES } from "@/lib/data";
import { errorMessage, toLocalISODate } from "@/lib/utils";

const fmtDate = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function useConverter() {
  const { data: rates } = useExchangeRates();
  const rateOf = (c: string) => rates?.[c] ?? EXCHANGE_RATES[c as Currency] ?? 1;
  return (amount: number, from: string, to: string) => (from === to ? amount : (amount * rateOf(from)) / rateOf(to));
}

function Bar({ spent, budget }: { spent: number; budget: number }) {
  const pct = budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;
  const over = budget > 0 && spent > budget;
  return (
    <div className="h-2 rounded-full bg-secondary overflow-hidden">
      <div className={`h-full rounded-full ${over ? "bg-destructive" : pct > 85 ? "bg-warning" : "bg-primary"}`} style={{ width: `${budget > 0 ? pct : 0}%` }} />
    </div>
  );
}

/** Big jobs with their own budget — building the house, a wedding… — split into phases. */
const ProjectsPage = () => {
  const { id } = useParams();
  return id ? <ProjectDetail id={id} /> : <ProjectList />;
};

function ProjectList() {
  const { data, isLoading } = useProjects();
  const { data: txs = [] } = useTransactions();
  const convert = useConverter();
  const [editing, setEditing] = useState<Partial<Project> | null>(null);
  const projects = data?.projects ?? [];

  const spentOf = (p: Project) =>
    txs.filter((t) => t.project_id === p.id && t.type === "expense").reduce((s, t) => s + convert(Number(t.amount), t.currency, p.currency), 0);

  if (isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  return (
    <div className="p-4 md:p-6 lg:p-8 max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-2xl font-display font-semibold tracking-tight">Projects</h1>
          <p className="text-sm text-muted-foreground mt-0.5">A budget for a big job, split into phases</p>
        </div>
        <Button className="gap-1.5 shrink-0" onClick={() => setEditing({ currency: "LKR", status: "active" })}><Plus className="h-4 w-4" /> New</Button>
      </div>
      {projects.length === 0 ? (
        <div className="glass-card p-8 text-center text-muted-foreground">
          <Hammer className="h-10 w-10 mx-auto mb-3 opacity-50" />
          <p>No projects yet.</p>
          <p className="text-xs mt-1">For example “House — first floor”, with phases like Foundation, Walls, Roof, Electrical.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {projects.map((p) => {
            const spent = spentOf(p);
            const budget = Number(p.budget);
            return (
              <Link key={p.id} to={`/projects/${p.id}`} className="glass-card p-4 block space-y-2 hover:bg-secondary/30 transition-colors">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium truncate">{p.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {(data?.phases ?? []).filter((x) => x.project_id === p.id).length} phases{p.status !== "active" ? ` · ${p.status}` : ""}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-mono font-semibold">{formatCurrency(spent, p.currency as Currency)}</p>
                    {budget > 0 && <p className="text-[11px] text-muted-foreground font-mono">of {formatCurrency(budget, p.currency as Currency)}</p>}
                  </div>
                </div>
                {budget > 0 && <Bar spent={spent} budget={budget} />}
              </Link>
            );
          })}
        </div>
      )}
      {editing && <ProjectDialog project={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ProjectDialog({ project, onClose }: { project: Partial<Project>; onClose: () => void }) {
  const save = useSaveProject();
  const savePhase = useSavePhase();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [name, setName] = useState(project.name ?? "");
  const [currency, setCurrency] = useState(project.currency ?? "LKR");
  const [budget, setBudget] = useState(project.budget ? String(project.budget) : "");
  const [target, setTarget] = useState(project.target_date ?? "");
  const [status, setStatus] = useState(project.status ?? "active");
  const [notes, setNotes] = useState(project.notes ?? "");
  const [phases, setPhases] = useState(project.id ? "" : "Foundation, Walls, Roof, Electrical & plumbing, Finishing");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const p = await save.mutateAsync({
        id: project.id, name: name.trim(), currency, budget: parseFloat(budget) || 0, target_date: target || null, status, notes,
        start_date: project.start_date ?? toLocalISODate(new Date()),
      });
      if (!project.id && phases.trim()) {
        const names = phases.split(",").map((x) => x.trim()).filter(Boolean);
        for (const [i, n] of names.entries()) await savePhase.mutateAsync({ project_id: p.id, name: n, sort_order: i });
      }
      onClose();
      if (!project.id) navigate(`/projects/${p.id}`);
    } catch (err) {
      toast({ title: "Couldn't save", description: errorMessage(err), variant: "destructive" });
    }
  };

  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent className="glass-card border-glass-border">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>{project.id ? "Edit project" : "New project"}</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="House — first floor" className="bg-secondary" required /></div>
          <div className="grid grid-cols-[1fr_auto] gap-2 items-end">
            <div className="space-y-1.5"><Label>Total budget</Label><Input type="number" step="0.01" value={budget} onChange={(e) => setBudget(e.target.value)} className="bg-secondary font-mono" /></div>
            <ToggleSelect value={currency} onValueChange={setCurrency} options={[{ value: "LKR", label: "Rs." }, { value: "ILS", label: "₪" }]} />
          </div>
          <div className="space-y-1.5"><Label>Finish by (optional)</Label><Input type="date" value={target} onChange={(e) => setTarget(e.target.value)} className="bg-secondary" /></div>
          {!project.id && (
            <div className="space-y-1.5">
              <Label>Phases (comma separated, optional)</Label>
              <Textarea value={phases} onChange={(e) => setPhases(e.target.value)} rows={2} className="bg-secondary" />
              <p className="text-[11px] text-muted-foreground">You can give each phase its own budget afterwards.</p>
            </div>
          )}
          {project.id && (
            <ToggleSelect value={status} onValueChange={setStatus}
              options={[{ value: "active", label: "Active" }, { value: "paused", label: "Paused" }, { value: "done", label: "Done" }]} />
          )}
          <div className="space-y-1.5"><Label>Notes</Label><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="bg-secondary" /></div>
          <Button type="submit" className="w-full" disabled={save.isPending || !name.trim()}>
            {save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Save
          </Button>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function ProjectDetail({ id }: { id: string }) {
  const { data, isLoading } = useProjects();
  const { data: txs = [] } = useTransactions();
  const { data: accounts = [] } = useAccounts();
  const convert = useConverter();
  const del = useDeleteProject();
  const delPhase = useDeletePhase();
  const unlink = useLinkTransaction();
  const navigate = useNavigate();
  const [editProject, setEditProject] = useState(false);
  const [phaseEdit, setPhaseEdit] = useState<Partial<ProjectPhase> | null>(null);
  const [addOpen, setAddOpen] = useState<string | null | undefined>(undefined); // phase id or null (no phase)

  const project = data?.projects.find((p) => p.id === id);
  const phases = (data?.phases ?? []).filter((p) => p.project_id === id);
  const items = useMemo(() => txs.filter((t) => t.project_id === id && t.type === "expense"), [txs, id]);

  if (isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (!project) return <div className="p-8 text-center text-muted-foreground">Project not found. <Link to="/projects" className="text-primary">Back</Link></div>;

  const cur = project.currency as Currency;
  const inProject = (t: Transaction) => convert(Number(t.amount), t.currency, project.currency);
  const spent = items.reduce((s, t) => s + inProject(t), 0);
  const budget = Number(project.budget);
  const phaseBudgets = phases.reduce((s, p) => s + Number(p.budget), 0);
  const unphased = items.filter((t) => !t.project_phase_id || !phases.some((p) => p.id === t.project_phase_id));
  const accName = (a: string) => accounts.find((x) => x.id === a)?.name ?? "";

  return (
    <div className="p-4 md:p-6 lg:p-8 max-w-3xl mx-auto space-y-5">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Back" onClick={() => navigate("/projects")}><ArrowLeft className="h-5 w-5" /></Button>
        <h1 className="text-xl font-display font-semibold tracking-tight flex-1 min-w-0 truncate">{project.name}</h1>
        <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Edit project" onClick={() => setEditProject(true)}><Pencil className="h-4 w-4" /></Button>
      </div>

      <div className="glass-card p-4 space-y-3">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-xs text-muted-foreground">Spent so far</p>
            <p className="text-2xl font-bold font-mono">{formatCurrency(spent, cur)}</p>
          </div>
          {budget > 0 && (
            <div className="text-right">
              <p className="text-xs text-muted-foreground">{spent > budget ? "Over budget" : "Left"}</p>
              <p className={`text-base font-mono font-semibold ${spent > budget ? "text-destructive" : "text-success"}`}>{formatCurrency(Math.abs(budget - spent), cur)}</p>
            </div>
          )}
        </div>
        {budget > 0 && <Bar spent={spent} budget={budget} />}
        <p className="text-[11px] text-muted-foreground">
          {budget > 0 ? `Budget ${formatCurrency(budget, cur)}` : "No total budget set"}
          {phaseBudgets > 0 && budget > 0 && phaseBudgets !== budget ? ` · phases add up to ${formatCurrency(phaseBudgets, cur)}` : ""}
          {project.target_date ? ` · finish by ${fmtDate(project.target_date)}` : ""}
        </p>
        <Button className="w-full gap-1.5" onClick={() => setAddOpen(null)}><Plus className="h-4 w-4" /> Add expense</Button>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-muted-foreground">Phases</h2>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setPhaseEdit({ project_id: id, sort_order: phases.length })}><Plus className="h-4 w-4" /> Phase</Button>
        </div>
        {phases.length === 0 && <p className="text-sm text-muted-foreground glass-card p-4">No phases. Add one to split the budget.</p>}
        {phases.map((ph) => {
          const list = items.filter((t) => t.project_phase_id === ph.id);
          const s = list.reduce((a, t) => a + inProject(t), 0);
          const b = Number(ph.budget);
          return (
            <div key={ph.id} className="glass-card p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <button type="button" className="text-left min-w-0 flex-1" onClick={() => setPhaseEdit(ph)}>
                  <p className="text-sm font-medium truncate">{ph.name}</p>
                  <p className="text-[11px] text-muted-foreground">{list.length} expense{list.length === 1 ? "" : "s"}</p>
                </button>
                <div className="text-right shrink-0">
                  <p className="text-sm font-mono font-semibold">{formatCurrency(s, cur)}</p>
                  {b > 0 && <p className="text-[11px] text-muted-foreground font-mono">of {formatCurrency(b, cur)}</p>}
                </div>
                <Button size="icon" variant="ghost" className="h-9 w-9 -mr-2 shrink-0" aria-label={`Add expense to ${ph.name}`} onClick={() => setAddOpen(ph.id)}><Plus className="h-4 w-4" /></Button>
              </div>
              {b > 0 && <Bar spent={s} budget={b} />}
            </div>
          );
        })}
      </div>

      <div className="glass-card p-4">
        <DocumentsPanel link={{ project_id: project.id }} />
      </div>

      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-muted-foreground">Expenses ({items.length})</h2>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground glass-card p-4">
            Nothing yet. Use “Add expense”, or open any transaction and choose this project.
          </p>
        ) : (
          <div className="glass-card divide-y divide-border">
            {items.map((t) => (
              <div key={t.id} className="flex items-center gap-3 p-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm truncate">{t.description || t.category}</p>
                  <p className="text-[11px] text-muted-foreground truncate">
                    {fmtDate(t.date)} · {phases.find((p) => p.id === t.project_phase_id)?.name ?? "No phase"} · {accName(t.account_id)}
                  </p>
                </div>
                <p className="text-sm font-mono shrink-0">{formatCurrency(Number(t.amount), t.currency as Currency)}</p>
                <Button size="icon" variant="ghost" className="h-9 w-9 shrink-0 text-muted-foreground" aria-label="Remove from project"
                  onClick={() => unlink.mutate({ id: t.id, project_id: null, project_phase_id: null })}><Unlink className="h-4 w-4" /></Button>
              </div>
            ))}
          </div>
        )}
        {unphased.length > 0 && phases.length > 0 && (
          <p className="text-[11px] text-muted-foreground">{unphased.length} expense{unphased.length === 1 ? " has" : "s have"} no phase.</p>
        )}
      </div>

      <Button variant="ghost" className="w-full text-destructive gap-1.5"
        onClick={() => { if (confirm("Delete this project? Its expenses stay in your transactions.")) del.mutate(id, { onSuccess: () => navigate("/projects") }); }}>
        <Trash2 className="h-4 w-4" /> Delete project
      </Button>

      {editProject && <ProjectDialog project={project} onClose={() => setEditProject(false)} />}
      {phaseEdit && <PhaseDialog phase={phaseEdit} currency={cur} onClose={() => setPhaseEdit(null)} onDelete={phaseEdit.id ? () => { delPhase.mutate(phaseEdit.id!); setPhaseEdit(null); } : undefined} />}
      {addOpen !== undefined && <AddExpenseDialog project={project} phases={phases} phaseId={addOpen} onClose={() => setAddOpen(undefined)} />}
    </div>
  );
}

function PhaseDialog({ phase, currency, onClose, onDelete }: { phase: Partial<ProjectPhase>; currency: Currency; onClose: () => void; onDelete?: () => void }) {
  const save = useSavePhase();
  const [name, setName] = useState(phase.name ?? "");
  const [budget, setBudget] = useState(phase.budget ? String(phase.budget) : "");
  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent className="glass-card border-glass-border">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>{phase.id ? "Edit phase" : "New phase"}</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ id: phase.id, project_id: phase.project_id!, name: name.trim(), budget: parseFloat(budget) || 0, sort_order: phase.sort_order ?? 0 }, { onSuccess: onClose });
        }}>
          <div className="space-y-1.5"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} className="bg-secondary" required /></div>
          <div className="space-y-1.5"><Label>Budget ({currency})</Label><Input type="number" step="0.01" value={budget} onChange={(e) => setBudget(e.target.value)} className="bg-secondary font-mono" /></div>
          <div className="flex gap-2">
            {onDelete && <Button type="button" variant="outline" className="text-destructive" onClick={onDelete}><Trash2 className="h-4 w-4" /></Button>}
            <Button type="submit" className="flex-1" disabled={save.isPending || !name.trim()}>Save</Button>
          </div>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function AddExpenseDialog({ project, phases, phaseId, onClose }: { project: Project; phases: ProjectPhase[]; phaseId: string | null; onClose: () => void }) {
  const { data: accounts = [] } = useAccounts();
  const create = useCreateTransaction();
  const { toast } = useToast();
  const sorted = [...accounts].sort((a, b) => Number(b.currency === project.currency) - Number(a.currency === project.currency));
  const [accountId, setAccountId] = useState(sorted[0]?.id ?? "");
  const [phase, setPhase] = useState<string>(phaseId ?? "none");
  const [amount, setAmount] = useState("");
  const [what, setWhat] = useState("");
  const [category, setCategory] = useState("");
  const [date, setDate] = useState(toLocalISODate(new Date()));
  const acc = accounts.find((a) => a.id === accountId);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const a = parseFloat(amount);
    if (!acc || !(a > 0)) return;
    try {
      await create.mutateAsync({
        account_id: acc.id, type: "expense", amount: a, currency: acc.currency, category: category || `Project > ${project.name}`,
        description: what.trim(), date, project_id: project.id, project_phase_id: phase === "none" ? null : phase,
      });
      toast({ title: "Expense added", description: `${formatCurrency(a, acc.currency as Currency)} from ${acc.name}.` });
      onClose();
    } catch (err) {
      toast({ title: "Couldn't add", description: errorMessage(err), variant: "destructive" });
    }
  };

  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent className="glass-card border-glass-border">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>Add to {project.name}</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5"><Label>What for</Label><Input value={what} onChange={(e) => setWhat(e.target.value)} placeholder="Cement 20 bags, mason wages…" className="bg-secondary" /></div>
          <div className="space-y-1.5"><Label>Amount {acc ? `(${acc.currency})` : ""}</Label><Input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="bg-secondary font-mono" required /></div>
          <div className="space-y-1.5">
            <Label>Paid from</Label>
            <Select value={accountId} onValueChange={setAccountId}>
              <SelectTrigger className="bg-secondary"><SelectValue /></SelectTrigger>
              <SelectContent>{sorted.map((a) => <SelectItem key={a.id} value={a.id}>{a.name} — {formatCurrency(Number(a.balance), a.currency as Currency)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {phases.length > 0 && (
            <div className="space-y-1.5">
              <Label>Phase</Label>
              <Select value={phase} onValueChange={setPhase}>
                <SelectTrigger className="bg-secondary"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No phase</SelectItem>
                  {phases.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Category (optional)</Label>
            <CategorySelect value={category} onValueChange={setCategory} kind="expense" />
          </div>
          <div className="space-y-1.5"><Label>Date</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="bg-secondary" /></div>
          <Button type="submit" className="w-full" disabled={create.isPending || !acc || !(parseFloat(amount) > 0)}>
            {create.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Add expense
          </Button>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

export default ProjectsPage;
