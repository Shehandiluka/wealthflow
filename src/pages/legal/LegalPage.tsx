import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

export const SUPPORT_EMAIL = "hello@swiftlabslk.com";

/** Simple readable page for the privacy policy and support (open to everyone, no sign-in). */
export function LegalPage({ title, updated, children }: { title: string; updated?: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="max-w-2xl mx-auto px-5 pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] pb-16">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground mb-6">
          <ArrowLeft className="h-4 w-4" /> WealthFlow
        </Link>
        <h1 className="text-3xl font-display font-semibold tracking-tight">{title}</h1>
        {updated && <p className="text-sm text-muted-foreground mt-1">Last updated {updated}</p>}
        <div className="mt-8 space-y-6 text-[15px] leading-relaxed [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:mt-8 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1 [&_a]:text-primary [&_a]:underline">
          {children}
        </div>
      </div>
    </div>
  );
}
