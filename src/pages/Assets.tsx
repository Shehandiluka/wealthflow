import { useEffect, useMemo, useState } from "react";
import { Plus, Pencil, Trash2, Landmark } from "lucide-react";
import { useAssets, useSaveAsset, useDeleteAsset, ASSET_KINDS, type Asset } from "@/hooks/useAssets";
import { useConvertToBase } from "@/hooks/useExchangeRates";
import { formatCurrency, Currency } from "@/lib/data";

const CURRENCIES: Currency[] = ["LKR", "ILS", "USD", "EUR", "GBP"];
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  ResponsiveDialog, ResponsiveDialogContent, ResponsiveDialogHeader, ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog";
import { DocumentsPanel } from "@/components/documents/DocumentsPanel";
import { useToast } from "@/hooks/use-toast";

const kindOf = (k: string) => ASSET_KINDS.find((x) => x.value === k) ?? ASSET_KINDS[4];

function AssetDialog({ asset, open, onOpenChange }: { asset: Partial<Asset> | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const save = useSaveAsset();
  const { toast } = useToast();
  const [f, setF] = useState<Partial<Asset>>({});
  useEffect(() => {
    if (open) setF(asset ?? { kind: "land", currency: "LKR", include_in_net_worth: true });
  }, [open, asset]);
  const set = (p: Partial<Asset>) => setF((x) => ({ ...x, ...p }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name?.trim()) return;
    try {
      await save.mutateAsync({
        id: f.id,
        name: f.name.trim(),
        kind: f.kind ?? "other",
        currency: f.currency ?? "LKR",
        value: Number(f.value) || 0,
        purchase_price: f.purchase_price ? Number(f.purchase_price) : null,
        purchase_date: f.purchase_date || null,
        include_in_net_worth: f.include_in_net_worth ?? true,
        notes: f.notes || null,
      });
      onOpenChange(false);
    } catch (err) {
      toast({ title: "Couldn't save", description: String((err as Error).message), variant: "destructive" });
    }
  };

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent className="glass-card border-glass-border">
        <ResponsiveDialogHeader><ResponsiveDialogTitle>{f.id ? "Edit asset" : "Add asset"}</ResponsiveDialogTitle></ResponsiveDialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {ASSET_KINDS.map((k) => (
              <button type="button" key={k.value} onClick={() => set({ kind: k.value })}
                className={`h-9 px-3 rounded-full text-xs font-medium border ${f.kind === k.value ? "bg-primary text-primary-foreground border-primary" : "bg-secondary border-border text-muted-foreground"}`}>
                {k.emoji} {k.label}
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input value={f.name ?? ""} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Manavila land (22 perches)" className="bg-secondary" required />
          </div>
          <div className="grid grid-cols-[1fr_96px] gap-2">
            <div className="space-y-1.5">
              <Label>What it's worth now</Label>
              <Input type="number" inputMode="decimal" value={f.value ?? ""} onChange={(e) => set({ value: e.target.value as unknown as number })} className="bg-secondary font-mono" required />
            </div>
            <div className="space-y-1.5">
              <Label>Currency</Label>
              <Select value={f.currency ?? "LKR"} onValueChange={(v) => set({ currency: v })}>
                <SelectTrigger className="bg-secondary"><SelectValue /></SelectTrigger>
                <SelectContent>{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label>Bought for</Label>
              <Input type="number" inputMode="decimal" value={f.purchase_price ?? ""} onChange={(e) => set({ purchase_price: e.target.value as unknown as number })} className="bg-secondary font-mono" placeholder="optional" />
            </div>
            <div className="space-y-1.5">
              <Label>Bought on</Label>
              <Input type="date" value={f.purchase_date ?? ""} onChange={(e) => set({ purchase_date: e.target.value })} className="bg-secondary" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Notes</Label>
            <Textarea value={f.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} rows={2} className="bg-secondary" placeholder="Deed number, location…" />
          </div>
          <label className="flex items-center justify-between text-sm">
            Count in net worth
            <Switch checked={f.include_in_net_worth ?? true} onCheckedChange={(v) => set({ include_in_net_worth: v })} />
          </label>
          <Button type="submit" className="w-full" disabled={save.isPending}>{f.id ? "Save" : "Add asset"}</Button>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/** Land, a house, a vehicle, gold… what they're worth, what you paid, and their papers. */
export default function AssetsPage() {
  const { data: assets = [] } = useAssets();
  const del = useDeleteAsset();
  const toBase = useConvertToBase();
  const [editing, setEditing] = useState<Partial<Asset> | null>(null);
  const [open, setOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const total = useMemo(
    () => assets.filter((a) => a.include_in_net_worth).reduce((s, a) => s + toBase(Number(a.value), a.currency as Currency), 0),
    [assets, toBase],
  );

  return (
    <div className="p-4 md:p-6 lg:p-8 max-w-3xl mx-auto space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-semibold tracking-tight">Property & assets</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Land, house, vehicles, gold — counted in your net worth</p>
        </div>
        <Button onClick={() => { setEditing(null); setOpen(true); }} className="gap-1.5 shrink-0"><Plus className="h-4 w-4" /> Add</Button>
      </div>

      {assets.length > 0 && (
        <div className="glass-card p-4">
          <p className="text-xs text-muted-foreground">Total value (in net worth)</p>
          <p className="text-2xl font-bold font-mono">{formatCurrency(total)}</p>
        </div>
      )}

      {assets.length === 0 ? (
        <div className="glass-card p-8 text-center text-muted-foreground">
          <Landmark className="h-10 w-10 mx-auto mb-3 opacity-50" />
          <p>No assets yet.</p>
          <p className="text-xs mt-1">Add your land or house with what it's worth today. Its papers can go with it.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {assets.map((a) => {
            const k = kindOf(a.kind);
            const gain = a.purchase_price ? Number(a.value) - Number(a.purchase_price) : null;
            const expanded = openId === a.id;
            return (
              <div key={a.id} className="glass-card p-4 space-y-3">
                <button className="w-full flex items-start gap-3 text-left" onClick={() => setOpenId(expanded ? null : a.id)}>
                  <span className="text-2xl leading-none mt-0.5">{k.emoji}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block font-medium truncate">{a.name}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      {k.label}
                      {a.purchase_date ? ` · since ${new Date(a.purchase_date + "T00:00:00").toLocaleDateString("en-GB", { month: "short", year: "numeric" })}` : ""}
                      {!a.include_in_net_worth ? " · not in net worth" : ""}
                    </span>
                  </span>
                  <span className="text-right shrink-0">
                    <span className="block font-mono font-semibold">{formatCurrency(Number(a.value), a.currency as Currency)}</span>
                    {gain !== null && (
                      <span className={`block text-[11px] font-mono ${gain >= 0 ? "text-success" : "text-destructive"}`}>
                        {gain >= 0 ? "+" : "−"}{formatCurrency(Math.abs(gain), a.currency as Currency)}
                      </span>
                    )}
                  </span>
                </button>
                {expanded && (
                  <div className="space-y-3 border-t border-border pt-3">
                    {a.notes && <p className="text-xs text-muted-foreground whitespace-pre-wrap">{a.notes}</p>}
                    <DocumentsPanel link={{ asset_id: a.id }} compact />
                    <div className="flex gap-2">
                      <Button variant="secondary" size="sm" className="gap-1.5" onClick={() => { setEditing(a); setOpen(true); }}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                      <Button variant="ghost" size="sm" className="gap-1.5 text-destructive" onClick={() => { if (confirm(`Delete ${a.name}?`)) del.mutate(a.id); }}><Trash2 className="h-3.5 w-3.5" /> Delete</Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <AssetDialog asset={editing} open={open} onOpenChange={setOpen} />
    </div>
  );
}
