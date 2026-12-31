import { LegalPage, SUPPORT_EMAIL } from "./LegalPage";

export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy" updated="31 December 2026">
      <p>
        WealthFlow is a personal money manager made by Swift Labs (Sri Lanka). This policy explains what the app keeps,
        why, and how you can remove it. In short: your money records are yours, they are used only to run the app for you,
        and we never sell them, show ads, or track you across other apps.
      </p>

      <h2>What we keep</h2>
      <ul>
        <li><b>Account:</b> your email address and a securely hashed password, to sign you in.</li>
        <li><b>What you enter:</b> wallets, transactions, categories, budgets, goals, loans, projects, assets, notes and files you attach.</li>
        <li><b>Bank messages you send to WealthFlow:</b> only if you set up the optional iPhone Shortcut. The Shortcut sends the text of
          the bank messages you chose; WealthFlow reads the amount and turns it into a draft for you to confirm. Other messages are never read —
          iPhone does not allow apps to read your messages.</li>
        <li><b>Optional connections</b> you turn on yourself, such as the Telegram bot or family members you invite.</li>
      </ul>

      <h2>What stays on your iPhone</h2>
      <ul>
        <li>Face ID / Touch ID is handled by iOS. WealthFlow never sees or stores your face or fingerprint data — only whether you turned it on.</li>
        <li>Your PIN check, the home-screen widget's numbers, and entries saved while offline stay on the device until they sync.</li>
      </ul>

      <h2>How it is used</h2>
      <ul>
        <li>To show your balances, reports and reminders, and to sync between your devices.</li>
        <li>Exchange rates are fetched from a public rates service; no personal data is sent with that request.</li>
        <li>No advertising, no selling or sharing of your data, no tracking, no data brokers.</li>
      </ul>

      <h2>Where it is stored</h2>
      <p>
        Data is stored with Supabase (a database and sign-in provider) using encrypted connections, and every record is
        protected so that only your account can read it. The web app is served by Cloudflare.
      </p>

      <h2>Delete your data</h2>
      <p>
        In the app: <b>Settings → Delete account</b>. This permanently deletes your account and everything in it, including attached files.
        You can also email us and we will delete it for you.
      </p>

      <h2>Children</h2>
      <p>WealthFlow is not meant for children under 13 and we do not knowingly collect their data.</p>

      <h2>Changes and contact</h2>
      <p>
        If this policy changes we will update this page and the date above. Questions or requests:{" "}
        <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
      </p>
    </LegalPage>
  );
}
