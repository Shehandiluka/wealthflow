import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { QUERY_CACHE_KEY } from "@/lib/offline";
import { clearWidget } from "@/lib/widget";

interface AuthContextType {
  session: Session | null;
  user: User | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  loading: true,
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setSession(session);
        setLoading(false);
      }
    );

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  const signOut = async () => {
    // Clear any PIN-unlock flags so the next sign-in (even in this same tab)
    // starts locked again — signing out is a deliberate "lock the app" action.
    Object.keys(sessionStorage)
      .filter((k) => k.startsWith("wealthflow_pin_unlocked_"))
      .forEach((k) => sessionStorage.removeItem(k));
    await supabase.auth.signOut();
    // Don't leave the last user's money data cached on the device.
    try {
      localStorage.removeItem(QUERY_CACHE_KEY);
    } catch {
      /* ignore */
    }
    qc.clear();
    void clearWidget();
  };

  return (
    <AuthContext.Provider value={{ session, user: session?.user ?? null, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
