import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppSidebar } from "@/components/AppSidebar";
import { MobileBottomNav } from "@/components/MobileBottomNav";
import { QuickNoteFab } from "@/components/dashboard/QuickNoteFab";
import { OfflineSync } from "@/components/OfflineSync";
import { NativeBridge } from "@/components/NativeBridge";
import { DraftReviewPrompt } from "@/components/sms/DraftReviewPrompt";
import { OnboardingGuide } from "@/components/OnboardingGuide";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useEffect } from "react";
import { claimFamilyInvites, useFamily } from "@/hooks/useFamily";
import { useAccounts } from "@/hooks/useAccounts";
import { Navigate, useLocation } from "react-router-dom";

interface AppLayoutProps {
  children: React.ReactNode;
}

export function AppLayout({ children }: AppLayoutProps) {
  const { user } = useAuth();
  const qc = useQueryClient();

  const { data: hasSeenOnboarding } = useQuery({
    queryKey: ["has-seen-onboarding", user?.id],
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("has_seen_onboarding")
        .eq("user_id", user!.id)
        .single();
      return data?.has_seen_onboarding ?? true; // fail-safe: don't show if we can't confirm the flag
    },
    enabled: !!user,
  });

  // Someone invited to a family links their account the first time they sign in.
  useEffect(() => {
    if (!user) return;
    const key = `wf-claimed-${user.id}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    claimFamilyInvites().then((n) => { if (n > 0) qc.invalidateQueries({ queryKey: ["family"] }); }).catch(() => {});
  }, [user, qc]);

  // A family member with no wallets of their own lands on the request screen, not an empty dashboard.
  const { data: family } = useFamily();
  const { data: accounts, isLoading: loadingAccounts } = useAccounts();
  const { pathname } = useLocation();
  const memberOnly = !!family?.memberships.length && !loadingAccounts && (accounts?.length ?? 0) === 0;

  const dismissOnboarding = async () => {
    if (!user) return;
    // Optimistically hide it immediately, then persist
    qc.setQueryData(["has-seen-onboarding", user.id], true);
    await supabase.from("profiles").update({ has_seen_onboarding: true }).eq("user_id", user.id);
  };

  if (memberOnly && pathname === "/") return <Navigate to="/requests" replace />;

  return (
    <div className="flex min-h-screen w-full bg-background">
      <AppSidebar />
      <main className="flex-1 min-w-0 overflow-x-clip pb-[calc(9rem+env(safe-area-inset-bottom,0px))] md:pb-24 pt-[env(safe-area-inset-top,0px)]">
        <OfflineSync />
        {children}
      </main>
      <MobileBottomNav />
      <QuickNoteFab />
      <NativeBridge />
      <DraftReviewPrompt />
      {hasSeenOnboarding === false && !family?.memberships.length && <OnboardingGuide onComplete={dismissOnboarding} />}
    </div>
  );
}
