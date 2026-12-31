import { Link } from "react-router-dom";
import { LegalPage, SUPPORT_EMAIL } from "./LegalPage";

export default function Support() {
  return (
    <LegalPage title="WealthFlow Support">
      <p>
        Need help, found a problem or have an idea? Email us at <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> — we usually reply within two days.
      </p>

      <h2>Common questions</h2>
      <p><b>How do I add a transaction quickly?</b><br />Tap <b>+</b> → Quick Add. Enter the amount, pick a category and tap <b>Save &amp; add another</b> to keep going.</p>
      <p>
        <b>Can WealthFlow pick up my bank SMS?</b><br />
        Yes, with the free Shortcuts app: <b>Settings → SMS Import</b> in WealthFlow shows the steps. After that, every bank message
        becomes a question in the app — "What was this?" — and one or two taps saves it.
      </p>
      <p><b>Does it work offline?</b><br />Yes. New entries are kept on your phone and sync when you're back online.</p>
      <p><b>Face ID?</b><br />Settings → Smart features → Unlock with Face ID.</p>
      <p><b>How do I delete my account?</b><br />Settings → Delete account. Everything is removed permanently.</p>

      <p className="pt-4 text-sm text-muted-foreground">
        <Link to="/privacy">Privacy Policy</Link> · Made in Sri Lanka by Swift Labs
      </p>
    </LegalPage>
  );
}
