import { useMemo, useState } from "react";
import { Check, Clock, Inbox, Loader2, Mail, Plus, Send, Trash2, UserPlus, Wallet, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleSelect } from "@/components/ui/toggle-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader, ResponsiveDialogTitle } from "@/components/ui/responsive-dialog";
import { CategorySelect } from "@/components/CategorySelect";
import { useAuth } from "@/contexts/AuthContext";
import { useAccounts } from "@/hooks/useAccounts";
import { useExchangeRates } from "@/hooks/useExchangeRates";
import {
  useFamily, useRequests, useInviteMember, useRemoveMember, useUpdateMember, useCreateRequest, useCancelRequest,
  useApproveRequest, useRejectRequest, allowanceStatus, type ExpenseRequest, type FamilyMember,
} from "@/hooks/useFamily";
import { useToast } from "@/hooks/use-toast";
import { formatCurrency, Currency, EXCHANGE_RATES } from "@/lib/data";
import { errorMessage } from "@/lib/utils";

const when = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "Waiting", cls: "bg-warning/15 text-warning" },
  approved: { label: "Approved", cls: "bg-success/15 text-success" },
  rejected: { label: "Not approved", cls: "bg-destructive/15 text-destructive" },
  cancelled: { label: "Cancelled", cls: "bg-muted text-muted-foreground" },
};

function StatusPill({ status }: { status: string }) {
  const s = STATUS[status] ?? STATUS.pending;
  return <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${s.cls}`}>{s.label}</span>;
}

function AllowanceBar({ member, requests, compact }: { member: FamilyMember; requests: ExpenseRequest[]; compact?: boolean }) {
  const a = allowanceStatus(member, requests);
  if (a.limit == null) return null;
  const cur = a.currency as Currency;
  const pct = a.limit > 0 ? Math.min(100, (a.used / a.limit) * 100) : 100;
  const over = (a.left ?? 0) < 0;
  return (
    <div className={compact ? "space-y-1" : "glass-card p-4 space-y-2"}>
      {!compact && <p className="text-xs text-muted-foreground">This month's allowance</p>}
      <div className="flex items-baseline justify-between gap-2">
        <span className={`${compact ? "text-xs" : "text-xl font-bold"} font-mono ${over ? "text-destructive" : ""}`}>
          {formatCurrency(Math.abs(a.left ?? 0), cur)} {over ? "over" : "left"}
        </span>
        <span className="text-[11px] text-muted-foreground font-mono">{formatCurrency(a.used, cur)} / {formatCurrency(a.limit, cur)}</span>
      </div>
      <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
        <div className={`h-full rounded-full ${over ? "bg-destructive" : pct > 80 ? "bg-warning" : "bg-primary"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Family requests: members ask for money, the owner approves (paid from a wallet) or declines. */
const RequestsPage = () => {
  const { data: family, isLoading } = useFamily();
  const { data: requests } = useRequests();
  const memberships = family?.memberships ?? [];
  const members = family?.members ?? [];

  if (isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;

  return (
    <div className="p-4 md:p-6 lg:p-8 max-w-2xl mx-auto space-y-8">
      {memberships.map((m) => (
        <MemberView key={m.id} membership={m} requests={(requests?.mine ?? []).filter((r) => r.member_id === m.id)} />
      ))}
      {/* Someone who was invited only sees their own request screen, unless they invite people too. */}
      {(memberships.length === 0 || members.length > 0) && (
        <OwnerView members={members} requests={requests?.incoming ?? []} showIntro={memberships.length === 0} />
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Member: ask for money, see what happened to each request.
// ---------------------------------------------------------------------------
function MemberView({ membership, requests }: { membership: FamilyMember; requests: ExpenseRequest[] }) {
  const create = useCreateRequest();
  const cancel = useCancelRequest();
  const { toast } = useToast();
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("LKR");
  const [what, setWhat] = useState("");
  const [neededBy, setNeededBy] = useState("");
  const owner = membership.owner_name || "the account owner";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const a = parseFloat(amount);
    if (!(a > 0) || !what.trim()) return;
    try {
      await create.mutateAsync({ membership, amount: a, currency, description: what.trim(), needed_by: neededBy || null });
      setAmount(""); setWhat(""); setNeededBy("");
      toast({ title: "Request sent", description: `${owner} will see it and can approve it.` });
    } catch (err) {
      toast({ title: "Couldn't send", description: errorMessage(err), variant: "destructive" });
    }
  };

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-display font-semibold tracking-tight">Ask {owner}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">Request money for something you need. You'll see here when it's approved.</p>
      </div>
      <AllowanceBar member={membership} requests={requests} />
      <form onSubmit={submit} className="glass-card p-4 space-y-3">
        <div className="space-y-1.5">
          <Label>What is it for?</Label>
          <Input value={what} onChange={(e) => setWhat(e.target.value)} placeholder="e.g. School fees, groceries, electricity bill" className="bg-secondary" required />
        </div>
        <div className="grid grid-cols-[1fr_auto] gap-2 items-end">
          <div className="space-y-1.5">
            <Label>Amount</Label>
            <Input type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} className="bg-secondary font-mono" required />
          </div>
          <ToggleSelect value={currency} onValueChange={setCurrency} options={[{ value: "LKR", label: "Rs." }, { value: "ILS", label: "₪" }]} />
        </div>
        <div className="space-y-1.5">
          <Label>Needed by (optional)</Label>
          <Input type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} className="bg-secondary" />
        </div>
        <Button type="submit" className="w-full gap-2" disabled={create.isPending}>
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send request
        </Button>
      </form>

      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-muted-foreground">My requests</h2>
        {requests.length === 0 ? (
          <p className="text-sm text-muted-foreground glass-card p-4">No requests yet.</p>
        ) : (
          <div className="glass-card divide-y divide-border">
            {requests.map((r) => (
              <div key={r.id} className="p-4 space-y-1.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{r.description}</p>
                    <p className="text-[11px] text-muted-foreground">{when(r.created_at)}{r.needed_by ? ` · needed by ${when(r.needed_by)}` : ""}</p>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <p className="text-sm font-mono font-semibold">{formatCurrency(Number(r.amount), r.currency as Currency)}</p>
                    <StatusPill status={r.status} />
                  </div>
                </div>
                {r.status === "approved" && r.approved_amount != null && Number(r.approved_amount) !== Number(r.amount) && (
                  <p className="text-xs text-success">Approved amount: {formatCurrency(Number(r.approved_amount), r.currency as Currency)}</p>
                )}
                {r.owner_note && <p className="text-xs text-muted-foreground">“{r.owner_note}”</p>}
                {r.status === "pending" && (
                  <Button size="sm" variant="ghost" className="text-muted-foreground -ml-2" onClick={() => cancel.mutate(r.id)}>Cancel request</Button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Owner: invite family, approve or decline their requests.
// ---------------------------------------------------------------------------
function OwnerView({ members, requests, showIntro }: { members: FamilyMember[]; requests: ExpenseRequest[]; showIntro: boolean }) {
  const [inviteOpen, setInviteOpen] = useState(false);
  const [deciding, setDeciding] = useState<ExpenseRequest | null>(null);
  const [allowanceFor, setAllowanceFor] = useState<FamilyMember | null>(null);
  const [tab, setTab] = useState("pending");
  const remove = useRemoveMember();
  const memberOf = (id: string) => members.find((m) => m.id === id);
  const pending = requests.filter((r) => r.status === "pending");
  const shown = tab === "pending" ? pending : requests.filter((r) => r.status !== "pending");

  return (
    <section className="space-y-4">
      {showIntro && (
        <div>
          <h1 className="text-2xl font-display font-semibold tracking-tight">Family requests</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Family members ask for money in their own app. You approve it from a wallet — it's added to your transactions.</p>
        </div>
      )}

      <div className="glass-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Family members</h2>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setInviteOpen(true)}><UserPlus className="h-4 w-4" /> Invite</Button>
        </div>
        {members.length === 0 ? (
          <p className="text-xs text-muted-foreground">Invite someone with the email they'll sign in with. They can only send you requests — they can't see your wallets or transactions.</p>
        ) : (
          <div className="divide-y divide-border">
            {members.map((m) => (
              <div key={m.id} className="flex items-center gap-3 py-2.5">
                <span className="h-9 w-9 rounded-full bg-primary/15 text-primary grid place-items-center text-sm font-semibold shrink-0">{m.display_name.slice(0, 1).toUpperCase()}</span>
                <div className="flex-1 min-w-0 space-y-1">
                  <p className="text-sm font-medium truncate">{m.display_name}</p>
                  <p className="text-[11px] text-muted-foreground truncate flex items-center gap-1">
                    {m.member_user_id ? <Check className="h-3 w-3 text-success" /> : <Mail className="h-3 w-3" />}
                    {m.member_email}{m.member_user_id ? "" : " · waiting for them to sign in"}
                  </p>
                  <AllowanceBar member={m} requests={requests} compact />
                </div>
                <Button size="icon" variant="ghost" className="h-10 w-10 text-muted-foreground" aria-label={`Monthly allowance for ${m.display_name}`}
                  onClick={() => setAllowanceFor(m)}>
                  <Wallet className="h-4 w-4" />
                </Button>
                <Button size="icon" variant="ghost" className="h-10 w-10 text-muted-foreground" aria-label={`Remove ${m.display_name}`}
                  onClick={() => { if (confirm(`Remove ${m.display_name}? Their past requests are removed too.`)) remove.mutate(m.id); }}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      {members.length > 0 && (
        <div className="space-y-3">
          <ToggleSelect value={tab} onValueChange={setTab}
            options={[{ value: "pending", label: `Waiting (${pending.length})` }, { value: "done", label: "History" }]} />
          {shown.length === 0 ? (
            <div className="glass-card p-6 text-center text-sm text-muted-foreground">
              <Inbox className="h-8 w-8 mx-auto mb-2 opacity-50" />
              {tab === "pending" ? "No requests waiting." : "Nothing here yet."}
            </div>
          ) : (
            <div className="glass-card divide-y divide-border">
              {shown.map((r) => (
                <button key={r.id} type="button" disabled={r.status !== "pending"} onClick={() => setDeciding(r)}
                  className="w-full text-left p-4 flex items-start justify-between gap-3 enabled:hover:bg-secondary/30">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{memberOf(r.member_id)?.display_name}: {r.description}</p>
                    <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                      <Clock className="h-3 w-3" /> {when(r.created_at)}{r.needed_by ? ` · needed by ${when(r.needed_by)}` : ""}
                    </p>
                    {r.owner_note && <p className="text-xs text-muted-foreground mt-1">“{r.owner_note}”</p>}
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <p className="text-sm font-mono font-semibold">{formatCurrency(Number(r.approved_amount ?? r.amount), r.currency as Currency)}</p>
                    <StatusPill status={r.status} />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {inviteOpen && <InviteDialog onClose={() => setInviteOpen(false)} />}
      {deciding && <DecideDialog request={deciding} member={memberOf(deciding.member_id)} requests={requests} onClose={() => setDeciding(null)} />}
      {allowanceFor && <AllowanceDialog member={allowanceFor} onClose={() => setAllowanceFor(null)} />}
    </section>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const invite = useInviteMember();
  const { user } = useAuth();
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [category, setCategory] = useState("");
  const [ownerName, setOwnerName] = useState(() => (user?.user_metadata?.full_name as string) || "Shehan");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await invite.mutateAsync({ display_name: name.trim(), member_email: email, default_category: category, owner_name: ownerName.trim() });
      toast({ title: "Invite saved", description: `Ask ${name} to open WealthFlow and sign up with ${email}.` });
      onClose();
    } catch (err) {
      toast({ title: "Couldn't invite", description: errorMessage(err), variant: "destructive" });
    }
  };

  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent className="glass-card border-glass-border">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>Invite a family member</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5"><Label>Their name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Wasana" className="bg-secondary" required /></div>
          <div className="space-y-1.5"><Label>Email they'll sign in with</Label><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="bg-secondary" required /></div>
          <div className="space-y-1.5">
            <Label>Approved requests go to category</Label>
            <CategorySelect value={category} onValueChange={setCategory} kind="expense" />
          </div>
          <div className="space-y-1.5"><Label>Your name (they'll see “Ask …”)</Label><Input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} className="bg-secondary" /></div>
          <p className="text-xs text-muted-foreground">They only get a “send a request” screen. They can't see your wallets, balances or transactions.</p>
          <Button type="submit" className="w-full gap-2" disabled={invite.isPending || !name.trim() || !email.trim()}>
            {invite.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Save invite
          </Button>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function AllowanceDialog({ member, onClose }: { member: FamilyMember; onClose: () => void }) {
  const update = useUpdateMember();
  const { toast } = useToast();
  const [amount, setAmount] = useState(member.monthly_allowance != null ? String(member.monthly_allowance) : "");
  const [currency, setCurrency] = useState(member.allowance_currency || "LKR");
  const save = async (limit: number | null) => {
    try {
      await update.mutateAsync({ id: member.id, monthly_allowance: limit, allowance_currency: currency });
      toast({ title: limit == null ? "Allowance removed" : "Allowance saved" });
      onClose();
    } catch (err) {
      toast({ title: "Error", description: errorMessage(err), variant: "destructive" });
    }
  };
  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent className="glass-card border-glass-border">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>{member.display_name}'s monthly allowance</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const n = parseFloat(amount); if (n > 0) save(n); }}>
          <p className="text-xs text-muted-foreground">
            {member.display_name} sees how much is left this month. Approved requests count against it; it starts again on the 1st.
          </p>
          <div className="grid grid-cols-[1fr_auto] gap-2 items-end">
            <div className="space-y-1.5">
              <Label>Amount per month</Label>
              <Input type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} className="bg-secondary font-mono" />
            </div>
            <ToggleSelect value={currency} onValueChange={setCurrency} options={[{ value: "LKR", label: "Rs." }, { value: "ILS", label: "₪" }]} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" disabled={update.isPending || member.monthly_allowance == null} onClick={() => save(null)}>No limit</Button>
            <Button type="submit" disabled={update.isPending || !(parseFloat(amount) > 0)}>Save</Button>
          </div>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function DecideDialog({ request, member, requests, onClose }: { request: ExpenseRequest; member: FamilyMember | undefined; requests: ExpenseRequest[]; onClose: () => void }) {
  const { data: accounts = [] } = useAccounts();
  const { data: rates } = useExchangeRates();
  const approve = useApproveRequest();
  const reject = useRejectRequest();
  const updateMember = useUpdateMember();
  const { toast } = useToast();
  const sorted = useMemo(() => [...accounts].sort((a, b) => Number(b.currency === request.currency) - Number(a.currency === request.currency)), [accounts, request.currency]);
  const [accountId, setAccountId] = useState(sorted[0]?.id ?? "");
  const acc = accounts.find((a) => a.id === accountId);
  const rateOf = (c: string) => rates?.[c] ?? EXCHANGE_RATES[c as Currency] ?? 1;
  const suggested = acc ? Math.round(Number(request.amount) * (rateOf(request.currency) / rateOf(acc.currency)) * 100) / 100 : Number(request.amount);
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState(member?.default_category || "");
  const [note, setNote] = useState("");
  const finalAmount = parseFloat(amount) || suggested;

  const doApprove = async () => {
    if (!acc || !category) return;
    try {
      await approve.mutateAsync({ request, member, accountId: acc.id, currency: acc.currency, amount: finalAmount, category, note });
      if (member && member.default_category !== category) updateMember.mutate({ id: member.id, default_category: category });
      toast({ title: "Approved", description: `${formatCurrency(finalAmount, acc.currency as Currency)} from ${acc.name} added to your transactions.` });
      onClose();
    } catch (err) {
      toast({ title: "Couldn't approve", description: errorMessage(err), variant: "destructive" });
    }
  };
  const doReject = async () => {
    try {
      await reject.mutateAsync({ id: request.id, note });
      toast({ title: "Declined" });
      onClose();
    } catch (err) {
      toast({ title: "Error", description: errorMessage(err), variant: "destructive" });
    }
  };

  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent className="glass-card border-glass-border">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>{member?.display_name ?? "Request"}</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <div className="space-y-4">
          {member && (() => {
            const a = allowanceStatus(member, requests);
            if (a.limit == null) return null;
            const willUse = acc && acc.currency === a.currency ? finalAmount : request.currency === a.currency ? Number(request.amount) : 0;
            const after = (a.left ?? 0) - willUse;
            return (
              <p className={`text-xs rounded-lg p-3 ${after < 0 ? "bg-destructive/10 text-destructive" : "bg-secondary/50 text-muted-foreground"}`}>
                Allowance left this month: {formatCurrency(a.left ?? 0, a.currency as Currency)}
                {after < 0 ? ` — approving goes ${formatCurrency(-after, a.currency as Currency)} over.` : ` → ${formatCurrency(after, a.currency as Currency)} after this.`}
              </p>
            );
          })()}
          <div className="rounded-xl bg-secondary/50 p-4">
            <p className="text-sm">{request.description}</p>
            <p className="text-2xl font-bold font-mono mt-1">{formatCurrency(Number(request.amount), request.currency as Currency)}</p>
            {request.needed_by && <p className="text-xs text-muted-foreground mt-1">Needed by {when(request.needed_by)}</p>}
          </div>
          <div className="space-y-1.5">
            <Label>Pay from</Label>
            <Select value={accountId} onValueChange={(v) => { setAccountId(v); setAmount(""); }}>
              <SelectTrigger className="bg-secondary"><SelectValue placeholder="Choose wallet" /></SelectTrigger>
              <SelectContent>{sorted.map((a) => <SelectItem key={a.id} value={a.id}>{a.name} — {formatCurrency(Number(a.balance), a.currency as Currency)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Amount {acc ? `(${acc.currency})` : ""}</Label>
            <Input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={String(suggested)} className="bg-secondary font-mono" />
            {acc && acc.currency !== request.currency && <p className="text-[11px] text-muted-foreground">Converted at today's rate — change it to what you actually send.</p>}
          </div>
          <div className="space-y-1.5">
            <Label>Category</Label>
            <CategorySelect value={category} onValueChange={setCategory} kind="expense" />
          </div>
          <div className="space-y-1.5">
            <Label>Note to {member?.display_name ?? "them"} (optional)</Label>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="bg-secondary" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" className="gap-1.5 text-destructive" disabled={reject.isPending || approve.isPending} onClick={doReject}>
              <X className="h-4 w-4" /> Decline
            </Button>
            <Button className="gap-1.5" disabled={!acc || !category || approve.isPending} onClick={doApprove}>
              {approve.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Approve
            </Button>
          </div>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

export default RequestsPage;
