// Client-side invoker for Supabase Edge Functions.
//
// The portal runs as a static export on GitHub Pages, so there is no server.
// Operations that need the service-role key (Auth Admin API: create / ban /
// delete / list users, password-reset links) live in Edge Functions under
// supabase/functions/ — the service key is an Edge Function SECRET, never in
// this bundle. This helper calls a function with the signed-in user's access
// token; the function itself verifies the caller is an admin.
//
// Edge Function names (implemented in supabase/functions/<name>/index.ts):
//   admin-create-user, admin-manage-user, admin-list-users, admin-get-user,
//   forgot-password-link
// Functions are NOT deployed yet — deployment needs the owner's Supabase
// login (dashboard or CLI). Until they are deployed these calls will fail
// with a clear error; the admin UI surfaces that instead of crashing.
import { createClientBrowser } from "./supabase-browser";

export async function invokeEdgeFunction<T>(
  name: string,
  body: Record<string, unknown>,
): Promise<{ ok: boolean; data?: T; error?: string }> {
  const supabase = createClientBrowser();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return { ok: false, error: "Not signed in" };
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/${name}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
        apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: "Edge Function not reachable — it may not be deployed yet" };
  }
  let json: { ok?: boolean; data?: T; error?: string };
  try {
    json = (await res.json()) as typeof json;
  } catch {
    return { ok: false, error: `Edge Function ${name} returned an unreadable response (${res.status})` };
  }
  if (!res.ok || json.ok === false) {
    return { ok: false, error: json.error ?? `Edge Function ${name} failed (${res.status})` };
  }
  return { ok: true, data: json.data };
}
