// Deletes the signed-in user's account and everything in it (App Store 5.1.1(v)).
// Only ever acts on the user whose session token came with the request.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !who?.user) return json({ error: "Please sign in again" }, 401);
  const uid = who.user.id;

  let body: { confirm?: string } = {};
  try { body = await req.json(); } catch { /* empty */ }
  if (body.confirm !== "DELETE") return json({ error: "Type DELETE to confirm" }, 400);

  // 1. Files in the private documents bucket (folder = user id).
  for (let i = 0; i < 50; i++) {
    const { data: files } = await admin.storage.from("documents").list(uid, { limit: 100 });
    if (!files?.length) break;
    await admin.storage.from("documents").remove(files.map((f) => `${uid}/${f.name}`));
  }
  // 2. Every row the user owns.
  const { data: removed, error: dataErr } = await admin.rpc("delete_user_data", { _uid: uid });
  if (dataErr) return json({ error: `Could not delete your data: ${dataErr.message}` }, 500);
  // 3. The sign-in itself.
  const { error: delErr } = await admin.auth.admin.deleteUser(uid);
  if (delErr) return json({ error: `Your data was deleted, but the sign-in could not be: ${delErr.message}` }, 500);

  return json({ ok: true, removed });
});
