import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BellRing } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, YAxis, Tooltip, ReferenceLine } from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { useUserSettings, useSaveUserSettings } from "@/hooks/useUserSettings";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";

/** Today's ₪→Rs. rate, its last 60 days, and a Telegram alert when it's a good time to send. */
export function RateAlertCard({ todayRate }: { todayRate: number }) {
  const { data: settings } = useUserSettings();
  const save = useSaveUserSettings();
  const [target, setTarget] = useState("");
  useEffect(() => {
    setTarget(settings?.rate_alert_target ? String(settings.rate_alert_target) : "");
  }, [settings?.rate_alert_target]);

  const { data: history = [] } = useQuery({
    queryKey: ["exchange_rate_history"],
    queryFn: async () => {
      const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
      const { data, error } = await supabase.from("exchange_rate_history").select("day, ils_lkr").gte("day", since).order("day");
      if (error) throw error;
      return (data ?? []).map((r) => ({ day: r.day.slice(5), rate: Number(r.ils_lkr) }));
    },
    staleTime: 30 * 60 * 1000,
  });

  const enabled = !!settings?.rate_alert_enabled;
  const saveTarget = () => {
    const n = Number(target);
    save.mutate({ rate_alert_target: n > 0 ? n : null });
  };

  return (
    <div className="glass-card p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">Today</p>
          <p className="text-xl font-bold font-mono">₪1 = Rs. {todayRate ? todayRate.toFixed(2) : "—"}</p>
          {todayRate > 0 && (
            <p className="text-[11px] text-muted-foreground">₪1,000 ≈ Rs. {Math.round(todayRate * 1000).toLocaleString("en-US")}</p>
          )}
        </div>
        <label className="flex items-center gap-2 text-xs font-medium shrink-0">
          <BellRing className="h-4 w-4 text-primary" />
          Alert me
          <Switch checked={enabled} onCheckedChange={(v) => save.mutate({ rate_alert_enabled: v })} />
        </label>
      </div>

      {history.length >= 3 && (
        <div className="h-24">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={history} margin={{ top: 4, right: 4, bottom: 0, left: -18 }}>
              <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" width={44} />
              <Tooltip
                formatter={(v: number) => [`Rs. ${v.toFixed(2)}`, "₪1"]}
                labelFormatter={(_, p) => p?.[0]?.payload?.day ?? ""}
                contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
              />
              {Number(settings?.rate_alert_target) > 0 && (
                <ReferenceLine y={Number(settings?.rate_alert_target)} stroke="hsl(var(--warning))" strokeDasharray="4 4" />
              )}
              <Line type="monotone" dataKey="rate" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {enabled && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground shrink-0">Tell me when ₪1 reaches Rs.</span>
            <Input
              type="number"
              inputMode="decimal"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              onBlur={saveTarget}
              placeholder={todayRate ? (Math.ceil(todayRate * 1.02 * 10) / 10).toFixed(1) : "e.g. 95"}
              className="h-9 w-24 bg-secondary font-mono"
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            Checked every morning. You'll get a Telegram message when the rate reaches your number
            {target ? "" : " (or, with no number, when it's the best rate in 30 days)"}.
          </p>
        </div>
      )}
    </div>
  );
}
