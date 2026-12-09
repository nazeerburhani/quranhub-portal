// Browser Supabase client — safe to import from Client Components.
// (Split from lib/supabase.ts because that file imports next/headers, which
// is server-only and breaks the client bundle.)
//
// NOTE: the Supabase URL/key MUST be read with static member access
// (process.env.NEXT_PUBLIC_SUPABASE_URL). A dynamic helper like
// process.env[name] is NOT inlined by webpack's DefinePlugin, so the
// browser bundle would silently get "" for both values and every
// sign-in would throw "supabaseUrl is required" (login hung on
// "Signing in…" until the try/catch fix, then failed outright).
import { createBrowserClient } from "@supabase/ssr";

/** Browser client — every query runs under the signed-in user's RLS policies. */
export function createClientBrowser() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
