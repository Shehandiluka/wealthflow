import { useEffect, useState } from "react";
import { Sparkles, Fingerprint, PiggyBank, BellRing, Archive, Mic, EyeOff } from "lucide-react";
import { setWidgetHidesAmounts, widgetHidesAmounts } from "@/lib/widget";
import { Capacitor } from "@capacitor/core";
import { useAuth } from "@/contexts/AuthContext";
import { useUserSettings, useSaveUserSettings } from "@/hooks/useUserSettings";
import { useSavingsGoals } from "@/hooks/useSavingsGoals";
import { biometricLabel, biometricMessage, biometricStatus, biometricType, disableBiometric, enableBiometric, getLockAfter, setLockAfter, type LockAfter } from "@/lib/biometric";
import { Lock } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CURRENCY_SYMBOLS, Currency } from "@/lib/data";

function Row({ icon: Icon, title, hint, children }: { icon: typeof Sparkles; title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex gap-3 min-w-0">
        <Icon className="h-4 w-4 text-primary mt-0.5 shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** Face ID, round-up saving, spending alerts, weekly backup and the Siri tip. */
export function SmartSettings() {
  const { user } = useAuth();
  const { data: s } = useUserSettings();
  const save = useSaveUserSettings();
  const { data: goals = [] } = useSavingsGoals();
  const [bio, setBio] = useState<"faceId" | "touchId" | null>(null);
  const [bioOn, setBioOn] = useState(false);
  const native = Capacitor.isNativePlatform();
  const [hideWidget, setHideWidget] = useState(widgetHidesAmounts);

  const [bioNote, setBioNote] = useState<string | null>(null);
  const [lockAfter, setLockAfterState] = useState<LockAfter>(() => getLockAfter(user?.id));
  useEffect(() => {
    void biometricType().then(setBio);
    if (user) {
      void biometricStatus(user.id).then((st) => setBioOn(st.enabled));
      setLockAfterState(getLockAfter(user.id));
    }
  }, [user]);

  const toggleBio = async (on: boolean) => {
    if (!user) return;
    setBioNote(null);
    if (!on) {
      await disableBiometric(user.id);
      setBioOn(false);
      return;
    }
    // Confirm it's really you before switching it on.
    const r = await enableBiometric(user.id, biometricLabel(bio));
    if (r.ok) setBioOn(true);
    else setBioNote(biometricMessage(r.code, biometricLabel(bio)));
  };

  const goal = goals.find((g) => g.id === s?.roundup_goal_id);
  const sym = goal ? CURRENCY_SYMBOLS[goal.currency as Currency] ?? goal.currency : "";

  return (
    <div className="space-y-5">
      {bio && (
        <div className="space-y-1">
          <Row icon={Fingerprint} title={`Unlock with ${biometricLabel(bio)}`} hint="Skip the PIN on this iPhone. The PIN still works.">
            <Switch checked={bioOn} onCheckedChange={(v) => void toggleBio(v)} />
          </Row>
          {bioNote && <p className="text-[11px] text-destructive pl-7" role="alert">{bioNote}</p>}
        </div>
      )}

      <Row icon={Lock} title="Lock after leaving the app" hint="Ask for the PIN or Face ID again when you come back after this long.">
        <Select value={lockAfter} onValueChange={(v) => { if (user) setLockAfter(user.id, v as LockAfter); setLockAfterState(v as LockAfter); }}>
          <SelectTrigger className="h-9 w-[120px] bg-secondary text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="immediately">Immediately</SelectItem>
            <SelectItem value="1m">1 minute</SelectItem>
            <SelectItem value="5m">5 minutes</SelectItem>
            <SelectItem value="15m">15 minutes</SelectItem>
          </SelectContent>
        </Select>
      </Row>

      <div className="space-y-3">
        <Row
          icon={PiggyBank}
          title="Round-up saving"
          hint="After each expense, the change up to the next round number goes into a savings goal (e.g. ₪47 → ₪3 saved)."
        >
          <Switch
            checked={!!s?.roundup_enabled}
            disabled={goals.length === 0}
            onCheckedChange={(v) => save.mutate({ roundup_enabled: v, roundup_goal_id: s?.roundup_goal_id ?? goals[0]?.id ?? null })}
          />
        </Row>
        {goals.length === 0 && <p className="text-[11px] text-muted-foreground pl-7">Create a savings goal first.</p>}
        {s?.roundup_enabled && (
          <div className="pl-7 grid grid-cols-2 gap-2">
            <Select value={s.roundup_goal_id ?? ""} onValueChange={(v) => save.mutate({ roundup_goal_id: v })}>
              <SelectTrigger className="h-9 bg-secondary text-xs"><SelectValue placeholder="Goal" /></SelectTrigger>
              <SelectContent>
                {goals.map((g) => (
                  <SelectItem key={g.id} value={g.id}>{g.name} · {g.currency}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={String(s.roundup_step)} onValueChange={(v) => save.mutate({ roundup_step: Number(v) })}>
              <SelectTrigger className="h-9 bg-secondary text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[1, 5, 10, 50, 100, 500, 1000].map((n) => (
                  <SelectItem key={n} value={String(n)}>Round to {sym}{n}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="col-span-2 text-[11px] text-muted-foreground">
              Only expenses from {goal?.currency ?? "the goal's currency"} wallets are rounded up; the change leaves that wallet.
            </p>
          </div>
        )}
      </div>

      <Row icon={BellRing} title="Unusual spending alerts" hint="A Telegram message when a category costs clearly more than a normal week.">
        <Switch checked={s?.spending_alerts_enabled ?? true} onCheckedChange={(v) => save.mutate({ spending_alerts_enabled: v })} />
      </Row>

      <Row icon={Archive} title="Weekly backup to Telegram" hint="Every Sunday: a full backup file and a CSV of your transactions.">
        <Switch checked={s?.backup_weekly ?? true} onCheckedChange={(v) => save.mutate({ backup_weekly: v })} />
      </Row>

      {native && (
        <Row icon={EyeOff} title="Hide amounts on the widget" hint="The home screen shows ••••• — tap the eye on the widget to see them for 30 seconds.">
          <Switch checked={hideWidget} onCheckedChange={(v) => { setHideWidget(v); setWidgetHidesAmounts(v); }} />
        </Row>
      )}

      {native && (
        <Row icon={Mic} title="Siri" hint={'Say "Hey Siri, add expense in WealthFlow", then e.g. "50 shekel food". It saves straight away.'}>
          <span />
        </Row>
      )}
    </div>
  );
}
